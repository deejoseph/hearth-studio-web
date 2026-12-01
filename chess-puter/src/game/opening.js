import { Chess, START_FEN } from '../engine/chess.js';
import OPENINGS from '../data/openings.js';
import { OPENING_FAMILY_ZH } from '../data/openingLines.js';

// 手工族名词典：键必须等于 openings.js 里的开局族名（冒号前那段），否则永远不会命中。
// 老师的 ECO 表能唯一对应的族名走 OPENING_FAMILY_ZH，这里只留需要我们手动定名的。
export const CHINESE_NAMES = {
  "King's Pawn Game": '王兵开局',
  "Queen's Pawn Game": '后兵开局',
  'Italian Game': '意大利开局',
  'Ruy Lopez': '西班牙开局',
  'Sicilian Defense': '西西里防御',
  'French Defense': '法兰西防御',
  'Caro-Kann Defense': '卡罗-康防御',
  'Scandinavian Defense': '斯堪的纳维亚防御',
  'Four Knights Game': '四马开局',
  'Scotch Game': '苏格兰开局',
  'Vienna Game': '维也纳开局',
  "King's Gambit": '王翼弃兵',
  "Queen's Gambit": '后翼弃兵',
  "Queen's Gambit Accepted": '后翼弃兵接受',
  "Queen's Gambit Declined": '后翼弃兵拒绝',
  'English Opening': '英国式开局',
  'Réti Opening': '雷蒂开局',
  "King's Indian Attack": '王翼印度攻击',
  "King's Indian Defense": '王翼印度防御',
  "Queen's Indian Defense": '后翼印度防御',
  'Nimzo-Indian Defense': '尼姆佐印度防御',
  'Grünfeld Defense': '格林菲尔德防御',
  'Slav Defense': '斯拉夫防御',
  'Dutch Defense': '荷兰防御',
  'Benoni Defense': '贝诺尼防御',
  'Pirc Defense': '皮尔茨防御',
  'Modern Defense': '现代防御',
  'London System': '伦敦体系',
  'Colle System': '科勒体系',
  'Torre Attack': '托雷攻击',
  'Bird Opening': '伯德开局',
  'Barnes Opening': '巴恩斯开局',
  'Grob Opening': '格罗布开局',
  'Polish Opening': '波兰开局',
  'Danish Gambit': '丹麦弃兵',
  'Danish Gambit Accepted': '丹麦弃兵接受',
  'Danish Gambit Declined': '丹麦弃兵拒绝',

  // 12-01 定名：老师的表里这些是靠变例段区分的独立开局，不再共用「拒绝后翼弃兵局 /
  // 接受王翼弃兵局」这类大族名（同一个中文名管几个英文族名 = 拆成不同开局）。
  'Semi-Slav Defense': '半斯拉夫防御',
  'Semi-Slav Defense Accepted': '半斯拉夫防御接受',
  'Tarrasch Defense': '塔拉什防御',
  'Richter-Veresov Attack': '里赫特尔-威列索夫攻击',
  'Benko Gambit': '平科弃兵',
  'Benko Gambit Accepted': '平科弃兵接受',
  'Benko Gambit Declined': '平科弃兵拒绝',
  'Center Game': '中心开局',
  'Center Game Accepted': '中心开局接受',
  "King's Gambit Accepted": '王翼弃兵接受',
  "King's Gambit Declined": '王翼弃兵拒绝',
  "Petrov's Defense": '彼得罗夫防御',
  'Philidor Defense': '菲利多尔防御',
  "King's Knight Opening": '王翼马开局',

  // 表里这些位置只给了大族名（后兵开局 / 不常见的王前兵开局 / 非正规开局），
  // 用通行译名顶上；写法要改只改这里。
  'Latvian Gambit': '拉脱维亚弃兵',
  'Latvian Gambit Accepted': '拉脱维亚弃兵接受',
  'Elephant Gambit': '大象弃兵',
  'Nimzowitsch Defense': '尼姆佐维奇防御',
  'Pterodactyl Defense': '翼龙防御',
  'Owen Defense': '欧文防御',
  'St. George Defense': '圣乔治防御',
  'English Defense': '英国防御',
  'Zukertort Opening': '楚克尔托特开局',
  'Indian Defense': '印度防御',
};

// 族名 -> 中文：手工词典优先，其次 ECO 表里双向唯一对应的自动表。
const CHINESE_PREFIXES = Object.entries({ ...OPENING_FAMILY_ZH, ...CHINESE_NAMES })
  .sort(([a], [b]) => b.length - a.length);

let cachedKey = null;
let cachedResult = null;

function normalizedFen(fen) {
  return String(fen ?? '').trim().split(/\s+/).join(' ');
}

function positionKey(fen) {
  // En-passant squares are not needed to distinguish named opening positions.
  return fen.split(/\s+/).slice(0, 3).join(' ');
}

function moveKey(move) {
  if (typeof move === 'string') return move;
  if (!move?.from || !move?.to) return null;
  return `${move.from}${move.to}${move.promotion || ''}`;
}

// 族名 -> 显示名。12-02 定名口径：只有词典（手工 CHINESE_NAMES + 自动 OPENING_FAMILY_ZH）
// 里有的才换成中文，词典没有的直接用官方英文名，不再拿 ECO 码回落到表里的大族名——
// 表里 A45 只写「后兵开局」，兜底会把 Trompowsky Attack 压成「后兵开局 · …」，
// D01「Rapport-Jobava System」这种整行只有大族名+变例名的还会把英文名弄丢。
// 老师的 500 个中文名留给开局库界面（#448）按 ECO 码浏览用。变例名一律留英文，便于对照 lichess。
export function openingDisplayName(name) {
  for (const [english, chinese] of CHINESE_PREFIXES) {
    if (name === english || name.startsWith(`${english}:`) || name.startsWith(`${english},`)) {
      const rest = name.slice(english.length).replace(/^[:,]\s*/, '');
      return rest ? `${chinese} · ${rest}` : chinese;
    }
  }
  return name;
}

export function identifyOpening(originFen = START_FEN, history = []) {
  if (normalizedFen(originFen) !== normalizedFen(START_FEN)) return null;
  if (!Array.isArray(history)) return null;
  const keys = history.map(moveKey);
  if (keys.some((key) => key === null)) return null;
  const cacheKey = keys.join(' ');
  if (cacheKey === cachedKey) return cachedResult;

  let replay;
  try {
    replay = new Chess(START_FEN);
  } catch {
    return null;
  }
  let match = history.length === 0
    ? { eco: '', name: '标准开局', officialName: '标准开局' }
    : null;
  for (const move of history) {
    const made = typeof move === 'string'
      ? replay.move(move)
      : replay.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' });
    if (!made) {
      cachedKey = cacheKey;
      cachedResult = null;
      return null;
    }
    const entry = OPENINGS[positionKey(replay.fen())];
    if (entry) {
      match = {
        eco: entry[0],
        name: openingDisplayName(entry[1]),
        officialName: entry[1],
      };
    }
  }
  cachedKey = cacheKey;
  cachedResult = match;
  return match;
}
