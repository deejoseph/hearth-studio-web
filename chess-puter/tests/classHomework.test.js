import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
const {
  homeworkCurrentFen,
  homeworkProgressMap,
  homeworkProblemsForAssignment,
  homeworkSolutionLength,
  homeworkSolvedCount,
  homeworkStatsMap,
  homeworkUci,
} = await import('../src/ui/classHomework.js');
const {
  assignClassHomework,
  attemptClassHomework,
  getClassHomework,
} = await import('../src/net/classHomework.js');
afterAll(() => vi.unstubAllGlobals());

function recordingFetch(reply = { ok: true }) {
  const calls = [];
  const fn = vi.fn(async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => reply };
  });
  return { fn, calls };
}

describe('class homework helpers', () => {
  it('keeps the homework board grid and its height-scoped sizing', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
    expect(html).toMatch(/class="board class-homework-board board-frame" data-homework-board/);
    expect(css).toContain('.dialog.class-homework-dialog .class-homework-board {');
    expect(css).toContain('min-width: min(100%, 280px, calc(100dvh - 180px));');
  });

  it('turns a legal move into UCI, including promotion', () => {
    expect(homeworkUci({ from: 'e2', to: 'e4' })).toBe('e2e4');
    expect(homeworkUci({ from: 'a7', to: 'a8', promotion: 'q' })).toBe('a7a8q');
  });

  it('normalizes progress indexes and counts only known solved problems', () => {
    const homework = {
      problems: [{ id: 'one' }, { id: 'two' }, { id: 'three' }],
      progress: [
        { problem_index: '0', solved: true, move_index: 0 },
        { problem_index: 1, solved: false, move_index: 2 },
        { problem_index: 9, solved: true, move_index: 0 },
      ],
    };
    expect(homeworkProgressMap(homework).get(0).move_index).toBe(0);
    expect(homeworkSolvedCount(homework)).toBe(1);
    expect(homeworkSolvedCount(null)).toBe(0);
  });

  it('indexes teacher statistics without exposing them to student data', () => {
    const homework = {
      question_stats: [{ problem_index: '2', completed: 3, first_attempt_accuracy: 66.7 }],
    };
    expect(homeworkStatsMap(homework).get(2).completed).toBe(3);
    expect(homeworkStatsMap(null).size).toBe(0);
    expect(homeworkStatsMap(homework).get(2).common_wrong_moves).toBeUndefined();
  });

  it('uses solution length without requiring the hidden student answer', () => {
    const problem = {
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      solution_length: 3,
    };
    expect(homeworkSolutionLength(problem)).toBe(3);
    expect(homeworkCurrentFen(problem, 1)).toBeNull();
    expect(homeworkCurrentFen(problem, 0)).toBe(problem.fen);
  });

  it('replays teacher previews but uses server FEN for student recovery', () => {
    const problem = {
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      solution: ['e2e4', 'e7e5'],
    };
    expect(homeworkSolutionLength(problem)).toBe(2);
    expect(homeworkCurrentFen(problem, 1)).toBe(
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
    );
  });

  it('keeps only assignment fields and limits a batch to twenty problems', () => {
    const source = Array.from({ length: 21 }, (_, index) => ({
      id: `p${index}`,
      fen: 'fen',
      solution: ['e2e4'],
      source: 'client',
      injected: '<script>',
    }));
    const clean = homeworkProblemsForAssignment(source);
    expect(clean).toHaveLength(20);
    expect(clean[0]).toEqual({ id: 'p0', fen: 'fen', solution: ['e2e4'] });
    expect(homeworkProblemsForAssignment(null)).toEqual([]);
  });
});

describe('class homework API', () => {
  it('reads the latest homework with an encoded classroom code', async () => {
    const { fn, calls } = recordingFetch({ ok: true, homework: null });
    expect(await getClassHomework('12 34', { fetchImpl: fn })).toEqual({ ok: true, homework: null });
    expect(calls[0].url).toBe('/api/v1/chess_class_homework.php?code=12%2034');
    expect(calls[0].init.method).toBe('GET');
  });

  it('posts the assignment title and problem batch', async () => {
    const { fn, calls } = recordingFetch();
    const problems = [{ id: 'p0', fen: 'fen', solution: ['e2e4'], source: 'client' }];
    await assignClassHomework('1234', '课后练习', problems, { fetchImpl: fn });
    expect(calls[0].url).toBe('/api/v1/chess_class_homework_assign.php');
    expect(JSON.parse(calls[0].init.body)).toEqual({
      code: '1234', title: '课后练习', problems,
    });
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
  });

  it('posts the exact problem and move indexes with the attempted UCI', async () => {
    const { fn, calls } = recordingFetch();
    await attemptClassHomework('1234', 7, 2, 1, 'e7e5', { fetchImpl: fn });
    expect(calls[0].url).toBe('/api/v1/chess_class_homework_attempt.php');
    expect(JSON.parse(calls[0].init.body)).toEqual({
      code: '1234', homework_id: 7, problem_index: 2, move_index: 1, uci: 'e7e5',
    });
  });
});
