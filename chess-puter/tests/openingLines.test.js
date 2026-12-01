import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess, START_FEN } from '../src/engine/chess.js';
import OPENINGS from '../src/data/openings.js';
import {
  OPENING_LINES,
  OPENING_LINES_METADATA,
  OPENING_FAMILY_ZH,
} from '../src/data/openingLines.js';
import { CHINESE_NAMES, openingDisplayName } from '../src/game/opening.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const positionKey = (fen) => String(fen).trim().split(/\s+/).slice(0, 3).join(' ');
const entries = Object.entries(OPENING_LINES);
const withLine = entries.filter(([, row]) => row.sans.length);
const withoutLine = entries.filter(([, row]) => !row.sans.length);

// 表里本来就不是一条线路的行：候选首着 / 一类总称（来源表把它们也当分支族，不是单一局面）。
const NO_PATH = ['A00', 'B00'];

const replay = (sans) => {
  const game = new Chess(START_FEN);
  for (const san of sans) {
    const made = game.move(san);
    if (!made) return null;
  }
  return game;
};

describe('老师 ECO 表转出的开局线路数据', () => {
  it('用的是固定版本的表', () => {
    expect(OPENING_LINES_METADATA).toEqual({
      source: 'teacher-eco-sheet',
      version: '2026.12.02',
      lines: 498,
    });
    expect(entries.length).toBe(500);
    for (const [eco] of entries) expect(eco).toMatch(/^[A-E]\d\d$/);
  });

  it('每行都有中文名，且要么有线路要么写明缺线路的原因', () => {
    for (const [eco, row] of entries) {
      expect(row.zh.length, eco).toBeGreaterThan(0);
      expect(row.family.length, eco).toBeGreaterThan(0);
      if (row.sans.length) {
        expect(row.problem, eco).toBeUndefined();
        expect(row.position, eco).toBeTruthy();
      } else {
        expect(row.problem, eco).toBeTruthy();
        expect(row.position, eco).toBeUndefined();
      }
    }
  });

  it('线路全部能从初始局面合法重放，落点与记录的局面对得上', () => {
    for (const [eco, row] of withLine) {
      for (const san of row.sans) expect(san, eco).toMatch(/^(?:O-O|O-O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8])(?:=[QRBN])?[+#]?$/);
      const game = replay(row.sans);
      expect(game, `${eco} ${row.sans.join(' ')}`).not.toBeNull();
      expect(positionKey(game.fen()), eco).toBe(row.position);
    }
  });

  it('父节点的线路是自己的真前缀', () => {
    for (const [eco, row] of withLine) {
      if (!row.parent) continue;
      const parent = OPENING_LINES[row.parent];
      expect(parent, `${eco} 的父节点 ${row.parent} 不存在`).toBeTruthy();
      expect(parent.sans.length, eco).toBeLessThan(row.sans.length);
      expect(row.sans.slice(0, parent.sans.length), eco).toEqual(parent.sans);
    }
  });

  it('缺线路的行只可能是表里本来没有完整线路的那两个总称', () => {
    expect(withoutLine.map(([eco]) => eco).sort()).toEqual(NO_PATH);
    for (const eco of NO_PATH) expect(OPENING_LINES[eco].problem, eco).toBeTruthy();
    // 不猜：A00 的四个候选首着原样留着，不合成线路
    expect(OPENING_LINES.A00.alternatives).toEqual(['a3', 'b3', 'd3', 'g4']);
    expect(OPENING_LINES.A00.sans).toEqual([]);
    // 缺线路的原因里写明来源表怎么说（这两格在来源表里同样是分支族，不是一个局面）
    expect(OPENING_LINES.A00.problem).toContain('14 个不常见首着');
    expect(OPENING_LINES.B00.problem).toContain('1.e4 之后黑方不常见应着');
  });

  it('老师只给变着手的五行按同源表补线，落点必须是来源表里同一变例', () => {
    // 12-02：来源 lichess-org/chess-openings a.tsv–e.tsv（CC0-1.0），与 src/data/openings.js 同源。
    // 补法是「老师自己那一行的线路 + 续着」，且落点要和来源表那一格逐字相同才算数。
    const filled = entries.filter(([, row]) => /按来源表补线/.test(row.note || ''));
    expect(filled.map(([eco]) => eco).sort()).toEqual(['A63', 'A64', 'A69', 'A78', 'A79']);
    const lichessName = {
      A63: 'Benoni Defense: Fianchetto Variation, Hastings Defense',
      A64: 'Benoni Defense: Fianchetto Variation, Hastings Defense, Main Line',
      A69: 'Benoni Defense: Four Pawns Attack, Main Line',
      A78: 'Benoni Defense: Classical Variation, Czerniak Defense',
      A79: 'Benoni Defense: Classical Variation, Czerniak Defense',
    };
    for (const [eco, row] of filled) {
      expect(row.problem, eco).toBeUndefined();
      const anchor = OPENING_LINES[row.parent];
      expect(anchor, `${eco} 的父行 ${row.parent} 不存在`).toBeTruthy();
      expect(row.sans.slice(0, anchor.sans.length), eco).toEqual(anchor.sans);
      expect(row.sans.length, eco).toBeGreaterThan(anchor.sans.length);
      const hit = Object.entries(OPENINGS).find(([pos]) => positionKey(pos) === row.position);
      expect(hit, `${eco} 的落点不在我们的局面表里`).toBeTruthy();
      expect(hit[1][0], `${eco} 补完后的 ECO`).toBe(eco);
      expect(hit[1][1], eco).toBe(lichessName[eco]);
      expect(row.en, eco).toBe(lichessName[eco]);
    }
  });

  it('变例补全只在同变例唯一前驱时发生，并注明来源', () => {
    const derived = withLine.filter(([, row]) => /线路由/.test(row.note || ''));
    expect(derived.map(([eco]) => eco).sort()).toEqual(['A73', 'A74', 'A75', 'A76', 'A77']);
    for (const [eco, row] of derived) {
      expect(OPENING_LINES[row.parent], eco).toBeTruthy();
      expect(row.sans.length, eco).toBeGreaterThan(OPENING_LINES[row.parent].sans.length);
    }
  });

  it('与我们局面表码界不同的行原样保留老师的 ECO 码', () => {
    // 12-01 核对：这 12 行都是同一个开局族内部的码界取法不同（老师按变例族的落点给码，
    // lichess 按具体局面给码），不是走法错了。开局库按老师的码浏览，面板识别照旧，
    // 两边不同码但同一个开局。改动这张清单说明表或我们的局面表变了，要重新核对。
    const ours = new Map(Object.entries(OPENINGS).map(([pos, entry]) => [positionKey(pos), entry[0]]));
    const shifted = [];
    for (const [eco, row] of withLine) {
      const ourEco = ours.get(row.position);
      if (ourEco && ourEco !== eco) shifted.push(`${eco}:${ourEco}`);
    }
    expect(shifted.sort()).toEqual([
      'A32:A33', 'A33:A34', 'A34:A35', 'A35:A36', 'A75:A74', 'B07:B00',
      'B33:B32', 'C19:C18', 'C81:C80', 'C83:C80', 'D56:D55', 'D71:D70',
    ]);
    // 不同码的行仍落在同一个英文族里，所以中文名不受影响
    for (const pair of shifted) {
      const [sheetEco, ourEco] = pair.split(':');
      const row = OPENING_LINES[sheetEco];
      const rowFamily = row.en.split(':')[0].trim();
      const ourName = Object.entries(OPENINGS).find(
        ([pos, entry]) => positionKey(pos) === row.position && entry[0] === ourEco,
      )?.[1][1];
      expect(ourName?.split(':')[0].trim(), pair).toBe(rowFamily);
    }
  });

  it('名字被走法记号吃掉的行照走法重写，原话留在 note', () => {
    // 12-02 他点头：A78 表里写「...Re8 and ...Na6的变化」，开头的两个点是黑方走法记号串进了名字。
    const row = OPENING_LINES.A78;
    expect(row.zh).toBe('别诺尼防御，古典体系，10...Na6变化');
    expect(row.family, '族名段不动').toBe('别诺尼防御');
    expect(row.sans.slice(-1), '重写后的名字要对得上线路最后一手').toEqual(['Na6']);
    expect(row.note).toContain('...Re8 and ...Na6');
  });

  it('生成物与表文件一致（改表要重跑生成器）', () => {
    const source = readFileSync(path.join(here, '..', 'tools', 'openings', 'eco-names.txt'), 'utf8');
    const rows = source.split(/\r?\n/).filter((line) => /^[A-E]\d\d\s/.test(line));
    expect(rows.length).toBe(500);
    const zhByEco = new Map(rows.map((line) => [line.slice(0, 3), line.slice(4)]));
    for (const [eco, row] of entries) {
      const body = zhByEco.get(eco);
      expect(body, `${eco} 不在表里`).toBeTruthy();
      for (const segment of row.zh.split('，').slice(0, 2)) {
        expect(body, `${eco} 的中文名「${segment}」不在原文里`).toContain(segment);
      }
    }
  });
});

describe('开局中文族名（#446）', () => {
  const families = new Set(Object.values(OPENINGS).map((entry) => entry[1].split(':')[0].trim()));

  it('手工词典的键都是真实族名（拼错的键永远不会命中）', () => {
    for (const key of Object.keys(CHINESE_NAMES)) {
      expect(families.has(key), `CHINESE_NAMES 里的「${key}」不是 openings.js 的族名`).toBe(true);
    }
  });

  it('自动表的键同样真实，与手工词典重叠时以手工词典为准', () => {
    for (const [key, zh] of Object.entries(OPENING_FAMILY_ZH)) {
      expect(families.has(key), key).toBe(true);
      expect(/[A-Za-z]/.test(zh), key).toBe(false);
      // 12-01 定名后，雷蒂/彼得罗夫/王翼弃兵接受这些键手工词典也收了（表里的写法不要）
      if (key in CHINESE_NAMES) {
        expect(openingDisplayName(key), key).toBe(CHINESE_NAMES[key]);
      }
    }
  });

  it('没定名的族名原样显示英文名，不拿 ECO 码去表里取大族名', () => {
    // 12-02 他定：「只有英文名的就用英文名」。表里 A45 只有「后兵开局」，
    // 以前的 ECO 兜底会把 Trompowsky Attack 压成「后兵开局 · …」，
    // D01「Rapport-Jobava System」那类整行只有大族名+变例名的还会把英文名整个弄丢。
    const dictKeys = new Set([...Object.keys(CHINESE_NAMES), ...Object.keys(OPENING_FAMILY_ZH)]);
    const covered = (name) => [...dictKeys].some((key) => name === key
      || name.startsWith(`${key}:`) || name.startsWith(`${key},`));
    let englishOnly = 0;
    for (const entry of Object.values(OPENINGS)) {
      const shown = openingDisplayName(entry[1]);
      if (covered(entry[1])) {
        expect(shown.charCodeAt(0), entry[1]).toBeGreaterThan(0x7f);
      } else {
        expect(shown, entry[1]).toBe(entry[1]);
        englishOnly += 1;
      }
    }
    expect(englishOnly, '词典没覆盖的局面数（2026-12-02 是 298 个）').toBeGreaterThan(250);
    expect(openingDisplayName('Trompowsky Attack')).toBe('Trompowsky Attack');
    expect(openingDisplayName('Rapport-Jobava System, with e6'))
      .toBe('Rapport-Jobava System, with e6');
    expect(openingDisplayName('Blackmar-Diemer Gambit: von Popiel Gambit'))
      .toBe('Blackmar-Diemer Gambit: von Popiel Gambit');
    // 词典覆盖到的照旧是「中文族名 · 英文变例名」
    expect(openingDisplayName("King's Gambit Accepted: Blachly Gambit"))
      .toBe('王翼弃兵接受 · Blachly Gambit');
  });

  it('词典命中的字符串不因 ECO 表而改变', () => {
    expect(openingDisplayName('Italian Game')).toBe('意大利开局');
    expect(openingDisplayName('Sicilian Defense: Najdorf Variation'))
      .toBe('西西里防御 · Najdorf Variation');
    expect(openingDisplayName("Queen's Gambit Declined: Exchange Variation"))
      .toBe('后翼弃兵拒绝 · Exchange Variation');
  });

  it('不同的开局各有各的中文名，不共用表里的大族名', () => {
    // 12-01：「拒绝后翼弃兵局」在表里同时管 QGD / 斯拉夫 / 塔拉什 / 半斯拉夫，
    // 老师说那是不同的开局，要拆开。
    expect(openingDisplayName('Tarrasch Defense: Classical Variation'))
      .toBe('塔拉什防御 · Classical Variation');
    expect(openingDisplayName('Semi-Slav Defense')).toBe('半斯拉夫防御');
    expect(openingDisplayName('Benko Gambit Accepted')).toBe('平科弃兵接受');
    expect(openingDisplayName("Petrov's Defense")).toBe('彼得罗夫防御');
    expect(openingDisplayName("King's Gambit Accepted")).toBe('王翼弃兵接受');
    // 拆干净了：弃兵局那几个大族名不会单独当名字用，变例一律带在官方名后面。
    for (const entry of Object.values(OPENINGS)) {
      const family = entry[1].split(':')[0].trim();
      if (!/^(?:Queen's|King's) Gambit/.test(family)) continue;
      const head = openingDisplayName(entry[1]).split(' · ')[0];
      expect(head, entry[1]).not.toMatch(/^(?:拒绝|接受)(?:后翼|王翼)弃兵局$/);
    }
  });
});
