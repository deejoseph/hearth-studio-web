// 从 tools/openings/eco-names.txt（老师整理的 ECO 开局名称一览表）生成走法路径数据。
//
// 我们的 src/data/openings.js 只有「局面 -> ECO + 英文名」，且不是前缀封闭的：
// 例 1.d4 Nf6 2.c4 c5 在表里，3.d5 之后的局面不在，所以走法顺序只能从这张表重建。
// 用法: node tools/openings/build-opening-lines.mjs
// 输出: src/data/openingLines.js（500 个 ECO 码 -> 中文名 + SAN 走法链 + 父节点 + 英文族名对照）
//
// 表是手打的：走法粘连（Nc3Nc6、7d5、Be2e5、O-Of6）与漏符号（dc 应为 dxc6）都有，
// 所以切词按 SAN 正则取候选，再用棋规试 '+/#' 回退；解析不完就标 problem，不猜。

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Chess, START_FEN } from '../../src/engine/chess.js';
import { default as OPENINGS } from '../../src/data/openings.js';
import { CHINESE_NAMES } from '../../src/game/opening.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(here, 'eco-names.txt');
const OUTPUT = path.join(here, '..', '..', 'src', 'data', 'openingLines.js');

// 表里明显的手打错误：只补走法原文，中文名照表。
const MANUAL_MOVES = {
  C69: {
    moves: '1 e4 e5 2 Nf3 Nc6 3 Bb5 a6 4.Bxc6 dxc6 5.O-O Nf6',
    note: '原文「4 Bxc6 dc 5 O-Of6 6」：dc 补成 dxc6，末尾 6 无着法故截断',
  },
};
// 本来就不是一条线路的行（候选首着 / 一类总称），不猜。
// 括号里的来源事实照写在说明里，但不合成线路：这类码管的是一个分支族，不是一个局面。
const NO_LINE = {
  A00: {
    alternatives: ['a3', 'b3', 'd3', 'g4'],
    note: '原文给 4 个候选首着（a3, b3, d3, g4），不是一条线路。来源表（lichess，CC0-1.0）里 A00 管 14 个不常见首着：Na3 / Nc3 / Nh3 / a3 / a4 / b4 / c3 / d3 / e3 / f3 / g3 / g4 / h3 / h4；b3 在来源表里归 A01（尼佐-拉尔森开局），不在 A00',
  },
  B00: {
    note: '原文只给族名，没有走法顺序。来源表（lichess，CC0-1.0）里 B00 是「1.e4 之后黑方不常见应着」的总称：1.e4 本体（King\'s Pawn Game）与 Na6 / Nc6 / Nh6 / a5 / a6 / b6 / d6 / f5 / f6 / g5 / h5 / h6 都记在 B00',
  },
};

// 老师表里只给变着手（或只给族名）的五行：按来源表补齐整条线路。
// via = 用老师自己的哪一行当父节点，tail = 从那一行往后要续的着法，ref = 来源表里那一格的整条线路。
// 只有「老师的线路 + tail」和 ref 落在同一个局面时才补，落点不同就不补（宁可缺，不可造）。
// 来源: lichess-org/chess-openings a.tsv–e.tsv（CC0-1.0，2026-12-02 取），与 src/data/openings.js 同源。
const SOURCE_FILL = {
  A63: {
    via: 'A62',
    tail: 'O-O Nbd7',
    ref: '1. d4 Nf6 2. c4 e6 3. g3 c5 4. d5 exd5 5. cxd5 d6 6. Nc3 g6 7. Bg2 Bg7 8. Nf3 O-O 9. O-O Nbd7',
  },
  A64: {
    via: 'A62',
    tail: 'O-O a6 a4 Nbd7 Nd2 Re8',
    ref: '1. d4 Nf6 2. c4 e6 3. g3 c5 4. d5 exd5 5. cxd5 d6 6. Nc3 g6 7. Bg2 Bg7 8. Nf3 O-O 9. O-O a6 10. a4 Nbd7 11. Nd2 Re8',
  },
  A69: {
    via: 'A68',
    tail: 'Be2 Re8',
    ref: '1. d4 Nf6 2. c4 c5 3. d5 e6 4. Nc3 exd5 5. cxd5 d6 6. e4 g6 7. f4 Bg7 8. Nf3 O-O 9. Be2 Re8',
  },
  A78: {
    via: 'A77',
    tail: 'Na6',
    ref: '1. d4 Nf6 2. c4 e6 3. Nf3 c5 4. d5 exd5 5. cxd5 d6 6. Nc3 g6 7. e4 Bg7 8. Be2 O-O 9. O-O Re8 10. Nd2 Na6',
  },
  A79: {
    via: 'A78',
    tail: 'f3',
    ref: '1. d4 Nf6 2. c4 c5 3. d5 e6 4. Nc3 exd5 5. cxd5 d6 6. e4 g6 7. Nf3 Bg7 8. Be2 O-O 9. O-O Re8 10. Nd2 Na6 11. f3',
  },
};

// 表名被走法记号吃掉的行：只重写名字，走法照表。原话留在 note 里，eco-names.txt 不动。
const NAME_FIX = {
  A78: {
    zh: '别诺尼防御，古典体系，10...Na6变化',
    note: '名称原文「别诺尼防御，古典体系，...Re8 and ...Na6的变化」开头两个点是黑方走法记号串进了名字；'
      + '该行线路止于 10...Na6（10.Nd2 在上一行 A77），照老师 A76「9...Re8变化」的写法重写为「10...Na6变化」',
  },
};

const posKey = (fen) => String(fen).trim().split(/\s+/).slice(0, 3).join(' ');
const OPENING_POSITIONS = new Map();
for (const [key, entry] of Object.entries(OPENINGS)) {
  OPENING_POSITIONS.set(key, { eco: entry[0], name: entry[1] });
}

// SAN 形状（整段匹配）。粘连如 "Nf3g6" 既像 "Nf3"+"g6" 也像 "N(f3)->g6"，
// 所以只按形状取候选，最终由棋规决定切多长：从短到长试，第一个合法的算数。
const SAN_SHAPE = /^(?:O-O|O-O-O|[KQRBN](?:[a-h1-8])?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)$/;
// 表里手数有时带点（9.O-O / 9...Nbd7），有时只有数字（1 d4）。
const MOVE_HEAD = /(?:^|[^0-9A-Za-z])(\d{1,2})[.\s]*(?=[KQRBNOa-h])/g;
const asciiOnly = (text) => String(text)
  .replace(/[^\x20-\x7e]/g, ' ')
  .replace(/0-0-0/g, 'O-O-O')
  .replace(/0-0/g, 'O-O')
  .replace(/\s+/g, ' ')
  .trim();

// 变例名里也会出现手数（「古典体系，不走9.O-O的变化，1 d4 …」），所以完整线路要从
// 编号 1 的那个切点起算；整行没有 1 才当成「只给变着手」。
function moveHeadMatches(body) {
  const found = [];
  MOVE_HEAD.lastIndex = 0;
  for (let match = MOVE_HEAD.exec(body); match; match = MOVE_HEAD.exec(body)) {
    const start = match.index + match[0].indexOf(match[1]);
    found.push({
      index: start,
      number: Number(match[1]),
      // 「9...Nbd7」= 黑着，「9.O-O」= 白着
      blackDots: /^\.\./.test(body.slice(start + match[1].length)),
    });
    if (match.index === MOVE_HEAD.lastIndex) MOVE_HEAD.lastIndex += 1;
  }
  return found;
}

function splitRow(body) {
  const heads = moveHeadMatches(body);
  const chosen = heads.find((head) => head.number === 1) || heads[0] || null;
  if (chosen) {
    return {
      name: body.slice(0, chosen.index).replace(/[，,、\s]+$/g, ''),
      moveNumber: chosen.number,
      moves: asciiOnly(body.slice(chosen.index)),
    };
  }
  const asciiAt = body.search(/[A-Za-z0-9]/);
  if (asciiAt >= 0) {
    return {
      name: body.slice(0, asciiAt).replace(/[，,、\s]+$/g, ''),
      moveNumber: null,
      moves: asciiOnly(body.slice(asciiAt)),
    };
  }
  return { name: body, moveNumber: null, moves: '' };
}

function candidates(san) {
  const bare = san.replace(/[+#]/g, '');
  return [san, `${san}+`, `${san}#`, bare, `${bare}+`, `${bare}#`];
}

// 先剥空白、标点和手数（"2 c4 c5" / "9...Nbd7" / "9.O-O"）。
// 手数也可能和走法粘在一起（"5cxd5"、"7d5"），所以数字后面没有分隔符时，
// 只要紧跟着走法首字符就剥掉。
const trimHead = (text) => text
  .replace(/^[\s.!?，,;；]+/, '')
  .replace(/^\d{1,2}(?:[\s.!?]+|(?=[KQRBNOa-h]))/, '')
  .replace(/^[\s.!?+#，,;；]+/, '');

// 取下一个走法：形状匹配 + 棋规合法，两者都过的最短切法算数（长易位例外）。
// 返回引擎规范化的 SAN（带 '+/#'）：本引擎按字符串严格匹配 SAN，
// 「Bb5」和「Bb5+」是两个不同的走法，所以存进数据的必须是引擎自己会印的那种写法。
function takeToken(game, rest) {
  const tryLength = (len) => {
    const token = rest.slice(0, len);
    if (!SAN_SHAPE.test(token)) return null;
    let made = null;
    for (const san of candidates(token)) {
      made = game.move(san);
      if (made) break;
    }
    if (!made) return null;
    let used = len;
    while (used < rest.length && /[+#!?]/.test(rest[used])) used += 1;
    return { token, used, san: made.san };
  };
  if (rest.startsWith('O-O-O')) {
    const long = tryLength(5);
    if (long) return long;
  }
  for (let len = 2; len <= 6; len += 1) {
    const taken = tryLength(len);
    if (taken) return taken;
  }
  return null;
}

// 从 text 起尽量多切合法 SAN。complete = 尾巴里不再有走法形状（只剩中文说明或空）。
function replay(fen, text) {
  const game = new Chess(fen);
  const played = [];
  let rest = text;
  let stoppedAt = '';
  for (let guard = 0; guard < 64; guard += 1) {
    rest = trimHead(rest);
    if (!rest) break;
    const taken = takeToken(game, rest);
    if (!taken) {
      stoppedAt = rest;
      break;
    }
    played.push(taken.san);
    rest = rest.slice(taken.used);
  }
  const leftovers = asciiOnly(trimHead(rest)).replace(/^(?:\d{1,2})?[.\s!?]*$/g, '').trim();
  return { played, stoppedAt, complete: !leftovers, fen: game.fen() };
}

function tailStart(text) {
  const heads = moveHeadMatches(text);
  const head = heads[0];
  if (!head) return null;
  return { number: head.number, color: head.blackDots ? 'b' : 'w' };
}


const rows = readFileSync(SOURCE, 'utf8')
  .split(/\r?\n/)
  .filter((line) => /^[A-E]\d\d\s/.test(line))
  .map((line) => {
    const eco = line.slice(0, 3);
    const { name, moveNumber, moves } = splitRow(line.slice(4).trim());
    const segments = name.split(/[，,]/).map((s) => s.trim()).filter(Boolean);
    return {
      eco,
      zh: segments.join('，'),
      family: segments[0] || '',
      variation: segments.slice(1).join('，'),
      // 变例归属用「族名 + 第一级变例名」，比整串名字稳（后面还会带"9.O-O的变化"这种尾巴）
      scope: segments.slice(0, 2).join('/'),
      moveNumber,
      moves,
      sans: [],
      fen: null,
      parent: null,
      problem: null,
      note: null,
    };
  });

const byEco = new Map(rows.map((row) => [row.eco, row]));

for (const row of rows) {
  const skip = NO_LINE[row.eco];
  if (skip) {
    row.problem = skip.note;
    row.alternatives = skip.alternatives || null;
    row.note = skip.note;
    continue;
  }
  const forced = MANUAL_MOVES[row.eco];
  const source = forced ? asciiOnly(forced.moves) : row.moves;
  if (forced) row.note = forced.note;
  if (!source) {
    row.problem = row.variation ? '只给变着手，缺完整线路' : '没有走法顺序';
    continue;
  }
  if (row.moveNumber !== 1) {
    row.problem = row.moveNumber
      ? `只给变着手（从第 ${row.moveNumber} 手起）`
      : '只给变着手（原文未标手数）';
    row.tailMoves = source;
    continue;
  }
  const result = replay(START_FEN, source);
  row.sans = result.played;
  row.fen = result.played.length ? result.fen : null;
  if (!result.played.length) row.problem = `第 1 手就无法解析：「${source.slice(0, 24)}」`;
  else if (!result.complete) row.problem = `走到 ${result.played.length} 手后无法解析：「${asciiOnly(result.stoppedAt).slice(0, 24)}」`;
}

// 变着手只接在「同族同变例 + 刚好停在该手之前」的唯一线路上；不唯一或接不上就不推。
for (let pass = 0; pass < 4; pass += 1) {
  let progressed = false;
  for (const row of rows) {
    if (!row.tailMoves || row.sans.length) continue;
    const start = tailStart(row.tailMoves);
    if (!start) continue;
    const need = start.color === 'w' ? (start.number - 1) * 2 : start.number * 2 - 1;
    const anchors = rows.filter((other) => other !== row
      && other.scope === row.scope
      && other.sans.length === need);
    if (!anchors.length) {
      row.anchorNote = `同变例里没有停在第 ${need} 手之前的线路`;
      continue;
    }
    if (anchors.length > 1) {
      row.anchorNote = `${anchors.length} 条同变例线路都停在第 ${need} 手之前`;
      continue;
    }
    const anchor = anchors[0];
    const result = replay(anchor.fen, row.tailMoves);
    if (!result.played.length || !result.complete) {
      row.anchorNote = `接到 ${anchor.eco} 之后仍解析不完`;
      continue;
    }
    row.sans = [...anchor.sans, ...result.played];
    row.fen = result.fen;
    row.parent = anchor.eco;
    row.derivedFrom = anchor.eco;
    row.problem = null;
    row.note = `线路由 ${anchor.eco} 的完整线路补全（原文只给变着手）`;
    delete row.tailMoves;
    progressed = true;
  }
  if (!progressed) break;
}

// 来源表补线：老师的父行线路 + 续着，落点必须和来源那一格一致。A79 接 A78，所以要重复到有进展为止。
const filled = [];
const fillSkipped = new Set();
for (let pass = 0; pass < 3; pass += 1) {
  let progressed = false;
  for (const [eco, fill] of Object.entries(SOURCE_FILL)) {
    const row = byEco.get(eco);
    if (!row || row.sans.length) continue;
    const anchor = byEco.get(fill.via);
    if (!anchor || !anchor.sans.length) continue;
    const mine = replay(anchor.fen, fill.tail);
    const ref = replay(START_FEN, fill.ref);
    const reason = !mine.played.length
      ? `「${fill.tail}」接在 ${fill.via} 之后无法解析`
      : !mine.complete
        ? `「${fill.tail}」接到 ${fill.via} 之后还剩「${asciiOnly(mine.stoppedAt).slice(0, 20)}」解析不完`
        : !ref.played.length || !ref.complete
          ? '来源表那条线路自己解析不完'
          : posKey(mine.fen) !== posKey(ref.fen)
            ? `落点与来源表不一致（本行 ${mine.fen.split(' ')[0]} / 来源 ${ref.fen.split(' ')[0]}）`
            : '';
    if (reason) {
      fillSkipped.add(`${eco}: ${reason}`);
      row.fillNote = reason;
      continue;
    }
    row.sans = [...anchor.sans, ...mine.played];
    row.fen = mine.fen;
    row.parent = anchor.eco;
    row.problem = null;
    row.note = `按来源表补线：${fill.via} 的线路 + ${fill.tail}（老师原文只给变着手）。来源 lichess-org/chess-openings，CC0-1.0`;
    delete row.tailMoves;
    filled.push(`${eco}<-${fill.via}`);
    progressed = true;
  }
  if (!progressed) break;
}

// 父节点 = 走法链的最长真前缀（同变例优先，其次 ECO 码小的）。
for (const row of rows) {
  if (!row.sans.length || row.parent) continue;
  let best = null;
  let bestRank = -1;
  for (const other of rows) {
    if (other === row || !other.sans.length || other.sans.length >= row.sans.length) continue;
    if (!other.sans.every((san, index) => row.sans[index] === san)) continue;
    const rank = other.sans.length * 2 + (other.scope === row.scope ? 1 : 0);
    if (!best || rank > bestRank) {
      best = other;
      bestRank = rank;
    }
  }
  if (best) row.parent = best.eco;
}

// 名字重写放在最后：走法、父节点、英文名都按表算，只有显示用的中文名换掉。
const renamed = [];
for (const [eco, fix] of Object.entries(NAME_FIX)) {
  const row = byEco.get(eco);
  if (!row || row.zh === fix.zh) continue;
  renamed.push(`${eco}「${row.zh}」->「${fix.zh}」`);
  row.zh = fix.zh;
  row.note = [row.note, fix.note].filter(Boolean).join('；');
}

// 英文名与 ECO 归属仍以我们的局面表为准，这里只对照、不改。
for (const row of rows) {
  const hit = row.fen ? OPENING_POSITIONS.get(posKey(row.fen)) : null;
  row.en = hit ? hit.name : '';
  row.tableEco = hit ? hit.eco : '';
}

// 英文族名 -> 中文族名（#446）。只收「双向唯一」的对应：
// 一个英文族名在表里只对一个中文族名，且那个中文族名也只对它。
// 手工词典已有的键留给 src/game/opening.js 定优先级，这里只报告冲突。
const englishToChinese = new Map();
const chineseToEnglish = new Map();
for (const row of rows) {
  const english = (row.en || '').split(':')[0].trim();
  if (!english || !row.family || /\d/.test(english)) continue;
  if (!englishToChinese.has(english)) englishToChinese.set(english, new Set());
  if (!chineseToEnglish.has(row.family)) chineseToEnglish.set(row.family, new Set());
  englishToChinese.get(english).add(row.family);
  chineseToEnglish.get(row.family).add(english);
}
const familyZh = {};
const familyConflicts = [];
for (const [english, chineses] of englishToChinese) {
  if (english in CHINESE_NAMES) {
    const sheet = [...chineses].join(' / ');
    if (!chineses.has(CHINESE_NAMES[english])) {
      familyConflicts.push({ english, manual: CHINESE_NAMES[english], sheet });
    }
    continue;
  }
  if (chineses.size > 1) {
    familyConflicts.push({ english, manual: '(词典未收录)', sheet: [...chineses].join(' / ') + '（一名多译，待选）' });
    continue;
  }
  const [zh] = [...chineses];
  if (chineseToEnglish.get(zh).size > 1) {
    familyConflicts.push({ english, manual: '(词典未收录)', sheet: `「${zh}」还对应 ${[...chineseToEnglish.get(zh)].join(' / ')}（一族多名，不收）` });
    continue;
  }
  familyZh[english] = zh;
}

// 手工词典里从来没有命中过的键：lichess 的族名拼写不同（Réti / Petrov's），
// 或者那是变例名而不是族名（Budapest / Evans）——后者在棋盘面板上直接显示英文官方名。
const englishFamilies = new Set();
for (const entry of Object.values(OPENINGS)) englishFamilies.add(entry[1].split(':')[0].trim());
const deadManualKeys = Object.keys(CHINESE_NAMES).filter((key) => !englishFamilies.has(key));
const stillEnglish = [...englishFamilies]
  .filter((family) => !(family in CHINESE_NAMES) && !(family in familyZh))
  .sort();
const untranslatedFamilies = new Set(stillEnglish);
const untranslatedPositions = Object.values(OPENINGS)
  .filter((entry) => untranslatedFamilies.has(entry[1].split(':')[0].trim())).length;

// ---- 报告 ----
const resolved = rows.filter((r) => r.sans.length);
const unresolved = rows.filter((r) => !r.sans.length);
const mismatch = resolved.filter((r) => r.tableEco && r.tableEco !== r.eco);
const missing = resolved.filter((r) => !r.tableEco);
const lengths = resolved.map((r) => r.sans.length).sort((a, b) => a - b);
const seenPath = new Map();
const duplicates = [];
for (const row of resolved) {
  const key = row.sans.join(' ');
  if (seenPath.has(key)) duplicates.push(`${seenPath.get(key)}=${row.eco}`);
  else seenPath.set(key, row.eco);
}
const orphanParents = resolved.filter((r) => r.parent && !byEco.get(r.parent)?.sans.length);
const badParents = resolved.filter((r) => r.parent && byEco.get(r.parent)
  && !byEco.get(r.parent).sans.every((san, index) => r.sans[index] === san));
const asciiNames = rows.filter((r) => /[A-Za-z0-9]/.test(r.zh));

const out = [];
out.push('// 由 tools/openings/build-opening-lines.mjs 生成，请勿手改。');
out.push('// 数据源: tools/openings/eco-names.txt（老师整理「国际象棋开局名称一览表.docx」，2026-12-01）');
out.push('// 局面 -> ECO -> 英文名仍以 src/data/openings.js（lichess-org/chess-openings, CC0-1.0）为准。');
out.push('// 老师表里只给变着手的五行（A63/A64/A69/A78/A79）按同源表补线，落点逐行核对过，见各行 note。');
out.push('');
out.push('export const OPENING_LINES_METADATA = {');
out.push("  source: 'teacher-eco-sheet',");
out.push("  version: '2026.12.02',");
out.push('  lines: ' + resolved.length + ',');
out.push('};');
out.push('');
out.push('export const OPENING_LINES = {');
for (const row of rows) {
  const entry = { zh: row.zh, family: row.family, sans: row.sans };
  if (row.fen) entry.position = posKey(row.fen);
  if (row.parent) entry.parent = row.parent;
  if (row.en) entry.en = row.en;
  if (row.alternatives) entry.alternatives = row.alternatives;
  if (row.problem) entry.problem = row.problem;
  if (row.note) entry.note = row.note;
  out.push(`  '${row.eco}': ${JSON.stringify(entry)},`);
}
out.push('};');
out.push('');
out.push('// 英文开局族名 -> 中文族名；只收双向唯一对应的，手工 CHINESE_NAMES 优先于本表。');
out.push('// 两张表都没覆盖的族名，棋盘面板直接显示英文官方名（12-02 定名）；本文件的中文名给开局库界面按 ECO 浏览用。');
out.push('export const OPENING_FAMILY_ZH = {');
for (const [english, zh] of Object.entries(familyZh).sort(([a], [b]) => a.localeCompare(b))) {
  out.push(`  ${JSON.stringify(english)}: ${JSON.stringify(zh)},`);
}
out.push('};');
out.push('');
writeFileSync(OUTPUT, `${out.join('\n')}\n`, 'utf8');

const report = [];
report.push(`行数 ${rows.length} / 有线路 ${resolved.length} / 无线路 ${unresolved.length}`);
report.push(`走法长度 最短 ${lengths[0]} / 中位 ${lengths[Math.floor(lengths.length / 2)]} / 最长 ${lengths[lengths.length - 1]}`);
report.push(`落点在我们的局面表里 ${resolved.length - missing.length} / 不在 ${missing.length}`);
report.push(`归属 ECO 与我们不一致 ${mismatch.length}: ${mismatch.map((r) => `${r.eco}->表${r.tableEco}`).join(' ')}`);
report.push(`不在局面表里: ${missing.map((r) => r.eco).join(' ')}`);
report.push(`线路重复: ${duplicates.length ? duplicates.join(' / ') : '无'}`);
report.push(`变着手补全: ${resolved.filter((r) => r.derivedFrom).map((r) => `${r.eco}<-${r.derivedFrom}`).join(' ') || '无'}`);
report.push(`来源表补线: ${filled.join(' ') || '无'}${fillSkipped.size ? ` / 未补 ${[...fillSkipped].join('；')}` : ''}`);
report.push(`名字重写: ${renamed.join(' / ') || '无'}`);
report.push(`父节点异常: ${orphanParents.length + badParents.length}`);
report.push('');
report.push(`中文族名自动收录 ${Object.keys(familyZh).length} 条（双向唯一对应）`);
report.push(`手工词典里从未命中的键 ${deadManualKeys.length}: ${deadManualKeys.join(' / ') || '无'}`);
report.push(`自动表 + 手工词典后仍只有英文的族名 ${stillEnglish.length} 个，覆盖 ${untranslatedPositions} 个局面（12-02 定名：面板直接显示英文名，不再拿 ECO 码取大族名）`);
report.push(`表里 ${rows.length} 个 ECO 码都有中文族名，可直接给开局库界面用`);
report.push(`仍只有英文的族名清单: ${stillEnglish.join(' / ') || '无'}`);
report.push(`切名后仍含 ASCII 的行 ${asciiNames.length}:`);
for (const r of asciiNames) report.push(`  ${r.eco} 「${r.zh}」 moves=「${r.moves.slice(0, 20)}」`);
report.push(`与手工词典冲突 / 待定 ${familyConflicts.length}:`);
for (const c of familyConflicts) report.push(`  ${c.english}: 词典「${c.manual}」 vs 表「${c.sheet}」`);
report.push('');
report.push(`无线路的行 ${unresolved.length}:`);
for (const row of unresolved) {
  report.push(`  ${row.eco} ${row.zh} —— ${row.problem}${row.anchorNote ? `（${row.anchorNote}）` : ''}`);
}
console.log(report.join('\n'));
