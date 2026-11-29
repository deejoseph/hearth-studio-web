/**
 * 题库核心：战术题的数据结构与导入解析。
 *
 * 一道题长这样：
 *   {
 *     id: 't1',
 *     fen: '2q1r1k1/...',         // 局面
 *     solution: ['e5e6', 'e8e7'],  // 正确走法序列（UCI）
 *     difficulty: 1500,            // 等级分（可选）
 *     tags: ['fork', 'medium'],    // 标签（可选）
 *     source: 'manual',            // 来源（可选）
 *   }
 *
 * 导入支持三种形式：
 *   1. PGN 字符串 —— 从变着里提取解法
 *   2. FEN + solution 对象 —— 单题直接构造
 *   3. 文件内容（PGN 文件，可能含多局）
 */

import { Chess, START_FEN } from '../engine/chess.js';

export function problemIdentity(problem) {
  return `${new Chess(problem.fen)._positionKey()}|${problem.solution.join(' ')}`;
}

/**
 * 题目身份跟着局面和解法走：同一道题反复导入，收藏和做题记录还能对上。
 * 只取 FEN 前四段 —— 半回合、回合数不同不算另一道题。
 */
function problemId(fen, solution) {
  const key = problemIdentity({ fen, solution });
  let hash = 5381;
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) + hash + key.charCodeAt(i)) >>> 0;
  }
  return `t${hash.toString(36)}`;
}

/**
 * 校验一道题的结构是否合法。
 *
 * @param {object} problem
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateProblem(problem) {
  if (!problem || typeof problem !== 'object') {
    return { valid: false, error: 'not an object' };
  }
  if (typeof problem.fen !== 'string') {
    return { valid: false, error: 'fen must be a string' };
  }
  if (!Array.isArray(problem.solution) || problem.solution.length === 0) {
    return { valid: false, error: 'solution must be a non-empty array' };
  }
  // 验证 FEN 能加载
  try {
    const chess = new Chess(problem.fen);
    // 验证解法走法能执行
    for (const moveStr of problem.solution) {
      // 判断是 UCI 格式 (e2e4) 还是 SAN 格式 (e4)
      const isUci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(moveStr);
      let move;
      if (isUci) {
        // UCI 格式：解析为对象
        const from = moveStr.slice(0, 2);
        const to = moveStr.slice(2, 4);
        const promotion = moveStr.length > 4 ? moveStr[4] : undefined;
        move = chess.move({ from, to, promotion });
      } else {
        // SAN 格式
        move = chess.move(moveStr);
      }
      if (!move) {
        return { valid: false, error: `illegal move in solution: ${moveStr}` };
      }
    }
  } catch (e) {
    return { valid: false, error: `invalid fen or solution: ${e.message}` };
  }
  return { valid: true };
}

/**
 * 从 FEN 和解法构造一道题。
 *
 * @param {string} fen
 * @param {string[]} solution - UCI 格式的走法序列
 * @param {object} [options]
 * @returns {object} problem
 */
export function problemFromFen(fen, solution, options = {}) {
  const { id, ...metadata } = options;
  const problem = {
    id: id || problemId(fen, solution),
    fen,
    solution,
    ...metadata,
  };
  const check = validateProblem(problem);
  if (!check.valid) {
    throw new Error(`Cannot create problem: ${check.error}`);
  }
  return problem;
}

/**
 * 简易 PGN 解析器：提取走法序列（含变着）。
 *
 * 这个解析器不追求完整 PGN 规范，只够从战术题 PGN 里提取主变或指定变着。
 * 返回所有找到的走法序列（每个序列是一个 string[]）。
 *
 * @param {string} pgn
 * @returns {string[][]} 每个元素是一条走法线（UCI 或 SAN，取决于输入）
 */
export function extractLinesFromPgn(pgn) {
  return extractLinesWithFen(pgn).map((line) => line.moves);
}

/**
 * 把 movetext 拆成 token 流，保留括号结构。
 * @param {string} text
 * @returns {string[]}
 */
function tokenizeMovetext(text) {
  // 先去掉注释 {…}
  text = text.replace(/\{[^}]*\}/g, '');
  // 去掉行注释 ;…
  text = text.replace(/;[^\n]*/g, '');
  // 去掉 NAG 代码 $1, $2, $!, $!! 等
  text = text.replace(/\$[0-9!?\+\-=]+/g, '');

  const tokens = [];
  let current = '';

  for (const ch of text) {
    if (ch === '(') {
      if (current.trim()) tokens.push(current.trim());
      tokens.push('(');
      current = '';
    } else if (ch === ')') {
      if (current.trim()) tokens.push(current.trim());
      tokens.push(')');
      current = '';
    } else if (/\s/.test(ch)) {
      if (current.trim()) {
        tokens.push(current.trim());
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.trim()) tokens.push(current.trim());

  return tokens;
}

function puzzleFen(chess) {
  const parts = chess.fen().split(' ');
  parts[3] = chess._positionKey().split(' ')[3];
  return parts.join(' ');
}

function extractLinesWithFen(pgn, startFen = START_FEN) {
  const text = pgn
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/;[^\n]*/g, '')
    .replace(/\$[0-9!?\+\-=]+/g, '');
  const mainLine = { moves: [], fen: startFen, chess: new Chess(startFen), order: -1 };
  const stack = [mainLine];
  const lines = [];
  let variationOrder = 0;

  for (const token of tokenizeMovetext(text)) {
    const current = stack[stack.length - 1];
    if (token === '(') {
      const fen = current.chess ? puzzleFen(current.chess) : current.fen;
      const variation = { moves: [], fen, chess: current.chess ? new Chess(fen) : null, order: variationOrder++ };
      stack.push(variation);
    } else if (token === ')') {
      if (stack.length === 1) continue;
      const variation = stack.pop();
      if (variation.moves.length > 0) lines.push(variation);
    } else if (/^\d+\.+$/.test(token) || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) {
      continue;
    } else {
      current.moves.push(token);
      if (current.chess) {
        const isUci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(token);
        const move = isUci
          ? current.chess.move({
            from: token.slice(0, 2),
            to: token.slice(2, 4),
            promotion: token.length > 4 ? token[4] : undefined,
          })
          : current.chess.move(token);
        if (!move) current.chess = null;
      }
    }
  }

  if (mainLine.moves.length > 0) lines.push(mainLine);
  return lines.sort((a, b) => a.order - b.order).map(({ moves, fen }) => ({ moves, fen }));
}

/**
 * 把 SAN 走法序列转成 UCI。
 *
 * @param {string} fen - 起始局面
 * @param {string[]} sans - SAN 格式的走法
 * @returns {string[]} UCI 格式的走法
 */
export function sanToUci(fen, sans) {
  const chess = new Chess(fen);
  const ucis = [];
  for (const san of sans) {
    let move = chess.move(san);
    if (!move) {
      // 教练手写解法时常把将杀写成 +、或者不写后缀；只差结尾 +/# 的按实际走法收下。
      const base = san.replace(/[+#]$/, '');
      for (const variant of [`${base}+`, `${base}#`]) {
        move = chess.move(variant);
        if (move) break;
      }
    }
    if (!move) {
      throw new Error(`Cannot parse SAN move: ${san} from FEN ${fen}`);
    }
    ucis.push(move.from + move.to + (move.promotion || ''));
  }
  return ucis;
}

/**
 * 从 PGN 字符串导入题目。
 *
 * 每局棋（或每个变着）被视为一道题，走法序列就是解法。
 *
 * @param {string} pgn
 * @param {object} [options]
 * @returns {object[]} problems
 */
export function importFromPgn(pgn, options = {}) {
  return importPgnDetailed(pgn, options).problems;
}

export function importPgnDetailed(pgn, options = {}) {
  const report = { problems: [], errors: [] };
  for (const [gameIndex, game] of splitPgnGames(pgn).entries()) {
    const tags = parsePgnTags(game);
    const startFen = tags.SetUp === '0' ? START_FEN : tags.FEN || START_FEN;
    let lines;
    try {
      lines = extractLinesWithFen(game, startFen);
    } catch (error) {
      report.errors.push({ game: gameIndex + 1, error: error.message });
      continue;
    }
    for (const [lineIndex, line] of lines.entries()) {
      try {
        const isUci = line.moves.every((move) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move));
        const solution = isUci ? line.moves : sanToUci(line.fen, line.moves);
        const metadata = {
          difficulty: Number.isFinite(Number(tags.Difficulty)) ? Number(tags.Difficulty) : undefined,
          tags: parsePgnTagsToTacticsTags(tags),
          source: 'pgn',
          sourceName: tags.Source || tags.Event || options.sourceName,
          sourceUrl: tags.Site || options.sourceUrl,
          license: tags.License || options.license,
          attribution: tags.Artist || tags.Author || options.attribution,
        };
        report.problems.push(problemFromFen(line.fen, solution, metadata));
      } catch (error) {
        report.errors.push({ game: gameIndex + 1, line: lineIndex + 1, error: error.message });
      }
    }
  }
  return report;
}

/**
 * 分割 PGN 文本为多个局。
 * @param {string} pgn
 * @returns {string[]}
 */
function splitPgnGames(pgn) {
  const games = [];
  const lines = pgn.split('\n');
  let current = [];
  let seenMovetext = false;

  for (const line of lines) {
    const trimmed = line.trim();

    // 空行：如果已经看到过走法文本，可能是局分隔
    if (trimmed === '') {
      if (seenMovetext && current.length > 0) {
        games.push(current.join('\n'));
        current = [];
        seenMovetext = false;
      }
      continue;
    }

    // Tag pair 开始
    if (trimmed.startsWith('[')) {
      // 如果已经看到走法文本，新的 tag 意味着新一局
      if (seenMovetext && current.length > 0) {
        games.push(current.join('\n'));
        current = [];
        seenMovetext = false;
      }
      current.push(line);
    } else {
      // 走法文本
      current.push(line);
      seenMovetext = true;
    }
  }

  // 最后一局
  if (current.length > 0) {
    games.push(current.join('\n'));
  }

  return games;
}

/**
 * 解析 PGN 的 tag pairs。
 * @param {string} pgn
 * @returns {object}
 */
function parsePgnTags(pgn) {
  const tags = {};
  const regex = /\[(\w+)\s+"([^"]*)"\]/g;
  let match;
  while ((match = regex.exec(pgn)) !== null) {
    tags[match[1]] = match[2];
  }
  return tags;
}

/**
 * 把 PGN tags 转成题库用的 tags。
 * @param {object} pgnTags
 * @returns {string[]}
 */
function parsePgnTagsToTacticsTags(pgnTags) {
  const tags = [];
  if (pgnTags.Event) tags.push(pgnTags.Event);
  if (pgnTags.Site) tags.push(pgnTags.Site);
  // 可以加更多映射
  return tags;
}

/**
 * 从文件内容导入（支持 PGN 文件）。
 *
 * @param {string} content - 文件文本内容
 * @param {string} [format='pgn'] - 文件格式：'pgn' 或 'fen'
 * @returns {object[]} problems
 */
export function importFromFile(content, format = 'pgn') {
  if (format === 'pgn') return importFromPgn(content);
  if (format === 'fen') return importFenDraft(content);
  if (format === 'csv') return importLichessCsv(content);
  throw new Error(`Unknown format: ${format}`);
}

export function importAuto(content) {
  return importAutoDetailed(content).problems;
}

export function importAutoDetailed(content) {
  const trimmed = String(content).trim();
  if (!trimmed) throw new Error('No content to import');
  if (/(^|\n)\s*fen\s*:/i.test(trimmed)) return importFenSolutionDetailed(trimmed);
  if (trimmed.startsWith('[') || /^\d+\./.test(trimmed)) return importPgnDetailed(trimmed);
  if (looksLikeCsv(trimmed)) return importLichessCsvDetailed(trimmed);
  const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.every(looksLikeFen)) return importFenDraftDetailed(trimmed);
  throw new Error('Cannot auto-detect format. Content should be PGN, FEN, fen:/solution: blocks, or Lichess CSV.');
}

function looksLikeCsv(text) {
  const header = text.split(/\r?\n/, 1)[0].toLowerCase();
  return header.includes(',') && header.includes('puzzleid') && header.includes('moves');
}

export function isFen(text) {
  return looksLikeFen(text) && isFenPosition(String(text).trim());
}

function looksLikeFen(text) {
  const parts = String(text).trim().split(/\s+/);
  return parts.length === 6 && /^[rnbqkpRNBQKP1-8/]+$/.test(parts[0]) && ['w', 'b'].includes(parts[1]);
}

function isFenPosition(fen) {
  try {
    const chess = new Chess(fen);
    const normalized = chess.fen().split(' ');
    normalized[3] = chess._positionKey().split(' ')[3];
    const input = fen.trim().split(/\s+/);
    input[3] = normalized[3];
    return input.join(' ') === normalized.join(' ');
  } catch {
    return false;
  }
}

export function importFenDraft(text) {
  return importFenDraftDetailed(text).problems;
}

export function importFenDraftDetailed(text) {
  const fens = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const report = { problems: [], errors: [] };
  for (const [index, fen] of fens.entries()) {
    if (!isFen(fen)) {
      report.errors.push({ line: index + 1, error: 'Invalid FEN: expected all six fields and a legal position' });
      continue;
    }
    report.problems.push({ fen, source: 'fen', draft: true });
  }
  return report;
}

/**
 * 教练手写的单题格式：一段一题，题与题之间空一行。
 *
 *   fen: r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4
 *   solution: Qxf7#
 *   difficulty: 900
 *
 * solution 写 SAN（Qxf7#）或 UCI（f3f7）都行；difficulty 可选，100–3000 之间。
 * 写坏的一段跳过、不拖垮整批 —— 教练一次贴十道题，错一道不该十道都进不来。
 *
 * @param {string} text
 * @returns {object[]} problems
 */
export function importFenSolutionFormat(text) {
  return importFenSolutionDetailed(text).problems;
}

export function importFenSolutionDetailed(text) {
  const report = { problems: [], errors: [] };
  const blocks = String(text).split(/\n\s*\n/);

  for (const [index, block] of blocks.entries()) {
    if (!block.trim()) continue;
    const fields = {};
    let fen = null;
    let solution = null;
    let difficulty;

    for (const rawLine of block.trim().split('\n')) {
      const line = rawLine.trim();
      if (line.startsWith('fen:')) {
        fen = line.slice(4).trim();
      } else if (line.startsWith('solution:')) {
        solution = line.slice(9).trim().split(/[\s,]+/).filter(Boolean);
      } else if (line.startsWith('difficulty:')) {
        const parsed = parseInt(line.slice(11).trim(), 10);
        if (!isNaN(parsed) && parsed >= 100 && parsed <= 3000) {
          difficulty = parsed;
        }
      } else if (/^(title|tags|sourceName|sourceUrl|license|attribution):/i.test(line)) {
        const separator = line.indexOf(':');
        fields[line.slice(0, separator).toLowerCase()] = line.slice(separator + 1).trim();
      }
    }

    if (!fen || !solution || solution.length === 0) {
      report.errors.push({ block: index + 1, error: 'Missing fen or solution' });
      continue;
    }

    try {
      const isUci = solution.every((move) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move));
      const options = {
        source: 'manual',
        title: fields.title,
        tags: fields.tags ? fields.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean) : undefined,
        sourceName: fields.sourcename,
        sourceUrl: fields.sourceurl,
        license: fields.license,
        attribution: fields.attribution,
      };
      if (difficulty !== undefined) options.difficulty = difficulty;
      report.problems.push(problemFromFen(fen, isUci ? solution : sanToUci(fen, solution), options));
    } catch (error) {
      report.errors.push({ block: index + 1, error: error.message });
    }
  }

  return report;
}

export function importLichessCsv(content) {
  return importLichessCsvDetailed(content).problems;
}

export function importLichessCsvDetailed(content) {
  const report = { problems: [], errors: [] };
  const rows = parseCsvRows(content);
  if (rows.length === 0) throw new Error('The CSV is empty');
  const headers = rows[0].map((header) => header.trim().toLowerCase());
  if (!['puzzleid', 'fen', 'moves'].every((name) => headers.includes(name))) {
    throw new Error('Expected Lichess CSV headers: PuzzleId,FEN,Moves');
  }
  for (const [rowIndex, row] of rows.slice(1).entries()) {
    const data = Object.fromEntries(headers.map((header, index) => [header, row[index]?.trim() || '']));
    try {
      const moves = data.moves.split(/\s+/).filter(Boolean);
      if (moves.length < 2) throw new Error('Moves needs an opponent setup and at least one solution move');
      const chess = new Chess(data.fen);
      const setup = chess.move({
        from: moves[0].slice(0, 2),
        to: moves[0].slice(2, 4),
        promotion: moves[0].length > 4 ? moves[0][4] : undefined,
      });
      if (!setup) throw new Error('Illegal setup move');
      const rating = Number(data.rating);
      report.problems.push(problemFromFen(puzzleFen(chess), moves.slice(1), {
        id: data.puzzleid ? `lichess-${data.puzzleid}` : undefined,
        source: 'lichess',
        sourceName: 'Lichess Puzzle Database',
        sourceUrl: data.gameurl || undefined,
        sourceId: data.puzzleid || undefined,
        license: 'CC0-1.0',
        attribution: 'Lichess Puzzle Database',
        difficulty: Number.isFinite(rating) && rating >= 100 && rating <= 3000 ? Math.round(rating) : undefined,
        tags: data.themes ? data.themes.split(/\s+/).filter(Boolean) : undefined,
      }));
    } catch (error) {
      report.errors.push({ row: rowIndex + 2, error: error.message });
    }
  }
  return report;
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  const content = String(text).replace(/^\uFEFF/, '');
  for (let index = 0; index < content.length; index++) {
    const ch = content[index];
    if (ch === '"') {
      if (quoted && content[index + 1] === '"') {
        value += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (ch === ',' && !quoted) {
      row.push(value);
      value = '';
    } else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && content[index + 1] === '\n') index++;
      row.push(value);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      value = '';
    } else {
      value += ch;
    }
  }
  row.push(value);
  if (row.some((cell) => cell.trim())) rows.push(row);
  return rows;
}
