/**
 * 上传棋谱的客户端通道（#492）：严格解析、请求拼装、来源口径。
 *
 * 这里的每条断言都对着一个真会发生的文件：lichess/chess.com 的导出带
 * `!?`、`1...`、`e.p.`、`0-0`，也带走法文本与 Result 标签打架的坏棋谱。
 * 走法合法性不在这层判 —— 服务端重放才是裁判；这层只管"整份文件
 * 读不读得通"和"交给服务端的登记信息对不对"。
 */
import { describe, expect, it } from 'vitest';
import { normalizeSanToken, parsePgn } from '../src/game/pgnParser.js';
import { parseUploadGames } from '../src/game/pgnUpload.js';
import { buildImportGames, importBlockers, newImportBatch } from '../src/game/importLibrary.js';
import { parseEntry } from '../src/game/library.js';

const NOW = 1_750_000_000_000;

/** parseUploadGames 输出的形状（字段名以那里为准）。 */
function record(overrides = {}) {
  return {
    index: 1,
    tags: {},
    moves: ['e4', 'e5'],
    movesResult: '1-0',
    rejected: [],
    white: 'Alice',
    black: 'Bob',
    date: '2024-05-01',
    time: '12:34:56',
    timeControl: { baseSeconds: 300, incrementSeconds: 3 },
    eco: 'B90',
    opening: '西西里防御',
    startFen: null,
    ...overrides,
  };
}

describe('normalizeSanToken', () => {
  it('剥掉回合号、判词和 e.p.，保留走法本体', () => {
    expect(normalizeSanToken('1.e4')).toBe('e4');
    expect(normalizeSanToken('23...Nf6')).toBe('Nf6');
    expect(normalizeSanToken('Nf3!?')).toBe('Nf3');
    expect(normalizeSanToken('Qxe5+$1')).toBe('Qxe5+');
    expect(normalizeSanToken('exd6e.p.')).toBe('exd6');
  });

  it('易位统一成 O，兵升变补 =', () => {
    expect(normalizeSanToken('0-0')).toBe('O-O');
    expect(normalizeSanToken('0-0-0+')).toBe('O-O-O+');
    expect(normalizeSanToken('o-o')).toBe('O-O');
    expect(normalizeSanToken('e8Q')).toBe('e8=Q');
    expect(normalizeSanToken('exd8q+')).toBe('exd8=Q+');
  });
});

describe('parsePgn strict', () => {
  it('非严格模式的返回形状不变（只有四个键）', () => {
    expect(Object.keys(parsePgn('1. e4 e5')).sort()).toEqual(['comments', 'moves', 'result', 'tags']);
  });

  it('严格模式把读不懂的 token 连同位置交出来', () => {
    const parsed = parsePgn('[Result "1-0"]\n\n1. e4 xyz e5', { strict: true });
    expect(parsed.moves).toEqual(['e4', 'e5']);
    expect(parsed.rejected).toEqual([{ ply: 1, token: 'xyz' }]);
  });

  it('判词、省略号、e.p.、评估符号都不算走法也不算错误', () => {
    const parsed = parsePgn('1. e4! e5?! 2. Nf3!? 1... Nc6 e.p. +=', { strict: true });
    expect(parsed.rejected).toEqual([]);
    expect(parsed.moves).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
  });

  it('括号里的变着不参与主线，也不会被当成错误', () => {
    const parsed = parsePgn('1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6', { strict: true });
    expect(parsed.rejected).toEqual([]);
    expect(parsed.moves).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
  });

  it('空着 "--" 不跳过：重放不了的棋谱要整份拒绝', () => {
    const parsed = parsePgn('1. e4 -- 2. d4', { strict: true });
    expect(parsed.rejected).toEqual([{ ply: 1, token: '--' }]);
  });

  it('严格模式不影响宽松模式的既有行为', () => {
    const loose = parsePgn('1. e4 xyz e5');
    expect(loose.moves).toEqual(['e4', 'e5']);
    expect(loose.rejected).toBeUndefined();
  });
});

describe('newImportBatch', () => {
  it('批次号是 8–24 位小写字母数字', () => {
    const batch = newImportBatch(NOW, () => 0.5);
    expect(batch).toMatch(/^[a-z0-9]{8,24}$/);
  });

  it('同一时刻不同随机数给出不同批次号（重试要能区分新批次）', () => {
    expect(newImportBatch(NOW, () => 0.1)).not.toBe(newImportBatch(NOW, () => 0.9));
  });
});

describe('importBlockers', () => {
  it('读不懂的 token 要点名到局和位置', () => {
    const blockers = importBlockers([
      record({ index: 2, rejected: [{ ply: 3, token: 'Qh9' }, { ply: 5, token: 'xx' }] }),
    ]);
    expect(blockers).toEqual([{ index: 2, kind: 'rejected', token: 'Qh9', ply: 3, count: 2 }]);
  });

  it('一步走法都没有的局也不能悄悄跳过', () => {
    expect(importBlockers([record({ index: 4, moves: [] })])).toEqual([{ index: 4, kind: 'empty' }]);
  });

  it('干净的文件没有拦路项', () => {
    expect(importBlockers([record(), record({ index: 2 })])).toEqual([]);
  });
});

describe('buildImportGames', () => {
  const batch = 'abc123def456';

  it('每局都带上下载来源、批次和序号拼出的 id', () => {
    const built = buildImportGames([record()], { batch, now: NOW });
    expect(built.batch).toBe(batch);
    expect(built.games).toHaveLength(1);
    const game = built.games[0];
    expect(game.v).toBe(2);
    expect(game.origin).toBe('imported');
    expect(game.mode).toBeNull();
    expect(game.level).toBeNull();
    expect(game.importBatch).toBe(batch);
    expect(game.id).toBe(`imp-${batch}-1`);
    expect(game.sans).toEqual(['e4', 'e5']);
    expect(game.at).toBe(Date.parse('2024-05-01T12:34:56Z'));
    expect(game.control).toEqual([300000, 3000]);
    expect(game.termination).toBe('normal');
    expect(game.opening).toEqual({ eco: 'B90', name: '西西里防御' });
    expect(game.startFen).toBeNull();
  });

  it('走法文本的收尾优先；文本没写才退回 Result 标签', () => {
    const [silent] = buildImportGames([
      record({ movesResult: '*', tags: { Result: '1/2-1/2' } }),
    ], { batch, now: NOW }).games;
    expect(silent.result).toBe('1/2-1/2');
    expect(silent.headerResult).toBe('1/2-1/2');

    const [noResult] = buildImportGames([record({ movesResult: '*' })], { batch, now: NOW }).games;
    expect(noResult.result).toBe('*');
    expect(noResult.headerResult).toBeNull();
    expect(noResult.termination).toBe('unterminated');
  });

  it('标签和走法文本打架时两者都交上去，由服务端退回整份文件', () => {
    const [game] = buildImportGames([
      record({ movesResult: '0-1', tags: { Result: '1-0' } }),
    ], { batch, now: NOW }).games;
    expect(game.result).toBe('0-1');
    expect(game.headerResult).toBe('1-0');
  });

  it('认不出的 Result 标签不进 headerResult（不拿它和服务端对账）', () => {
    const [game] = buildImportGames([
      record({ movesResult: '*', tags: { Result: '?' } }),
    ], { batch, now: NOW }).games;
    expect(game.headerResult).toBeNull();
    expect(game.result).toBe('*');
  });

  it('没有日期时按文件顺序错开一秒，不出现同一时刻的并列', () => {
    const built = buildImportGames([
      record({ date: null, time: null }),
      record({ index: 2, date: null, time: null }),
    ], { batch, now: NOW });
    expect(built.games[0].at).toBe(NOW - 1000);
    expect(built.games[1].at).toBe(NOW);
  });

  it('日期只到天时按零点算', () => {
    const [game] = buildImportGames([record({ time: null })], { batch, now: NOW }).games;
    expect(game.at).toBe(Date.parse('2024-05-01T00:00:00Z'));
  });

  it('没有时间控制、没有开局、没有起始局面时给 null，不编造', () => {
    const [game] = buildImportGames([
      record({ timeControl: { baseSeconds: null, incrementSeconds: null }, eco: '', opening: '' }),
    ], { batch, now: NOW }).games;
    expect(game.control).toBeNull();
    expect(game.opening).toBeNull();
    expect(game.startFen).toBeNull();
  });

  it('缺名字用 ? 代替；名字过长整批拼不出来', () => {
    const [game] = buildImportGames([record({ white: null, black: null })], { batch, now: NOW }).games;
    expect(game.white).toBe('?');
    expect(game.black).toBe('?');
    expect(buildImportGames([record({ white: 'x'.repeat(121) })], { batch, now: NOW })).toBeNull();
  });

  it('等级分标签原样带过去；认不出的值给 null，不补 0', () => {
    const [rated] = buildImportGames([record({ whiteElo: 1500, blackElo: 1650 })], { batch, now: NOW }).games;
    expect(rated.whiteElo).toBe(1500);
    expect(rated.blackElo).toBe(1650);

    const [unrated] = buildImportGames([record()], { batch, now: NOW }).games;
    expect(unrated.whiteElo).toBeNull();
    expect(unrated.blackElo).toBeNull();

    // 哪个是我的、哪个是对手的由服务端按它推断出的我方颜色分边，这层不替它分。
    const [junk] = buildImportGames([record({ whiteElo: '1500', blackElo: 0 })], { batch, now: NOW }).games;
    expect(junk.whiteElo).toBeNull();
    expect(junk.blackElo).toBeNull();
  });

  it('批次号不合法或没有局时整体作废', () => {
    expect(buildImportGames([record()], { batch: 'BAD BATCH', now: NOW })).toBeNull();
    expect(buildImportGames([], { batch, now: NOW })).toBeNull();
  });
});

describe('parseEntry：来源口径', () => {
  const base = {
    v: 2,
    id: 'imp-abc123def456-1',
    at: NOW,
    result: '1-0',
    white: 'Alice',
    black: 'Bob',
    termination: 'normal',
    sans: ['e4', 'e5'],
  };

  it('上传的棋谱 mode 必须是 null', () => {
    expect(parseEntry({ ...base, origin: 'imported', mode: null })?.origin).toBe('imported');
    expect(parseEntry({ ...base, origin: 'imported', mode: 'computer' })).toBeNull();
  });

  it('缺省来源按 played；v1 存档一律 played（不采信 payload 里的 imported）', () => {
    expect(parseEntry({ ...base, mode: 'local' })?.origin).toBe('played');
    const legacy = parseEntry({ ...base, v: 1, origin: 'imported', mode: 'local' });
    expect(legacy?.origin).toBe('played');
    expect(legacy?.legacy).toBe(true);
  });

  it('不认识的来源和 played+null 的组合都拒收', () => {
    expect(parseEntry({ ...base, origin: 'upload', mode: 'local' })).toBeNull();
    expect(parseEntry({ ...base, origin: 'played', mode: null })).toBeNull();
  });
});

describe('parseUploadGames：整条链的入口形状', () => {
  it('真导出里的判词与省略号不再把棋谱判坏', () => {
    const [game] = parseUploadGames(`[White "A"]
[Black "B"]
[Result "1-0"]

1. e4! e5 2. Nf3!? Nc6 3. Bb5 1-0`);
    expect(game.rejected).toEqual([]);
    expect(game.moves).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    expect(game.movesResult).toBe('1-0');
    expect(game.result).toBe('1-0');
  });

  it('读不懂的 token 留在 rejected 里，由界面整份拒绝', () => {
    const [game] = parseUploadGames(`[White "A"]
[Black "B"]

1. e4 Qh9 e5`);
    expect(game.rejected).toEqual([{ ply: 1, token: 'Qh9' }]);
    expect(importBlockers([game])).toHaveLength(1);
  });

  it('等级分标签读成整数；没写或写坏的一律 null（不补 0、不补 400）', () => {
    const [rated] = parseUploadGames(`[White "A"]
[Black "B"]
[WhiteElo "1500"]
[BlackElo "1650"]
[Result "1-0"]

1. e4 e5 1-0`);
    expect(rated.whiteElo).toBe(1500);
    expect(rated.blackElo).toBe(1650);

    const [bare] = parseUploadGames(`[White "A"]
[Black "B"]

1. e4 e5`);
    expect(bare.whiteElo).toBeNull();
    expect(bare.blackElo).toBeNull();

    const [junk] = parseUploadGames(`[White "A"]
[Black "B"]
[WhiteElo "?"]
[BlackElo "1500.5"]

1. e4 e5`);
    expect(junk.whiteElo).toBeNull();
    expect(junk.blackElo).toBeNull();
  });
});
