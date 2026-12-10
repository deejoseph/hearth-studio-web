/**
 * 上传棋谱：多局切分 + 每局头部字段归一。
 *
 * parsePgn 只认单局：一份多局导出的文件会被它并成一局 —— 后一局的
 * White/Result 直接把前一局覆盖掉。真实上传场景（lichess/chess.com 的
 * 「导出全部对局」）一次就是几十到几百局，所以先在这里切开，再交给 parsePgn。
 *
 * 切分只认一条规则：**本局已经离开 tag 段之后，再遇到行首的 tag 行就是新一局**。
 * 空行不是分隔符 —— 变着括号可以跨空行，注释里也可能出现以 '[' 开头的行，
 * 所以注释/括号的深度要跨行跟踪；'%' 开头的转义行整行丢弃（PGN 标准）。
 *
 * 头部字段只做"读懂 + 归一"：等级分非法就是 null（不补 0 或 400），认不出的
 * 值不进数据库。走法是否真的合法由服务端重放来校验（上传通道 #492），这层
 * 不替服务端下结论。
 */
import { RESULTS, parsePgn, startFenFromTags } from './pgnParser.js';
import { identifyOpening, openingDisplayName } from './opening.js';
import { START_FEN } from '../engine/chess.js';

const TAG_LINE = /^\[[A-Za-z0-9_]+\s+"/;

/**
 * 把一份 PGN 文件切成 N 个单局文本。
 *
 * @param {string} text
 * @returns {string[]}
 */
export function splitPgnGames(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  const games = [];
  let current = [];
  let sawTag = false;
  let sawMovetext = false;
  let inComment = false;
  let parenDepth = 0;

  const flush = () => {
    const game = current.join('\n').trim();
    current = [];
    sawTag = false;
    sawMovetext = false;
    if (game) games.push(game);
  };

  for (const line of source.split('\n')) {
    const trimmed = line.trim();
    const topLevel = !inComment && parenDepth === 0;

    if (topLevel && trimmed.startsWith('%')) continue;

    const isTagLine = topLevel && TAG_LINE.test(trimmed);
    if (isTagLine && sawMovetext) flush();
    if (isTagLine) sawTag = true;
    current.push(line);
    // tag 行整行算头部，不参与括号/注释计数（引号里的 '[' '}' 不该改深度）
    if (isTagLine) continue;

    if (trimmed !== '' && (sawTag || /^1\./.test(trimmed))) sawMovetext = true;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inComment) {
        if (ch === '}') inComment = false;
        continue;
      }
      if (ch === '{') {
        inComment = true;
        continue;
      }
      if (ch === ';') break; // ';' 注释到行尾
      if (ch === '(') parenDepth++;
      else if (ch === ')' && parenDepth > 0) parenDepth--;
    }
  }

  flush();
  return games;
}

/**
 * parsePgn 用空行分「标签段/走法段」。有些导出把第一行走法紧贴在最后一条 tag
 * 的下一行，parsePgn 会把走法一起吃进标签段、一个走法都不剩。这里在标签段
 * 末尾补一个空行，不动 parsePgn 本身。
 */
function separateTagBlock(chunk) {
  const out = [];
  let prevTag = false;
  for (const line of chunk.split('\n')) {
    const trimmed = line.trim();
    const isTag = TAG_LINE.test(trimmed);
    if (prevTag && trimmed !== '' && !isTag) out.push('');
    out.push(line);
    prevTag = isTag;
  }
  return out.join('\n');
}

/** 名字一类的文本字段：空和 '?' 都算「没写」。 */
function readText(value) {
  const text = String(value ?? '').trim();
  return text === '' || text === '?' ? null : text;
}

/**
 * 等级分：只认整数。非法/缺失一律 null —— 不默认 0（0 不是等级分，
 * 是占位符），也不默认 400（他 12-03 摘掉初始 400 就是同一理由）。
 */
export function readElo(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{1,4}$/.test(text)) return null;
  const elo = Number(text);
  return elo >= 1 ? elo : null;
}

/**
 * PGN 日期 `YYYY.MM.DD`（也收 `-` `/` 分隔）→ `YYYY-MM-DD`。
 * `????.??.??` 这类占位符和不存在的日期给 null。
 */
export function normalizePgnDate(value) {
  const match = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const stamp = new Date(Date.UTC(year, month - 1, day));
  if (stamp.getUTCFullYear() !== year || stamp.getUTCMonth() !== month - 1 || stamp.getUTCDate() !== day) {
    return null;
  }
  return `${match[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** PGN 时间 `HH:MM[:SS]` → 补零的 `HH:MM:SS`；非法给 null。 */
export function normalizePgnTime(value) {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] === undefined ? 0 : Number(match[3]);
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
}

/**
 * TimeControl 归一。PGN 里单位是**秒**（棋谱库的 control 是毫秒，别混）：
 *   `300+3` → 每步 300 秒 + 3 秒增量
 *   `600`   → 每步 600 秒，无增量
 *   `*300`  → 沙漏，每步 300 秒
 *   `40/7200:1800` → 40 步 7200 秒（折合每步 180 秒），之后 1800 秒
 * `?` / `-`（不限时或未知）和缺失给 null；认不出的格式 raw 照留、数值为 null。
 */
export function parseTimeControl(value) {
  const raw = String(value ?? '').trim();
  if (raw === '' || raw === '?' || raw === '-' || raw === '--') return null;

  let match = /^\*(\d+)$/.exec(raw);
  if (match) {
    return { raw, baseSeconds: Number(match[1]), incrementSeconds: 0, movesPerPeriod: null, suddenDeathSeconds: null };
  }
  match = /^(\d+)\+(\d+)$/.exec(raw);
  if (match) {
    return { raw, baseSeconds: Number(match[1]), incrementSeconds: Number(match[2]), movesPerPeriod: null, suddenDeathSeconds: null };
  }
  match = /^(\d+)\/(\d+)(?::(\d+))?$/.exec(raw);
  if (match) {
    const moves = Number(match[1]);
    return {
      raw,
      baseSeconds: moves > 0 ? Math.round(Number(match[2]) / moves) : null,
      incrementSeconds: 0,
      movesPerPeriod: moves,
      suddenDeathSeconds: match[3] === undefined ? null : Number(match[3]),
    };
  }
  match = /^(\d+)$/.exec(raw);
  if (match) {
    return { raw, baseSeconds: Number(match[1]), incrementSeconds: 0, movesPerPeriod: null, suddenDeathSeconds: null };
  }
  return { raw, baseSeconds: null, incrementSeconds: null, movesPerPeriod: null, suddenDeathSeconds: null };
}

function readPlayedAt(tags) {
  const utcDate = normalizePgnDate(tags.UTCDate);
  if (utcDate !== null) return { date: utcDate, time: normalizePgnTime(tags.UTCTime) };
  return { date: normalizePgnDate(tags.Date), time: normalizePgnTime(tags.Time) };
}

/**
 * 开局：有标签用标签，没有就用现有开局识别推。两个来源都只给「读得懂的」，
 * 认不出来就是空 —— 不拿 ECO 码去猜族名，也不造译名；词典没中文的显示英文。
 */
function readOpening(tags, startFen, moves) {
  const inferred = moves.length > 0 ? identifyOpening(startFen, moves) : null;
  const tagEco = String(tags.ECO ?? '').trim().toUpperCase();
  const tagName = String(tags.Opening ?? '').trim();
  const eco = /^[A-E][0-9]{2}$/.test(tagEco) ? tagEco : (inferred?.eco ?? '');
  const officialName = tagName || inferred?.officialName || '';
  if (!eco && !officialName) return null;
  return { eco, name: openingDisplayName(officialName), officialName };
}

/**
 * 一份上传文件 → 逐局记录。
 *
 * 返回的每局是：
 *   { index, pgn, tags, startFen, moves, result, movesResult, rejected,
 *     white, black, whiteElo, blackElo, date, time, timeControl,
 *     eco, opening, openingOfficial }
 *
 * `result` 优先用 Result 标签（展示口径）；`movesResult` 是走法文本末尾那个
 * 结果标记 —— 上传时两个分开交给服务端对账，头写 1-0、走法却以 0-1 收尾的
 * 棋谱会被整份退回来，而不是闷头存一个。
 *
 * `rejected` 是严格模式（parsePgn strict）记下的读不懂的 token：非空就说明
 * 这局会缺走法，调用方必须整份拒绝，不能只传剩下的。
 *
 * 纯垃圾段（既没有 tag 也没有走法，比如文件头的一行说明）会被丢掉，
 * index 按留下的局从 1 重排。
 */
export function parseUploadGames(text) {
  const games = [];
  for (const chunk of splitPgnGames(text)) {
    const pgn = separateTagBlock(chunk);
    const parsed = parsePgn(pgn, { strict: true });
    // 严格模式下文件头说明也会变成 rejected token，但它既没 tag 也没读出一步棋，
    // 认不出是「对局」，只能算垃圾段。有 tag 的坏局不在此列，会留下来报错。
    if (Object.keys(parsed.tags).length === 0 && parsed.moves.length === 0) continue;

    const startFen = startFenFromTags(parsed.tags);
    const opening = readOpening(parsed.tags, startFen ?? START_FEN, parsed.moves);
    const playedAt = readPlayedAt(parsed.tags);
    games.push({
      index: games.length + 1,
      pgn,
      tags: parsed.tags,
      startFen,
      moves: parsed.moves,
      result: RESULTS.includes(parsed.tags.Result) ? parsed.tags.Result : parsed.result,
      movesResult: parsed.result,
      rejected: parsed.rejected,
      white: readText(parsed.tags.White),
      black: readText(parsed.tags.Black),
      whiteElo: readElo(parsed.tags.WhiteElo),
      blackElo: readElo(parsed.tags.BlackElo),
      date: playedAt.date,
      time: playedAt.time,
      timeControl: parseTimeControl(parsed.tags.TimeControl),
      eco: opening?.eco ?? '',
      opening: opening?.name ?? '',
      openingOfficial: opening?.officialName ?? '',
    });
  }
  return games;
}
