import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectLanguage,
  fillText,
  getLanguage,
  setLanguage,
  setUserText,
  translateText,
  translateUserText,
  userText,
} from '../src/i18n.js';
import { BASIC_PROBLEMS } from '../src/game/basicProblems.js';
import core from '../src/i18n/dict-core.json';
import learnTactics from '../src/i18n/dict-learn-tactics.json';
import accountReview from '../src/i18n/dict-account-review.json';
import coach from '../src/i18n/dict-coach.json';
import misc from '../src/i18n/dict-misc.json';
import stats from '../src/i18n/dict-stats.json';

afterEach(() => {
  vi.unstubAllGlobals();
  setLanguage('zh', { persist: false });
});

describe('interface language', () => {
  it('keeps every dictionary entry usable', () => {
    for (const dictionary of [core, learnTactics, accountReview, coach, misc, stats]) {
      for (const [source, target] of Object.entries(dictionary)) {
        expect(source.trim(), 'dictionary source').not.toBe('');
        expect(typeof target, source).toBe('string');
        expect(target.trim(), source).not.toBe('');
      }
    }
  });

  it('translates static labels and keeps the Chinese original', () => {
    setLanguage('en', { persist: false });
    expect(translateText('登录')).toMatch(/sign in|log in/i);
    expect(translateText('登录')).not.toMatch(/[\u3400-\u9fff]/);
    setLanguage('zh', { persist: false });
    expect(translateText('登录')).toBe('登录');
  });

  it('translates the Stockfish level labels and their captions', () => {
    setLanguage('en', { persist: false });
    expect(translateText('专家')).toBe('Expert');
    expect(translateText('大师')).toBe('Master');
    expect(translateText('正在启动引擎……')).toBe('Starting engine…');
    expect(translateText('专家 · 正在启动引擎……')).toBe('Expert · Starting engine…');
    expect(translateText('大师 · 正在下载引擎 42%')).toBe('Master · Downloading engine 42%');
    expect(translateText('专家引擎没能启动，已切回【高级】。'))
      .toBe('The Expert engine failed to start. Switched back to Advanced.');
    expect(translateText('大师引擎没能启动，已切回【高级】。'))
      .toBe('The Master engine failed to start. Switched back to Advanced.');
  });

  it('translates every built-in puzzle title, prompt and tag', () => {
    setLanguage('en', { persist: false });
    for (const problem of BASIC_PROBLEMS) {
      for (const text of [problem.title, problem.prompt, ...problem.tags]) {
        expect(translateText(text), text).not.toMatch(/[\u3400-\u9fff]/);
      }
    }
  });

  it('translates common dynamic sentence patterns', () => {
    setLanguage('en', { persist: false });
    expect(translateText('第 1 / 7 节')).toBe('Lesson 1 / 7');
    expect(translateText('练习 2/6')).toBe('Practice 2 / 6');
    expect(translateText('第 12 回合')).toBe('Move 12');
    expect(translateText('第 3 题')).toBe('Puzzle 3');
    expect(translateText('完成情况 · 第 2 题')).toBe('Progress · Puzzle 2');
    expect(translateText('完成情况')).toBe('Completion');
    expect(translateText('未完成学生（3）')).toBe('Incomplete students (3)');
    expect(translateText('全部学生（4）')).toBe('All students (4)');
    expect(translateText('第 2 步 · 3 次')).toBe('Step 2 · 3 times');
    expect(translateText('2 / 4 人')).toBe('2 / 4 students');
    expect(translateText('这份作业还没有逐次作答记录，只显示已有完成人数。'))
      .toBe('This assignment has no per-attempt records yet. Only existing completion counts are shown.');
    expect(translateText('剩 2 道')).toBe('2 remaining');
    expect(translateText('已换成白方视角。')).toBe('Switched to the White view.');
    expect(translateText('执黑方')).toBe('Playing Black');
    expect(translateText('确定删除题目集「我的题目」？')).toBe('Delete the puzzle set “我的题目”?');
    expect(translateText('分享题单 · 1 题 · 含答案'))
      .toBe('Shared problem set · 1 problem · solutions included');
    expect(translateText('分享题单 · 2 题 · 含答案'))
      .toBe('Shared problem set · 2 problems · solutions included');
    expect(translateText('发布题单要先通过教练资格审核。'))
      .toBe('Your coach approval is required before publishing a problem set.');
    expect(translateText('复制没成功 —— 请选中链接手动复制。'))
      .toBe('Copy failed — select the link and copy it manually.');
    expect(translateText('  登录  ')).toBe('  Log In  ');
    expect(translateText('邮箱\n  和密码都要填。')).toBe('Please enter both your email address and password.');
    expect(translateText('可接收「业余五级以下」')).toBe('Accepts "Below amateur level 5"');
    expect(translateText('删除时段')).toBe('Remove time slot');
    expect(translateText('一对一、只批改棋谱')).toBe('One-on-one, Game reviews only');
    expect(translateText('第 1 / 1 题')).toBe('Puzzle 1 / 1');
    expect(translateText('当前 1 题 · 已解决 1 · 错题 0 · 收藏 1 · 评级 1000'))
      .toBe('Current: 1 problem · solved 1 · mistakes 0 · favorites 1 · rating 1000');
    expect(translateText('成功导入 1 道题，打开练习即可开始解题。'))
      .toBe('Successfully imported 1 problem. Open Practice to start solving.');
    expect(translateText('新增 2 道 · 重复 1 道 · 坏题 0 道'))
      .toBe('Added 2 problems · 1 duplicate · 0 invalid problems');
    expect(translateText('已读取 1 个残局，请为每个局面补上 solution 正确走法。'))
      .toBe('Read 1 endgame position. Add the correct solution moves for each position.');
    expect(translateText('已读取 1 个残局，请为每个局面补上 solution 正确走法。；第 2 行：Invalid FEN: expected all six fields and a legal position'))
      .toBe('Read 1 endgame position. Add the correct solution moves for each position.; Row 2: Invalid FEN: expected all six fields and a legal position');
    expect(translateText('第 2 段：Missing fen')).toBe('Block 2: Missing fen');
    expect(translateText('共 1 条记录。')).toBe('Total 1 record.');
    expect(translateText('共 2 条记录。')).toBe('Total 2 records.');
    expect(translateText('10分钟。')).toBe('10 minutes.');
    expect(translateText('白方的时间快用完了 —— 还剩00:10。'))
      .toBe('White is almost out of time — 00:10 remaining.');
    expect(translateText('白方走了 e4。')).toBe('White played e4.');
    expect(translateText('先登录再使用教练课件。')).toBe('Log in to use Coach Materials.');
    expect(translateText('练习这些错着 (3)')).toBe('Practice these mistakes (3)');
    expect(translateText('错着 · Nf3')).toBe('Blunder · Nf3');
    expect(translateText('你走了 e4，找到更好的走法。')).toBe('You played e4. Find a better move.');
    expect(translateText('第 1 回合白方 g4?? 亏了 9.41，局面从 -0.59 变成白方被将死；引擎要的是 e2→e4。'))
      .toBe('Move 1 move, White g4?? lost 9.41, and the position changed from -0.59 to White is checkmated; the engine recommends e2→e4.');
    expect(translateText('老师开课堂，学生用 4 位码进来。一对一无需举手；超过一名学生时，举手并由老师批准。'))
      .toBe("The teacher starts a classroom, and students join with a 4-digit code. One-to-one classes need no hand-raising; with more than one student, students raise their hands and wait for the teacher's approval.");
    expect(translateText('本次 2 题 · 找到比原走法更好的走法'))
      .toBe('2 problems from this review · find a better move than the one played');
    expect(translateText('已选 1 局')).toBe('1 game selected');
    expect(translateText('已选 2 局')).toBe('2 games selected');
    expect(translateText('有 1 条改动等待同步。')).toBe('1 pending change waiting to sync.');
    expect(translateText('有 2 条存档版本冲突，本地改动已保留，未覆盖服务器。'))
      .toBe('2 game version conflicts. Local changes are preserved and the server has not been overwritten.');
    expect(translateText('同步未完成，本地改动已保留；可点“立即同步”重试。'))
      .toBe('Sync is incomplete. Local changes are preserved. Select “Sync now” to retry.');
    expect(translateText('这 1 局会从这台设备和服务器删掉。想留着的棋谱先导出。'))
      .toBe('1 game will be deleted from this device and the server. Export any games you want to keep first.');
  });

  it('prefers the saved language, then falls back to the browser language', () => {
    const saved = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value),
    });
    vi.stubGlobal('navigator', { language: 'en-US' });
    expect(detectLanguage()).toBe('en');
    saved.set('chess-language', 'zh');
    expect(detectLanguage()).toBe('zh');
    saved.set('chess-language', 'invalid');
    expect(detectLanguage()).toBe('en');
    vi.stubGlobal('navigator', { language: 'zh-CN' });
    expect(detectLanguage()).toBe('zh');
  });

  it('translates class homework labels and generated sentences', () => {
    setLanguage('en', { persist: false });
    expect(translateText('课堂作业')).toBe('Class Homework');
    expect(translateText('第 3 题')).toBe('Puzzle 3');
    expect(translateText('1 / 2 题')).toBe('1 / 2 problems');
    expect(translateText('本次作业 2 题 · 重新布置会开始一份新记录'))
      .toBe('2 problems in this assignment · assigning again starts a new record');
    expect(translateText('本次作业 2 题 · 你已完成 1 题'))
      .toBe('2 problems in this assignment · you completed 1');
    expect(translateText('答案：e2e4 → e7e5')).toBe('Solution: e2e4 → e7e5');
    expect(translateText('这份作业的内容不对，请老师重新布置。'))
      .toBe('The homework content is invalid. Ask the teacher to assign it again.');
  });

  it('translates every AI Advisor label and empty state', () => {
    setLanguage('en', { persist: false });
    for (const source of Object.keys(stats)) {
      const rendered = translateText(source);
      expect(rendered, source).not.toBe(source);
      expect(rendered, source).not.toMatch(/[\u3400-\u9fff]/);
    }
    expect(translateText('每条开局线要满 5 盘才列出来。'))
      .toBe('Each opening line needs 5 games before it is listed.');
    expect(translateText('每条开局线要满 1 盘才列出来。'))
      .toBe('Each opening line needs 1 game before it is listed.');
    expect(translateText('电脑 12 · 讲解 5 · 在线 3'))
      .toBe('Computer 12 · Two Players 5 · Online 3');
    expect(translateText('电脑 0 · 讲解 0 · 在线 1')).toBe('Computer 0 · Two Players 0 · Online 1');
  });

  it('leaves technical chess notation untouched', () => {
    setLanguage('en', { persist: false });
    expect(translateText('1. e4 e5 2. Nf3 Nc6')).toBe('1. e4 e5 2. Nf3 Nc6');
    expect(translateText('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR')).toContain('RNBQKBNR');
  });

  it('normalizes unsupported language choices to Chinese', () => {
    expect(setLanguage('fr', { persist: false })).toBe('zh');
    expect(getLanguage()).toBe('zh');
  });

  it('translates UI around user content without changing the user content', () => {
    setLanguage('en', { persist: false });
    const nickname = '棋友小明';
    const summary = `已记下：初级 · ${nickname} · 预算 100–200 / 60 分钟`;
    expect(translateUserText(summary, [nickname])).toContain('棋友小明');
    expect(translateUserText(summary, [nickname])).toMatch(/Saved/);
    expect(translateUserText(`确定删除题目集「${nickname}」？`, [nickname]))
      .toBe(`Delete the puzzle set “${nickname}”?`);
    expect(translateUserText(`已另存为「${nickname}」`, [nickname]))
      .toBe(`Saved a copy as “${nickname}”`);
    setLanguage('zh', { persist: false });
    expect(translateUserText(summary, [nickname])).toBe(summary);
  });

  it('translates the coach summary around a long user schedule note', () => {
    setLanguage('en', { persist: false });
    const note = '柏林时间周二和周四晚上七点之后可以上课，遇到考试周需要提前一天调整。';
    const token = '\uE100';
    const summary = `已记下：能完整下棋，想提高 · 补战术 · 一对一 · 时间 工作日晚间、${token}（2026-11-28 填的）`;
    const translated = translateUserText(summary, [token]);
    expect(translated).toBe(
      `Saved: I can play a full game and want to improve · Improve tactics · One-on-one · Time: Weekday evenings, ${token} (2026-11-28 filled in)`,
    );
    expect(translated.split(token).join(note)).toContain(note);
  });

  it('marks user content as excluded from translation', () => {
    const attributes = new Map();
    const element = {
      textContent: '',
      setAttribute: (name, value) => attributes.set(name, value),
    };
    expect(setUserText(element, '我的名字')).toBe(element);
    expect(element.textContent).toBe('我的名字');
    expect(attributes.get('data-i18n-skip')).toBe('');
    expect(fillText(element, null).textContent).toBe('');
  });

  it('creates protected spans for mixed UI and user text', () => {
    vi.stubGlobal('document', {
      createElement: () => ({
        textContent: '',
        setAttribute(name, value) {
          this[name] = value;
        },
      }),
    });
    const span = userText('玩家甲');
    expect(span.textContent).toBe('玩家甲');
    expect(span['data-i18n-skip']).toBe('');
  });
});
