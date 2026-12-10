/**
 * 上传棋谱的切分与头部字段归一（见 src/game/pgnUpload.js）。
 *
 * 样本照 lichess 与 chess.com 的真实导出格式写：多局连排、空行可有可无、
 * 注释和变着跨行，都是这两个站导出里真会出现的样子。切分只靠 tag 段边界，
 * 不靠空行；头部字段只认读得懂的值，读不懂就 null / 空。
 */
import { describe, expect, it } from 'vitest';
import { parsePgn } from '../src/game/pgnParser.js';
import {
  normalizePgnDate,
  normalizePgnTime,
  parseTimeControl,
  parseUploadGames,
  readElo,
  splitPgnGames,
} from '../src/game/pgnUpload.js';

const LICHESS = `[Event "Rated Blitz game"]
[Site "https://lichess.org/AbCd1234"]
[Date "2024.05.01"]
[Round "-"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]
[UTCDate "2024.05.01"]
[UTCTime "12:34:56"]
[WhiteElo "1850"]
[BlackElo "1790"]
[WhiteRatingDiff "+6"]
[BlackRatingDiff "-6"]
[Variant "Standard"]
[TimeControl "300+3"]
[ECO "B90"]
[Opening "Sicilian Defense: Najdorf Variation"]
[Termination "Normal"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 1-0

[Event "Rated Rapid game"]
[Site "https://lichess.org/EfGh5678"]
[Date "2024.05.02"]
[Round "-"]
[White "Carol"]
[Black "Dave"]
[Result "1/2-1/2"]
[UTCDate "2024.05.02"]
[UTCTime "08:05:00"]
[WhiteElo "1500"]
[BlackElo "1510"]
[Variant "Standard"]
[TimeControl "600+0"]
[ECO "C50"]
[Opening "Italian Game"]
[Termination "Normal"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. d3 Nf6 1/2-1/2`;

const CHESSCOM = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2024.05.03"]
[Round "-"]
[White "erik"]
[Black "hikaru"]
[Result "0-1"]
[CurrentPosition "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3"]
[Timezone "UTC"]
[ECO "C50"]
[ECOUrl "https://www.chess.com/openings/Italian-Game"]
[UTCDate "2024.05.03"]
[UTCTime "18:00:11"]
[WhiteElo "1500"]
[BlackElo "3200"]
[TimeControl "600"]
[Termination "hikaru won by resignation"]
[StartTime "18:00:11"]
[EndDate "2024.05.03"]
[EndTime "18:12:40"]
[Link "https://www.chess.com/game/live/1234567890"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. d3 Nf6 0-1

[Event "Live Chess"]
[Site "Chess.com"]
[Date "2024.05.04"]
[Round "-"]
[White "frank"]
[Black "grace"]
[Result "1-0"]
[Timezone "UTC"]
[UTCDate "2024.05.04"]
[UTCTime "09:30:00"]
[WhiteElo "1300"]
[BlackElo "1280"]
[TimeControl "180+2"]
[Termination "frank won by checkmate"]

1. d4 d5 2. c4 e6 3. Nc3 Nf6 1-0`;

describe('splitPgnGames', () => {
  it('lichess 多局导出按 tag 段边界切开', () => {
    const chunks = splitPgnGames(LICHESS);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain('[White "Alice"]');
    expect(chunks[0]).toContain('5. Nc3 a6 1-0');
    expect(chunks[1]).toContain('[White "Carol"]');
    expect(chunks[1]).toContain('4. d3 Nf6 1/2-1/2');
  });

  it('chess.com 导出同样切得开，尾部杂项标签不捣乱', () => {
    const chunks = splitPgnGames(CHESSCOM);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain('[Link "https://www.chess.com/game/live/1234567890"]');
    expect(chunks[1]).toContain('[White "frank"]');
  });

  it('单局文件、结尾没有空行也算一局', () => {
    const chunks = splitPgnGames('[Event "Solo"]\n[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. e4 e5 *');
    expect(chunks).toHaveLength(1);
    expect(chunks[0].endsWith('1. e4 e5 *')).toBe(true);
  });

  it('50 局连排、局与局之间没有空行也是一局不少、顺序不乱', () => {
    const text = Array.from({ length: 50 }, (_, i) => (
      `[Event "Batch ${i + 1}"]\n[White "W${i + 1}"]\n[Black "B${i + 1}"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 *`
    )).join('\n');
    expect(splitPgnGames(text)).toHaveLength(50);
    const games = parseUploadGames(text);
    expect(games).toHaveLength(50);
    expect(games.map((game) => game.white)).toEqual(Array.from({ length: 50 }, (_, i) => `W${i + 1}`));
  });

  it('CRLF 与 LF 切出同样的结果', () => {
    const crlf = LICHESS.replace(/\n/g, '\r\n');
    expect(splitPgnGames(crlf)).toEqual(splitPgnGames(LICHESS));
    expect(parseUploadGames(crlf).map((game) => game.white)).toEqual(['Alice', 'Carol']);
  });

  it('变着括号跨空行（中间还夹注释）不算新局', () => {
    const text = `[Event "With branch"]
[White "A"]
[Black "B"]
[Result "*"]

1. e4 (1... c5
{ 1... c5 是西西里 }

2. Nf3 d6 3. d4) 1... e5 2. Nf3 *

[Event "Next"]
[White "C"]
[Black "D"]
[Result "*"]

1. d4 d5 *`;
    const chunks = splitPgnGames(text);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain('3. d4)');
  });

  it('注释里以 [ 开头的行不当新局（注释可以跨行）', () => {
    const text = `[Event "With comment"]
[White "A"]
[Black "B"]
[Result "*"]

1. e4 {导出备注:
[Event "Not a game"]
[White "Nobody"]
} e5 *

[Event "Real next"]
[White "C"]
[Black "D"]
[Result "*"]

1. d4 d5 *`;
    const chunks = splitPgnGames(text);
    expect(chunks).toHaveLength(2);
    expect(chunks[1]).toContain('[White "C"]');
  });

  it('变着里行首的 tag 样文本也是变着内容，不是新局', () => {
    const text = `[Event "Variation"]
[White "A"]
[Black "B"]
[Result "*"]

1. e4 e5 (1... c5
[Event "Not a game"]
2. Nf3) 2. Nf3 Nc6 *`;
    expect(splitPgnGames(text)).toHaveLength(1);
  });

  it('% 开头的转义行整行丢弃，不混进棋谱也不影响切分', () => {
    const text = `% exported by some tool
[Event "A"]
[White "A1"]
[Black "A2"]
[Result "*"]

1. e4 e5 *

% between games
[Event "B"]
[White "B1"]
[Black "B2"]
[Result "*"]

1. d4 d5 *`;
    const chunks = splitPgnGames(text);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).not.toContain('exported by some tool');
    expect(chunks[1]).not.toContain('between games');
  });

  it('结果后面的尾部注释留在上一局，不单成一局', () => {
    const text = `[Event "A"]
[White "A1"]
[Black "A2"]
[Result "1-0"]

1. e4 e5 1-0
{ adjudicated, clock malfunction }

[Event "B"]
[White "B1"]
[Black "B2"]
[Result "*"]

1. d4 d5 *`;
    const chunks = splitPgnGames(text);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain('clock malfunction');
  });

  it('开头没有 tag 的说明不会变成一局棋', () => {
    const text = `Downloaded from example.com

[Event "A"]
[White "A1"]
[Black "A2"]
[Result "*"]

1. e4 e5 *`;
    const games = parseUploadGames(text);
    expect(games).toHaveLength(1);
    expect(games[0].white).toBe('A1');
  });

  it('空文件、纯说明文本都给空结果', () => {
    expect(splitPgnGames('')).toEqual([]);
    expect(splitPgnGames('   \n\n  ')).toEqual([]);
    expect(parseUploadGames('')).toEqual([]);
    expect(parseUploadGames('just some text, no tags, no moves')).toEqual([]);
  });
});

describe('parseUploadGames 头部字段', () => {
  it('lichess 两局：名字/等级分/日期/时限/结果/开局全对上', () => {
    const games = parseUploadGames(LICHESS);
    expect(games).toHaveLength(2);

    const first = games[0];
    expect(first.index).toBe(1);
    expect(first.white).toBe('Alice');
    expect(first.black).toBe('Bob');
    expect(first.whiteElo).toBe(1850);
    expect(first.blackElo).toBe(1790);
    expect(first.result).toBe('1-0');
    expect(first.date).toBe('2024-05-01');
    expect(first.time).toBe('12:34:56');
    expect(first.timeControl).toEqual({
      raw: '300+3',
      baseSeconds: 300,
      incrementSeconds: 3,
      movesPerPeriod: null,
      suddenDeathSeconds: null,
    });
    expect(first.eco).toBe('B90');
    expect(first.opening).toBe('西西里防御 · Najdorf Variation');
    expect(first.openingOfficial).toBe('Sicilian Defense: Najdorf Variation');
    expect(first.startFen).toBeNull();
    expect(first.moves).toEqual(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6']);

    const second = games[1];
    expect(second.index).toBe(2);
    expect(second.result).toBe('1/2-1/2');
    expect(second.opening).toBe('意大利开局');
  });

  it('chess.com 两局：没有 Opening 标签时用开局识别补，ECO 标签优先', () => {
    const games = parseUploadGames(CHESSCOM);
    expect(games).toHaveLength(2);

    expect(games[0].white).toBe('erik');
    expect(games[0].blackElo).toBe(3200);
    expect(games[0].timeControl.baseSeconds).toBe(600);
    expect(games[0].timeControl.incrementSeconds).toBe(0);
    expect(games[0].eco).toBe('C50');
    expect(games[0].opening.startsWith('意大利开局')).toBe(true);
    expect(games[0].openingOfficial.startsWith('Italian Game')).toBe(true);

    expect(games[1].timeControl).toEqual({
      raw: '180+2',
      baseSeconds: 180,
      incrementSeconds: 2,
      movesPerPeriod: null,
      suddenDeathSeconds: null,
    });
    // 这一局没有任何开局标签：ECO 和名字全靠识别推
    expect(games[1].eco).toMatch(/^D[0-9]{2}$/);
    expect(games[1].opening.startsWith('后翼弃兵拒绝')).toBe(true);
  });

  it('等级分只认正整数，缺失或非法一律 null（不补 0 / 400）', () => {
    expect(readElo('1850')).toBe(1850);
    expect(readElo(' 1650 ')).toBe(1650);
    expect(readElo('?')).toBeNull();
    expect(readElo('')).toBeNull();
    expect(readElo(undefined)).toBeNull();
    expect(readElo('abc')).toBeNull();
    expect(readElo('1810.5')).toBeNull();
    expect(readElo('-3')).toBeNull();
    expect(readElo('0')).toBeNull();
    expect(readElo('12345')).toBeNull();

    const game = parseUploadGames('[Event "No elo"]\n[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. e4 e5 *')[0];
    expect(game.whiteElo).toBeNull();
    expect(game.blackElo).toBeNull();
  });

  it('日期：UTCDate 优先，占位符和假日期给 null，Date/Time 兜底', () => {
    expect(normalizePgnDate('2024.05.01')).toBe('2024-05-01');
    expect(normalizePgnDate('2024-5-1')).toBe('2024-05-01');
    expect(normalizePgnDate('????.??.??')).toBeNull();
    expect(normalizePgnDate('2024.13.01')).toBeNull();
    expect(normalizePgnDate('2023.02.29')).toBeNull();
    expect(normalizePgnDate('2024.02.29')).toBe('2024-02-29');

    expect(normalizePgnTime('08:05')).toBe('08:05:00');
    expect(normalizePgnTime('8:05:09')).toBe('08:05:09');
    expect(normalizePgnTime('24:00:00')).toBeNull();

    const fallback = parseUploadGames('[Event "Fallback"]\n[Date "2024.06.07"]\n[Time "09:10:11"]\n[Result "*"]\n\n1. e4 e5 *')[0];
    expect(fallback.date).toBe('2024-06-07');
    expect(fallback.time).toBe('09:10:11');

    const utcWins = parseUploadGames('[Event "UTC wins"]\n[Date "2024.06.07"]\n[UTCDate "2024.06.08"]\n[UTCTime "01:02:03"]\n[Result "*"]\n\n1. e4 e5 *')[0];
    expect(utcWins.date).toBe('2024-06-08');
    expect(utcWins.time).toBe('01:02:03');

    const placeholder = parseUploadGames('[Event "Unknown date"]\n[UTCDate "????.??.??"]\n[Date "????.??.??"]\n[Result "*"]\n\n1. e4 e5 *')[0];
    expect(placeholder.date).toBeNull();
    expect(placeholder.time).toBeNull();
  });

  it('时限归一到每步秒数 + 增量；认不出的格式留 raw、数值 null', () => {
    expect(parseTimeControl('300+3')).toEqual({
      raw: '300+3', baseSeconds: 300, incrementSeconds: 3, movesPerPeriod: null, suddenDeathSeconds: null,
    });
    expect(parseTimeControl('600')).toEqual({
      raw: '600', baseSeconds: 600, incrementSeconds: 0, movesPerPeriod: null, suddenDeathSeconds: null,
    });
    expect(parseTimeControl('*300')).toEqual({
      raw: '*300', baseSeconds: 300, incrementSeconds: 0, movesPerPeriod: null, suddenDeathSeconds: null,
    });
    expect(parseTimeControl('40/7200:1800')).toEqual({
      raw: '40/7200:1800', baseSeconds: 180, incrementSeconds: 0, movesPerPeriod: 40, suddenDeathSeconds: 1800,
    });
    expect(parseTimeControl('40/7200')).toEqual({
      raw: '40/7200', baseSeconds: 180, incrementSeconds: 0, movesPerPeriod: 40, suddenDeathSeconds: null,
    });
    expect(parseTimeControl('?')).toBeNull();
    expect(parseTimeControl('-')).toBeNull();
    expect(parseTimeControl('')).toBeNull();
    expect(parseTimeControl(undefined)).toBeNull();
    expect(parseTimeControl('2 hours')).toEqual({
      raw: '2 hours', baseSeconds: null, incrementSeconds: null, movesPerPeriod: null, suddenDeathSeconds: null,
    });
  });

  it('结果以 Result 标签为准；标签非法或缺失时用走法文本末尾的结果', () => {
    const tagWins = parseUploadGames('[Event "Mismatch"]\n[Result "1-0"]\n\n1. e4 e5 0-1')[0];
    expect(tagWins.result).toBe('1-0');

    const noTag = parseUploadGames('[Event "No result tag"]\n\n1. e4 e5 0-1')[0];
    expect(noTag.result).toBe('0-1');

    const badTag = parseUploadGames('[Event "Bad result tag"]\n[Result "2-0"]\n\n1. e4 e5 1/2-1/2')[0];
    expect(badTag.result).toBe('1/2-1/2');

    const ongoing = parseUploadGames('[Event "Ongoing"]\n\n1. e4 e5')[0];
    expect(ongoing.result).toBe('*');
  });

  it('开局：标签优先；没有标签用识别推；词典没中文的留英文', () => {
    const tagged = parseUploadGames('[Event "Tagged"]\n[ECO "B90"]\n[Opening "Sicilian Defense: Najdorf Variation"]\n[Result "*"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 *')[0];
    expect(tagged.eco).toBe('B90');
    expect(tagged.opening).toBe('西西里防御 · Najdorf Variation');
    expect(tagged.openingOfficial).toBe('Sicilian Defense: Najdorf Variation');

    const inferred = parseUploadGames('[Event "Inferred"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 *')[0];
    expect(inferred.eco).toBe('C50');
    expect(inferred.opening).toBe('意大利开局');
    expect(inferred.openingOfficial).toBe('Italian Game');

    const english = parseUploadGames('[Event "Unmapped"]\n[ECO "B00"]\n[Opening "Borg Defense"]\n[Result "*"]\n\n1. e4 g5 *')[0];
    expect(english.eco).toBe('B00');
    expect(english.opening).toBe('Borg Defense');
    expect(english.openingOfficial).toBe('Borg Defense');
  });

  it('带 [FEN] 的棋谱用 FEN 起点，不硬套标准开局', () => {
    const fen = '8/6pk/8/7p/4K2P/5P2/8/8 b - - 3 61';
    const game = parseUploadGames(`[Event "Endgame"]
[SetUp "1"]
[FEN "${fen}"]
[White "A"]
[Black "B"]
[Result "*"]

1... g6 2. Kf4 *`)[0];
    expect(game.startFen).toBe(fen);
    expect(game.moves).toEqual(['g6', 'Kf4']);
    // 残局起点套不上开局库、又没标签 —— 不能瞎报
    expect(game.eco).toBe('');
    expect(game.opening).toBe('');
  });

  it('标签和走法之间没有空行也照样读出走法', () => {
    const game = parseUploadGames('[Event "Tight"]\n[White "A"]\n[Black "B"]\n[Result "*"]\n1. e4 e5 2. Nf3 *')[0];
    expect(game.moves).toEqual(['e4', 'e5', 'Nf3']);
  });

  it('单局解析的返回形状没被这层改动（复盘那条路照旧）', () => {
    const parsed = parsePgn('[Event "X"]\n\n1. e4 e5 *');
    expect(Object.keys(parsed).sort()).toEqual(['comments', 'moves', 'result', 'tags']);
    expect(parsed.moves).toEqual(['e4', 'e5']);
  });
});
