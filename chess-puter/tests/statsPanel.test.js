/**
 * 【AI军师】面板（见 src/ui/statsPanel.js、v1/chess_stats.php）。
 *
 * 这层只干一件事：后端把「数据够不够」算成 ready/reason 交上来，界面照着摆数字，
 * 或者按 reason 说一句为什么不够。所以测试盯三样 —— 数字没串位、每个 reason 都有
 * 一句人话（而且前后端那份码表是同一份）、没登录时不装作有数据。
 *
 * 面板跑不到真 DOM 里，fake 节点只给 statsPanel.js 用到的那几个成员；id 名单现读
 * index.html，改了一边忘了另一边就直接红。
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage, translateText } from '../src/i18n.js';
import {
  STATS_RANGES,
  STATS_SOURCE_MODES,
  mountStatsPanel,
  statsDayLabel,
  statsEmptyText,
  statsPercent,
  statsSigned,
  statsSources,
  statsViewModel,
} from '../src/ui/statsPanel.js';

const UI_SOURCE = readFileSync(new URL('../src/ui/statsPanel.js', import.meta.url), 'utf8');
const MARKUP = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const API = [
  resolve(process.cwd(), '../ichessgeek-api/v1'),
  resolve(process.cwd(), '../../ichessgeek-api/v1'),
  resolve(process.cwd(), '../../../ichessgeek-api/v1'),
].find((path) => existsSync(path));
const CORE = readFileSync(resolve(API, 'chess_stats_core.php'), 'utf8');

/** 一档来源的切片：形状照 chess_stats_payload 的 sources[origin]，字段不多不少。 */
const slice = (over = {}) => ({
  totals: { ready: true, reason: null, games: 24, finished: 21, moves: 612, truncated: false },
  record: {
    ready: true, reason: null, games: 24, decided: 21,
    wins: 11, draws: 4, losses: 6, unfinished: 3, unknown: 0, scoreRate: 0.619,
    byColor: {
      w: { games: 12, wins: 7, draws: 2, losses: 3, undecided: 0, scoreRate: 0.667 },
      b: { games: 9, wins: 4, draws: 2, losses: 3, undecided: 0, scoreRate: 0.556 },
    },
    byMode: { computer: 15, local: 4, online: 5 },
    // 时限切片：前三种逐个列，尾巴折成 others（见 chess_stats_by_control）。
    byControl: {
      lines: [
        { control: null, games: 9 },
        { control: { initial: 300000, increment: 3000 }, games: 6 },
        { control: { initial: 600000, increment: 0 }, games: 5 },
      ],
      others: 2,
      otherGames: 4,
      games: 24,
    },
    // 连胜只认有结果、认得出执色的对局（见 chess_stats_streak）。
    streak: { best: 5, current: 2 },
    // 对手等级分只从上传的棋谱来，按胜负拆开平均（见 chess_stats_opponents）。
    opponents: {
      ready: true, reason: null, minGames: 3, games: 6,
      byResult: {
        win: { games: 3, avg: 1480 },
        draw: { games: 1, avg: 1500 },
        loss: { games: 2, avg: 1620 },
      },
    },
  },
  activity: {
    ready: true, reason: null, granularity: 'day', games: 24, activeBuckets: 9,
    buckets: [{ key: '2026-12-01', games: 3 }, { key: '2026-12-02', games: 2 }],
  },
  quality: {
    ready: true, reason: null, games: 24, analyzed: 9,
    accuracyAvg: 78, accuracyHigh: 94, blunders: 12, mistakes: 20, inaccuracies: 31,
    plyAvg: 25.5, errorsPer10: 1.3,
    trend: {
      ready: true, reason: null, granularity: 'day',
      points: [
        { key: '2026-11-28', games: 2, accuracy: 71, errorsPer10: 1.8 },
        { key: '2026-12-01', games: 3, accuracy: 80, errorsPer10: 0.9 },
      ],
    },
  },
  openings: {
    ready: true, reason: null, tagged: 20, games: 24, minGames: 5,
    lines: [
      { eco: 'B01', name: '苏格兰开局', games: 7, wins: 4, draws: 1, losses: 2, decided: 7, scoreRate: 0.643, avgAccuracy: 81, avgPly: 28.4 },
      { eco: 'C50', name: 'Italian Game', games: 5, wins: 1, draws: 2, losses: 2, decided: 5, scoreRate: 0.4, avgAccuracy: 74, avgPly: 22.1 },
    ],
  },
  ratings: {
    ready: true, reason: null, points: 6, peak: 1305,
    series: [
      {
        source: 'puzzle',
        points: [
          { at: Date.UTC(2026, 10, 3), rating: 1180, source: 'puzzle' },
          { at: Date.UTC(2026, 10, 20), rating: 1240, source: 'puzzle' },
        ],
        current: 1240, peak: 1305, low: 1180, change: 35, games: 5,
      },
      {
        source: 'self',
        points: [{ at: Date.UTC(2026, 11, 1), rating: 1500, source: 'self' }],
        current: 1500, peak: 1500, low: 1500, change: null, games: 1,
      },
    ],
  },
  ...over,
});

/** 上传那一栏还空着时的切片：每块只有 ready/reason，一个数字都不带。 */
const importedEmpty = () => ({
  totals: { ready: false, reason: 'no_imported_games' },
  record: { ready: false, reason: 'no_imported_games' },
  activity: { ready: false, reason: 'no_imported_games' },
  quality: { ready: false, reason: 'no_imported_games' },
  openings: { ready: false, reason: 'no_imported_games' },
  ratings: { ready: false, reason: 'no_imported_rating_points' },
});

/** 整份响应：三档来源各发一份（见 chess_stats_payload）。 */
const reply = (over = {}) => ({
  ok: true,
  signedIn: true,
  range: 30,
  thresholds: { trend: 5, opening: 5 },
  sources: { played: slice(), imported: importedEmpty(), all: slice() },
  ...over,
});

const blockOf = (blocks, id) => blocks.find((item) => item.id === id);
const kpi = (spec, label) => spec.kpis?.find((item) => item.label === label)?.value;
const rowOf = (spec, label) => spec.rows?.find((cells) => cells[0].text === label);

describe('AI军师面板读出来的数字', () => {
  it('每个版块照后端给的数摆，不自己算', () => {
    const blocks = statsViewModel(slice());
    expect(blocks.map((item) => item.id))
      .toEqual(['totals', 'record', 'activity', 'quality', 'openings', 'ratings']);
    const totals = blockOf(blocks, 'totals');
    expect([kpi(totals, '对局'), kpi(totals, '已收官'), kpi(totals, '总手数')]).toEqual(['24', '21', '612']);
    expect(totals.note).toBe(null);

    const record = blockOf(blocks, 'record');
    expect([kpi(record, '胜'), kpi(record, '和'), kpi(record, '负'), kpi(record, '得分率'), kpi(record, '最佳连胜')])
      .toEqual(['11', '4', '6', '61.9%', '5']);
    expect(record.rows.map((cells) => cells.map((cell) => cell.text))).toEqual([
      ['白方', '7 / 2 / 3', '66.7%'],
      ['黑方', '4 / 2 / 3', '55.6%'],
      ['胜局 · 对手等级分', '1480', '3 盘'],
      ['和局 · 对手等级分', '1500', '1 盘'],
      ['负局 · 对手等级分', '1620', '2 盘'],
      ['未收官', '3'],
    ]);
    expect(rowOf(record, '没记颜色')).toBeUndefined();
    expect(record.note).toBe(null);
    // 胜和负只出图，不再多摆一行字：图例里本来就带这三个词和它们的数。
    expect(record.charts).toHaveLength(1);
    expect(record.charts[0].parts.map((part) => [part.id, part.label, part.value]))
      .toEqual([['win', '胜', 11], ['draw', '和', 4], ['loss', '负', 6]]);
  });

  it('按模式与时限各出一张堆叠图：模式跟页签同名，时限按棋盘菜单那样写', () => {
    const daily = blockOf(statsViewModel(slice()), 'activity');
    expect(rowOf(daily, '按模式')).toBeUndefined();
    expect(kpi(daily, '有棋的天数')).toBe('9');

    const trend = daily.charts.find((chart) => chart.id === 'activity-trend');
    expect(trend.kind).toBe('line');
    expect(trend.title).toBe('每天下了几盘');
    // 空桶后端照发，y 是 0 不是 null：那天真的没下，不能断开。
    expect(trend.yMin).toBe(0);
    expect(trend.yInteger).toBe(true);
    expect(trend.series[0].points).toEqual([
      { x: 0, y: 3, label: '12-01' },
      { x: 1, y: 2, label: '12-02' },
    ]);

    const modes = daily.charts.find((chart) => chart.id === 'activity-modes');
    expect(modes.kind).toBe('stacked');
    expect(modes.parts.map((part) => [part.label, part.value]))
      .toEqual([['电脑', 15], ['讲解', 4], ['在线', 5]]);

    const controls = daily.charts.find((chart) => chart.id === 'activity-controls');
    expect(controls.parts.map((part) => [part.id, part.label, part.value])).toEqual([
      ['slot-0', '不限时', 9],
      ['slot-1', '5+3', 6],
      ['slot-2', '10+0', 5],
      ['other', '其他 2 种', 4],
    ]);

    const monthly = blockOf(statsViewModel(slice({
      activity: {
        ready: true, reason: null, granularity: 'month', games: 40, activeBuckets: 2,
        buckets: [{ key: '2026-11', games: 12 }, { key: '2026-12', games: 28 }],
      },
    })), 'activity');
    expect(kpi(monthly, '有棋的月份')).toBe('2');
    expect(kpi(monthly, '有棋的天数')).toBeUndefined();
    const monthlyTrend = monthly.charts.find((chart) => chart.id === 'activity-trend');
    expect(monthlyTrend.title).toBe('每月下了几盘');
    expect(monthlyTrend.series[0].points.map((point) => point.label)).toEqual(['2026-11', '2026-12']);
  });

  it('没得可分的切片不出图：全 0 的模式、没时限列的旧回复都不留空壳', () => {
    const bare = blockOf(statsViewModel(slice({
      record: { ...slice().record, byMode: { computer: 0, local: 0, online: 0 }, byControl: undefined },
    })), 'activity');
    expect(bare.charts.map((chart) => chart.id)).toEqual(['activity-trend']);
  });

  it('质量把失误和错着分开说，开局表把门槛那句话交给接口那份数', () => {
    const quality = blockOf(statsViewModel(slice()), 'quality');
    expect([kpi(quality, '平均准确率'), kpi(quality, '最高准确率'), kpi(quality, '每 10 手失误'), kpi(quality, '错着数')])
      .toEqual(['78', '94', '1.3', '12']);
    expect(rowOf(quality, '已复盘')[1].text).toBe('9 / 24');
    expect(rowOf(quality, '每盘平均手数')).toBeUndefined();
    expect(rowOf(quality, '平均每盘手数')[1].text).toBe('25.5');
    expect(quality.note).toBe(null);

    // 走势拆两张：准确率和失误率量纲差太远，各画各的；横轴对齐到同一批桶。
    expect(quality.charts.map((chart) => chart.id)).toEqual(['quality-accuracy', 'quality-errors']);
    const accuracy = quality.charts[0];
    expect(accuracy.title).toBe('准确率走势');
    expect(accuracy.series[0].points).toEqual([
      { x: 0, y: 71, label: '11-28' },
      { x: 1, y: 80, label: '12-01' },
    ]);
    const errors = quality.charts[1];
    expect(errors.title).toBe('每 10 手失误走势');
    expect(errors.yMin).toBe(0);
    expect(errors.series[0].points).toEqual([
      { x: 0, y: 1.8, label: '11-28' },
      { x: 1, y: 0.9, label: '12-01' },
    ]);

    // 缺一样也不耽误另一样：准确率只有一个点就不摆那张图，失误点原样留着。
    const mixed = blockOf(statsViewModel(slice({
      quality: {
        ...slice().quality,
        trend: {
          ready: true, reason: null, granularity: 'day',
          points: [
            { key: '2026-11-28', games: 1, accuracy: null, errorsPer10: 2 },
            { key: '2026-11-30', games: 1, accuracy: 66, errorsPer10: null },
            { key: '2026-12-01', games: 1, accuracy: null, errorsPer10: 1 },
          ],
        },
      },
    })), 'quality');
    expect(mixed.charts.map((chart) => chart.id)).toEqual(['quality-errors']);
    expect(mixed.charts[0].series[0].points.map((point) => point.y)).toEqual([2, null, 1]);

    // 全部时间按月份分桶：横轴写全 'YYYY-MM'，不截成只剩月份。
    const monthlyQuality = blockOf(statsViewModel(slice({
      quality: {
        ...slice().quality,
        trend: {
          ready: true, reason: null, granularity: 'month',
          points: [
            { key: '2026-11', games: 4, accuracy: 70, errorsPer10: 2.5 },
            { key: '2026-12', games: 3, accuracy: 76, errorsPer10: 1.5 },
          ],
        },
      },
    })), 'quality');
    expect(monthlyQuality.charts[0].series[0].points.map((point) => point.label))
      .toEqual(['2026-11', '2026-12']);

    const openings = blockOf(statsViewModel(slice()), 'openings');
    expect(openings.rows.map((cells) => cells.map((cell) => cell.text))).toEqual([
      ['B01', '苏格兰开局', '7', '64.3%'],
      ['C50', 'Italian Game', '5', '40%'],
    ]);
    // 开局名不锁语言：存档里就是词典能反向覆盖的那个名字。
    expect(openings.rows[0].every((cell) => !cell.skip)).toBe(true);
    expect(openings.note).toBe('每条开局线要满 5 盘才列出来。');
    expect(CORE).toContain("const CHESS_STATS_OPENING_MIN = 5;");
  });

  it('等级分每源一行：现在 / 最高，末尾是变化；曲线把每个点照原样摆出来', () => {
    const ratings = blockOf(statsViewModel(slice()), 'ratings');
    expect(kpi(ratings, '最高')).toBe('1305');
    expect(ratings.rows.map((cells) => cells.map((cell) => cell.text))).toEqual([
      ['记录点', '6'],
      ['题库分', '1240 / 1305', '+35'],
      ['自己填的', '1500 / 1500', '—'],
    ]);
    const chart = ratings.charts.find((item) => item.id === 'ratings-trend');
    expect(chart.kind).toBe('line');
    expect(chart.title).toBe('等级分走势');
    // 等级分刻度只出整数，不出现 1240.5 这种。
    expect(chart.yInteger).toBe(true);
    expect(chart.series.map((line) => [line.id, line.label])).toEqual([
      ['puzzle', '题库分'],
      ['self', '自己填的'],
    ]);
    // 点上的 at 是毫秒（跟 chess_rating_history.recorded_at 同一口径），不换成秒。
    expect(chart.series[0].points).toEqual([
      { x: Date.UTC(2026, 10, 3), y: 1180, label: '2026-11-03' },
      { x: Date.UTC(2026, 10, 20), y: 1240, label: '2026-11-20' },
    ]);
    // 横轴按 UTC 写：同一时刻在哪个时区看都是同一天。
    expect(statsDayLabel(Date.UTC(2026, 11, 12, 23, 30))).toBe('2026-12-12');

    // 只有一个来源一个点也照样出图（点还在），但没有点的来源不补假点。
    const lone = blockOf(statsViewModel(slice({
      ratings: {
        ready: true, reason: null, points: 1, peak: 1500,
        series: [{
          source: 'self',
          points: [{ at: Date.UTC(2026, 11, 1), rating: 1500, source: 'self' }],
          current: 1500, peak: 1500, low: 1500, change: null, games: 1,
        }],
      },
    })), 'ratings');
    expect(lone.charts[0].series[0].points).toHaveLength(1);
  });

  it('对手等级分不够拆或没有记录：按 reason 直说，不摆 0 分', () => {
    const few = blockOf(statsViewModel(slice({
      record: {
        ...slice().record,
        opponents: { ready: false, reason: 'too_few_games', minGames: 3, games: 2, byResult: {} },
      },
    })), 'record');
    expect(few.rows.map((cells) => cells[0].text)).not.toContain('胜局 · 对手等级分');
    expect(few.note).toBe(statsEmptyText('too_few_games'));

    const none = blockOf(statsViewModel(slice({
      record: {
        ...slice().record,
        opponents: { ready: false, reason: 'no_opponent_ratings', minGames: 3, games: 0, byResult: {} },
      },
    })), 'record');
    expect(none.note).toBe(statsEmptyText('no_opponent_ratings'));
    expect(none.note).not.toMatch(/\d/);

    // 老响应没有 streak/opponents 这两项：不补一个假的 0 连胜，也不多一句空态。
    const old = blockOf(statsViewModel(slice({
      record: { ...slice().record, streak: undefined, opponents: undefined },
    })), 'record');
    expect(kpi(old, '最佳连胜')).toBeUndefined();
    expect(old.note).toBe(null);
  });

  it('一位小数不留整，缺数留破折号，变化为零说持平', () => {
    expect(statsPercent(0.5)).toBe('50%');
    expect(statsPercent(0.619)).toBe('61.9%');
    expect(statsPercent(null)).toBe('—');
    expect(statsPercent('0.5')).toBe('—');
    expect(statsSigned(0)).toBe('持平');
    expect(statsSigned(-12)).toBe('-12');
    expect(statsSigned(null)).toBe('—');
  });

  it('够不够是接口说的：不达标只留一句为什么，不留半个数字', () => {
    const blocks = statsViewModel(slice({
      totals: { ready: false, reason: 'no_games', games: 0, finished: 0, moves: 0, truncated: false },
      record: { ready: false, reason: 'no_finished_games' },
      activity: { ready: false, reason: 'no_games' },
      quality: { ready: false, reason: 'no_analyzed_games' },
      openings: { ready: false, reason: 'no_opening_tags' },
      ratings: { ready: false, reason: 'no_rating_points' },
    }));
    expect(blocks.map((item) => item.title))
      .toEqual(['概览', '战绩', '练习强度', '对局质量', '常用开局', '等级分']);
    expect(blocks.map((item) => statsEmptyText(item.reason))).toEqual([
      '这段时间还没有对局。换个长一点的范围，或者去下一盘。',
      '这段时间的棋都还没下完，先算不出胜负。',
      '这段时间还没有对局。换个长一点的范围，或者去下一盘。',
      '还没有复盘过的对局。开着【分析】下一盘再存档，这里就有准确率。',
      '这些对局没识别出开局。走满三四手常见开局就能认出来。',
      '还没有等级分记录。做几组题，题库分就会记进来。',
    ]);
    expect(blocks.every((item) => !item.kpis && !item.rows && !item.charts && !item.note)).toBe(true);
  });

  it('来源默认分开摆：平台上下一组、上传一组，合起来是用户自己选的那一档', () => {
    const groups = statsSources(reply());
    expect(groups.map((group) => group.origin)).toEqual(['played', 'imported']);
    expect(groups.map((group) => group.title)).toEqual(['平台上下的棋', '上传的棋谱']);
    expect(groups.map((group) => group.note)).toEqual([
      '这一栏是你在这个网站上下的棋。',
      '这一栏是你在别的平台下的棋。',
    ]);
    // 两组各摆各的数：平台那组有数字，上传那组只有一句为什么。
    expect(kpi(blockOf(groups[0].blocks, 'totals'), '对局')).toBe('24');
    expect(groups[1].blocks.every((spec) => !spec.kpis && !spec.rows && !spec.charts)).toBe(true);
    expect(groups[1].blocks.map((spec) => statsEmptyText(spec.reason))).toEqual([
      statsEmptyText('no_imported_games'),
      statsEmptyText('no_imported_games'),
      statsEmptyText('no_imported_games'),
      statsEmptyText('no_imported_games'),
      statsEmptyText('no_imported_games'),
      statsEmptyText('no_imported_rating_points'),
    ]);

    const all = statsSources(reply(), 'all');
    expect(all.map((group) => group.origin)).toEqual(['all']);
    expect(all[0].title).toBe('合起来看');
    expect(all[0].note).toBe('平台上下的棋和上传的棋谱合在一起算。');
    expect(kpi(blockOf(all[0].blocks, 'totals'), '对局')).toBe('24');

    // 顶层没有版块可摆：混算只能走 sources.all，界面不去别处找。
    expect(reply().totals).toBeUndefined();
  });

  it('上传那栏没跑过分析就直说没算过，不摆一个假的 0 错着', () => {
    const groups = statsSources(reply({
      sources: {
        ...reply().sources,
        imported: {
          ...importedEmpty(),
          totals: { ready: true, reason: null, games: 3, finished: 3, moves: 180, truncated: false },
          quality: { ready: false, reason: 'imported_not_analyzed' },
        },
      },
    }));
    const quality = blockOf(groups[1].blocks, 'quality');
    expect(quality.ready).toBe(false);
    expect(quality.kpis).toBeUndefined();
    expect(quality.charts).toBeUndefined();
    expect(statsEmptyText(quality.reason))
      .toBe('上传的棋谱还没跑过分析，这一栏先不算准确率 —— 没算过不等于下得差。');
    // 同一边界走的是别的码：平台那栏没复盘说的是另一句话。
    expect(statsEmptyText('imported_not_analyzed')).not.toBe(statsEmptyText('no_analyzed_games'));
  });

  it('截断与趋势不够只补一句话，不把上限写死在界面', () => {
    const truncated = blockOf(statsViewModel(slice({
      totals: { ready: true, reason: null, games: 2000, finished: 1800, moves: 44000, truncated: true },
    })), 'totals');
    expect(truncated.note).toBe('这段时间的对局太多，只统计了最近的一部分。');
    expect(truncated.note).not.toMatch(/\d/);

    const flat = blockOf(statsViewModel(slice({
      quality: { ...slice().quality, trend: { ready: false, reason: 'too_few_buckets', points: [] } },
    })), 'quality');
    expect(flat.note).toBe(statsEmptyText('too_few_buckets'));
  });

  it('后端每个 reason 码在界面里都单独有一句，两边码表是同一份', () => {
    const phpCodes = new Set();
    for (const line of CORE.split('\n')) {
      const at = line.lastIndexOf('reason');
      if (at === -1) continue;
      for (const match of line.slice(at).matchAll(/'([a-z_]{3,})'(?!\s*=>)/g)) {
        if (match[1] !== 'reason') phpCodes.add(match[1]);
      }
    }
    const table = UI_SOURCE.match(/const EMPTY_TEXT = \{([\s\S]*?)\n\};/);
    expect(table, 'EMPTY_TEXT 那份表要能读出来').not.toBe(null);
    const uiCodes = new Set([...table[1].matchAll(/^\s*([a-z_]+):/gm)].map((match) => match[1]));
    expect([...uiCodes].sort()).toEqual([...phpCodes].sort());
    const fallback = statsEmptyText('no_such_reason_code');
    expect([...phpCodes].map(statsEmptyText)).not.toContain(fallback);
    expect(uiCodes.size).toBeGreaterThanOrEqual(9);
  });

  it('英文界面下整层话都翻干净', () => {
    setLanguage('en', { persist: false });
    try {
      const blocks = statsViewModel(slice());
      for (const spec of blocks) {
        expect(translateText(spec.title), spec.title).not.toMatch(/[\u3400-\u9fff]/);
        for (const item of spec.kpis ?? []) {
          expect(translateText(item.label), item.label).not.toMatch(/[\u3400-\u9fff]/);
        }
        for (const cells of spec.rows ?? []) {
          for (const cell of cells) {
            if (cell.label) expect(translateText(cell.text), cell.text).not.toMatch(/[\u3400-\u9fff]/);
          }
        }
        if (spec.note) expect(translateText(spec.note), spec.note).not.toMatch(/[\u3400-\u9fff]/);
        // 图上的字（标题、图例、无障碍标签）也要翻得干净。
        for (const chart of spec.charts ?? []) {
          for (const text of [chart.title, chart.ariaLabel]) {
            if (text) expect(translateText(text), text).not.toMatch(/[\u3400-\u9fff]/);
          }
          for (const part of chart.parts ?? []) {
            expect(translateText(part.label), part.label).not.toMatch(/[\u3400-\u9fff]/);
          }
          for (const line of chart.series ?? []) {
            expect(translateText(line.label), line.label).not.toMatch(/[\u3400-\u9fff]/);
          }
        }
      }
      for (const code of ['no_games', 'no_imported_games', 'no_finished_games', 'unknown_color',
        'no_analyzed_games', 'imported_not_analyzed', 'no_opening_tags', 'too_few_games',
        'too_few_buckets', 'no_opponent_ratings', 'no_imported_opponent_ratings',
        'no_rating_points', 'no_imported_rating_points', 'one_rating_point']) {
        expect(statsEmptyText(code), code).not.toBe(statsEmptyText('no_such_reason_code'));
        expect(translateText(statsEmptyText(code)), code).not.toMatch(/[\u3400-\u9fff]/);
      }
      // 来源分栏的标题、那句「这一栏是什么」和两个按钮也要翻干净。
      for (const group of [...statsSources(reply()), ...statsSources(reply(), 'all')]) {
        expect(translateText(group.title), group.title).not.toMatch(/[\u3400-\u9fff]/);
        expect(translateText(group.note), group.note).not.toMatch(/[\u3400-\u9fff]/);
      }
      for (const item of STATS_SOURCE_MODES) {
        expect(translateText(item.label), item.label).not.toMatch(/[\u3400-\u9fff]/);
      }
      expect(translateText(statsSigned(0))).toBe('Even');
      expect(translateText('其他 2 种')).toBe('2 other time controls');
      expect(translateText('其他 1 种')).toBe('1 other time control');
      expect(translateText('每条开局线要满 5 盘才列出来。'))
        .toBe('Each opening line needs 5 games before it is listed.');
      // 对手等级分那三行行尾的盘数。
      expect(translateText('3 盘')).toBe('3 games');
      expect(translateText('1 盘')).toBe('1 game');
      expect(translateText('最佳连胜')).toBe('Best win streak');
      expect(translateText('胜局 · 对手等级分')).toBe('Wins · Opponent rating');
      expect(translateText('等级分走势')).toBe('Rating trend');
    } finally {
      setLanguage('zh', { persist: false });
    }
  });
});

/** 只给 statsPanel.js 用到的那些成员（外加图表基件要量的那几个）。 */
function fakeNode(name = '') {
  const classes = new Set();
  const listeners = new Map();
  const attributes = new Map();
  const node = {
    name,
    children: [],
    className: '',
    textContent: '',
    dataset: {},
    hidden: false,
    open: false,
    // 图表基件按真实像素宽度出图，量不到就退回 320；提示框定位也读这两个。
    clientWidth: 360,
    offsetWidth: 0,
    style: {},
    attributes,
    classList: {
      add: (className) => classes.add(className),
      toggle: (className, on) => (on ? classes.add(className) : classes.delete(className)),
      contains: (className) => classes.has(className),
    },
    setAttribute: (key, value) => attributes.set(key, String(value)),
    getAttribute: (key) => (attributes.has(key) ? attributes.get(key) : null),
    addEventListener: (type, fn) => listeners.set(type, fn),
    emit(type, event = {}) {
      listeners.get(type)?.(event);
    },
    append(...kids) {
      node.children.push(...kids);
    },
    replaceChildren(...kids) {
      node.children.length = 0;
      node.children.push(...kids);
    },
    querySelectorAll: (selector) => node.children.filter((kid) => kid.name === selector),
    showModal() {
      node.open = true;
    },
    close() {
      node.open = false;
      listeners.get('close')?.();
    },
  };
  return node;
}

function textOf(node) {
  return [node.textContent, ...node.children.map(textOf)].filter(Boolean).join(' ');
}

/** 请求要跑过几层 await（回填 + 取数），把微任务队列抽干就够了。 */
const settled = async () => {
  for (let index = 0; index < 24; index += 1) await Promise.resolve();
};

let nodes;
let opened;
let requests;

function mount(payload, { player = { id: 7 }, backfilled = true, library, runBatchAnalysis } = {}) {
  nodes = new Map();
  requests = [];
  opened = [];
  const get = (id) => {
    if (!MARKUP.includes(`id="${id}"`)) throw new Error(`index.html has no id="${id}"`);
    if (!nodes.has(id)) nodes.set(id, fakeNode(id));
    return nodes.get(id);
  };
  vi.stubGlobal('document', {
    getElementById: get,
    createElement: (name) => fakeNode(name),
    // 图表基件的 SVG 走 createElementNS；没有它 panel 一挂就炸。
    createElementNS: (_namespace, name) => fakeNode(name),
  });
  // 每挂一次换一个空存储：回填那枚「一天一轮」的时间戳不该跨用例串味。
  const stamped = new Map();
  // 批量分析的候选从棋谱库现算（loadLibrary 读游客桶），这里直接种进去。
  if (library) stamped.set('chess-library:guest', JSON.stringify(library));
  vi.stubGlobal('localStorage', {
    getItem: (key) => (stamped.has(key) ? stamped.get(key) : null),
    setItem: (key, value) => stamped.set(key, String(value)),
    removeItem: (key) => stamped.delete(key),
  });
  const panel = mountStatsPanel({
    // 传函数就当成会变的那个人：换身份的用例要走这条路。
    player: () => (typeof player === 'function' ? player() : player),
    openAccount: (which) => opened.push(which),
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      // 取数前先把旧行的分析列补上（net/backfill.js），所以这条 POST 也要有回复。
      if (url.includes('chess_library_backfill.php')) {
        const body = backfilled
          ? { ok: true, scanned: 0, updated: 0, unreadable: 0, nextCursor: 0, done: true }
          : { ok: false, code: 'service' };
        return { ok: true, status: 200, json: async () => body };
      }
      return { ok: payload?.ok !== false, status: payload?.ok === false ? 500 : 200, json: async () => payload };
    },
    runBatchAnalysis,
  });
  return panel;
}

const statsGets = () => requests.filter((item) => item.url.includes('chess_stats.php'));
const backfillPosts = () => requests.filter((item) => item.url.includes('chess_library_backfill.php'));

const ranges = () => nodes.get('stats-ranges').children;
const sourceButtons = () => nodes.get('stats-sources').children;
/** 挂载点里每档来源一组（默认两组）；版块在每组自己的 .stats-source-blocks 里。 */
const groups = () => nodes.get('stats-blocks').children;
const blocksOf = (group) => group.children.find((kid) => kid.className === 'stats-source-blocks')?.children ?? [];
const BLOCK_IDS = ['totals', 'record', 'activity', 'quality', 'openings', 'ratings'];

describe('AI军师面板的开合与刷新', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setLanguage('zh', { persist: false });
  });

  it('挂载点都在 index.html 里，范围按钮照 STATS_RANGES 建', () => {
    mount(reply());
    const ids = [...UI_SOURCE.matchAll(/\$\('([^']+)'\)/g)].map((match) => match[1]);
    expect(ids.length).toBe(8);
    for (const id of ids) expect(MARKUP.includes(`id="${id}"`), id).toBe(true);
    expect(ranges().map((button) => button.textContent)).toEqual(STATS_RANGES.map((item) => item.label));
    expect(ranges().map((button) => button.dataset.range)).toEqual(['7', '30', '90', '365', '0']);
    expect(ranges().filter((button) => button.classList.contains('selected')).map((b) => b.textContent))
      .toEqual(['30 天']);
    expect(sourceButtons().map((button) => button.textContent)).toEqual(STATS_SOURCE_MODES.map((item) => item.label));
  });

  it('未登录时点入口只叫人去登录，不进面板也不发请求', () => {
    mount(reply(), { player: null });
    nodes.get('stats-entry').emit('click');
    expect(opened).toEqual(['signin']);
    expect(nodes.get('stats-dialog').open).toBe(false);
    expect(requests.length).toBe(0);
  });

  it('登录后先发一次回填再发 GET，把两组来源的版块填进挂载点', async () => {
    mount(reply());
    nodes.get('stats-entry').emit('click');
    expect(nodes.get('stats-status').textContent).toBe('正在统计…');
    await settled();
    expect(requests.length).toBe(2);
    expect(backfillPosts().length).toBe(1);
    expect(backfillPosts()[0].init.method).toBe('POST');
    expect(backfillPosts()[0].init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(statsGets().length).toBe(1);
    expect(statsGets()[0].init.method).toBe('GET');
    expect(statsGets()[0].url).toContain('chess_stats.php?range=30&tz=');
    expect(nodes.get('stats-status').hidden).toBe(true);
    expect(nodes.get('stats-signin').hidden).toBe(true);
    expect(groups().map((group) => group.dataset.statsSource)).toEqual(['played', 'imported']);
    expect(blocksOf(groups()[0]).map((section) => section.dataset.statsBlock)).toEqual(BLOCK_IDS);
    expect(textOf(blocksOf(groups()[0])[0])).toContain('612');
    expect(textOf(blocksOf(groups()[0])[5])).toContain('1240 / 1305');
  });

  it('默认落在分开看；切到合起来看只重摆，不再问后端', async () => {
    const panel = mount(reply());
    await panel.open();
    await settled();
    expect(sourceButtons().filter((button) => button.classList.contains('selected')).map((b) => b.textContent))
      .toEqual(['分开看']);
    expect(textOf(groups()[0])).toContain('平台上下的棋');
    expect(textOf(groups()[1])).toContain('上传的棋谱');
    // 上传那栏空着就只留一句话，一个数字都不摆。
    const imported = blocksOf(groups()[1]);
    expect(imported.map((section) => section.dataset.statsBlock)).toEqual(BLOCK_IDS);
    expect(textOf(imported[0])).toContain(statsEmptyText('no_imported_games'));
    expect(textOf(imported[5])).toContain(statsEmptyText('no_imported_rating_points'));

    sourceButtons()[1].emit('click');
    await settled();
    expect(statsGets().length).toBe(1);
    expect(groups().map((group) => group.dataset.statsSource)).toEqual(['all']);
    expect(blocksOf(groups()[0]).map((section) => section.dataset.statsBlock)).toEqual(BLOCK_IDS);
    expect(textOf(groups()[0])).toContain('合起来看');
    expect(sourceButtons()[1].classList.contains('selected')).toBe(true);
    expect(sourceButtons()[1].getAttribute('aria-pressed')).toBe('true');
    expect(sourceButtons()[0].classList.contains('selected')).toBe(false);
    expect(sourceButtons()[0].getAttribute('aria-pressed')).toBe('false');
  });

  it('回填坏了不出声，照样把统计取回来', async () => {
    const panel = mount(reply(), { backfilled: false });
    await panel.open();
    await settled();
    expect(backfillPosts().length).toBe(1);
    expect(statsGets().length).toBe(1);
    expect(groups().length).toBe(2);
    expect(blocksOf(groups()[0]).length).toBe(6);
    expect(nodes.get('stats-status').textContent).toBe('');
  });

  it('接口回同一副空态但 signedIn 为假，就叫人去登录而不是摆六个空版块', async () => {
    const panel = mount(reply({ signedIn: false }));
    await panel.open();
    await settled();
    expect(nodes.get('stats-signin').hidden).toBe(false);
    expect(nodes.get('stats-status').textContent).toBe('这里看的是你自己的对局，先登录。');
    expect(groups().length).toBe(0);
  });

  it('换范围重发一次，选中态跟着走', async () => {
    const panel = mount(reply());
    await panel.open();
    await settled();
    ranges()[4].emit('click');
    await settled();
    // 回填一天一轮，换范围不再撞第二次。
    expect(statsGets().length).toBe(2);
    expect(backfillPosts().length).toBe(1);
    expect(statsGets()[1].url).toContain('range=0');
    expect(ranges()[4].classList.contains('selected')).toBe(true);
    expect(ranges()[4].getAttribute('aria-pressed')).toBe('true');
    expect(ranges()[1].classList.contains('selected')).toBe(false);
    expect(ranges()[1].getAttribute('aria-pressed')).toBe('false');
  });

  it('关掉就清空，再开重新问一次', async () => {
    const panel = mount(reply());
    await panel.open();
    await settled();
    nodes.get('stats-close').emit('click');
    expect(nodes.get('stats-dialog').open).toBe(false);
    expect(groups().length).toBe(0);
    expect(nodes.get('stats-status').hidden).toBe(true);
    await panel.open();
    await settled();
    expect(statsGets().length).toBe(2);
    expect(groups().length).toBe(2);
  });

  it('请求失败只说一句话，不留半张空表', async () => {
    const panel = mount({ ok: false, code: 'network', message: '连不上' });
    await panel.open();
    await settled();
    expect(groups().length).toBe(0);
    expect(nodes.get('stats-status').hidden).toBe(false);
    expect(nodes.get('stats-status').textContent).not.toBe('');
    expect(nodes.get('stats-signin').hidden).toBe(true);
  });

  it('面板开着时换身份会立刻重问一次；没开着时 reload 不发请求', async () => {
    let player = { id: 7 };
    const panel = mount(reply(), { player: () => player });
    await panel.open();
    await settled();
    expect(statsGets().length).toBe(1);
    // 换的是另一个人：他的旧行还轮不到上一个人的时间戳来挡。
    player = { id: 8 };
    panel.reload();
    await settled();
    expect(statsGets().length).toBe(2);
    expect(backfillPosts().map((item) => item.url)).toHaveLength(2);
    nodes.get('stats-close').emit('click');
    panel.reload();
    await settled();
    expect(statsGets().length).toBe(2);
  });
});

/** 上传棋谱的库行：形状要过 library.js 的 parseEntry（v2）。 */
const importedRow = (id, over = {}) => ({
  v: 2,
  id,
  at: Date.now() - 60000,
  origin: 'imported',
  mode: null,
  sans: ['e4', 'e5', 'Nf3'],
  result: '*',
  white: 'Alice',
  black: 'Bob',
  termination: 'imported',
  ...over,
});

/** 已带可复盘表的行不算候选：results 与 sans 等长就够（见 reviewBatch.js）。 */
const reviewedRow = (id) => importedRow(id, {
  sans: ['e4', 'e5'],
  review: {
    sans: ['e4', 'e5'],
    fens: ['a', 'b', 'c'],
    results: [{ classification: 'best' }, { classification: 'good' }],
  },
});

const qualitySection = () => blocksOf(groups()[1])
  .find((section) => section.dataset.statsBlock === 'quality');
const batchBox = () => qualitySection()?.children
  .find((kid) => kid.className === 'stats-batch');

describe('AI军师面板的批量分析入口（#494）', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setLanguage('zh', { persist: false });
  });

  it('上传那栏有没分析过的棋谱时，对局质量里摆出交底和按钮', async () => {
    const panel = mount(reply(), {
      runBatchAnalysis: vi.fn(),
      library: [
        importedRow('i1', { at: Date.now() - 1000 }),
        importedRow('i2', { at: Date.now() - 2000 }),
        reviewedRow('r1'),
        // 平台上下的棋归单局复盘管，不混进这批。
        importedRow('p1', { origin: 'played', mode: 'computer' }),
      ],
    });
    await panel.open();
    await settled();
    const box = batchBox();
    expect(box).toBeDefined();
    expect(textOf(box)).toContain('棋谱库里还有 2 局上传的棋谱没分析过，整批算完大约要 1 分钟。');
    const run = box.children.find((kid) => kid.className.includes('stats-batch-run'));
    expect(run.textContent).toBe('批量分析这 2 局');
  });

  it('没有候选、或没接批量分析时，这块整块不出现', async () => {
    // 都分析过了：不留一个点了没反应的按钮。
    let panel = mount(reply(), {
      runBatchAnalysis: vi.fn(),
      library: [reviewedRow('r1'), importedRow('p1', { origin: 'played', mode: 'computer' })],
    });
    await panel.open();
    await settled();
    expect(batchBox()).toBeUndefined();

    // 没接引擎那一路（例如单元测试的挂法）也不摆。
    panel = mount(reply(), { library: [importedRow('i1')] });
    await panel.open();
    await settled();
    expect(batchBox()).toBeUndefined();
  });

  it('合起来看没有上传这一栏，也就不摆批量分析', async () => {
    const panel = mount(reply(), { runBatchAnalysis: vi.fn(), library: [importedRow('i1')] });
    await panel.open();
    await settled();
    expect(batchBox()).toBeDefined();
    sourceButtons()[1].emit('click');
    await settled();
    expect(groups().map((group) => group.dataset.statsSource)).toEqual(['all']);
    const allQuality = blocksOf(groups()[0])
      .find((section) => section.dataset.statsBlock === 'quality');
    expect(allQuality.children.find((kid) => kid.className === 'stats-batch')).toBeUndefined();
  });

  it('点按钮把候选交给 main，进度逐局逐手摆出来；停下只收状态', async () => {
    let finish;
    const done = new Promise((resolve) => { finish = resolve; });
    let call = null;
    const runBatchAnalysis = vi.fn((args) => { call = args; return done; });
    const panel = mount(reply(), {
      runBatchAnalysis,
      library: [
        importedRow('i1', { at: Date.now() - 1000 }),
        importedRow('i2', { at: Date.now() - 2000 }),
      ],
    });
    await panel.open();
    await settled();
    batchBox().children.find((kid) => kid.className.includes('stats-batch-run')).emit('click');
    await settled();
    expect(runBatchAnalysis).toHaveBeenCalledTimes(1);
    expect(call.entries.map((entry) => entry.id)).toEqual(['i1', 'i2']);
    // 引擎还在下载/启动时就先报准备状态，别让人对着空面板等。
    expect(textOf(batchBox())).toContain('正在准备分析引擎…');

    call.onProgress({ type: 'start', entry: call.entries[0], done: 0, failed: 0, total: 2 });
    expect(textOf(batchBox())).toContain('正在分析第 1 / 2 局：');
    expect(textOf(batchBox())).toContain('Alice 对 Bob');
    expect(textOf(batchBox())).toContain('第 1 / 3 手');

    call.onProgress({ type: 'ply', entry: call.entries[0], done: 0, failed: 0, total: 2, ply: 2, plies: 3 });
    expect(textOf(batchBox())).toContain('第 3 / 3 手');

    // 停下不是立刻掐断：把手头这局标成「算完就停」，按钮换成一句话。
    batchBox().children.find((kid) => kid.className.includes('stats-batch-run')).emit('click');
    expect(call.shouldStop()).toBe(true);
    expect(textOf(batchBox())).toContain('算完这一局就停。');

    finish({ total: 2, done: 1, failed: 0, stopped: true });
    await settled();
    // 库里那份没变：候选还在，交底与按钮重新摆出来。
    expect(textOf(batchBox())).toContain('批量分析这 2 局');
    // 面板开着：算完就重新取一遍统计。
    expect(statsGets().length).toBe(2);
  });

  it('批量分析每句动态话都有英文', () => {
    setLanguage('en', { persist: false });
    try {
      expect(translateText('棋谱库里还有 2 局上传的棋谱没分析过，整批算完大约要 3 分钟。'))
        .toBe('The library still has 2 imported games without analysis; the whole batch takes about 3 min.');
      expect(translateText('棋谱库里还有 1 局上传的棋谱没分析过，整批算完大约要 1 分钟。'))
        .toBe('The library still has 1 imported game without analysis; the whole batch takes about 1 min.');
      expect(translateText('批量分析这 2 局')).toBe('Analyze these 2 games');
      expect(translateText('批量分析这 1 局')).toBe('Analyze this game');
      expect(translateText('正在分析第 1 / 2 局：')).toBe('Analyzing game 1 of 2:');
      expect(translateText('第 2 / 3 手 · 已用 4 分钟')).toBe('Move 2 of 3 · 4 min elapsed');
      expect(translateText('正在准备分析引擎…')).toBe('Preparing the analysis engine…');
      expect(translateText('停下')).toBe('Stop');
      expect(translateText('算完这一局就停。')).toBe('This game will finish, then it stops.');
      // 收尾的三句 toast 和在跑的互斥提示（见 main.js 的 runBatchAnalysis）。
      expect(translateText('已停下：算完 1 局，剩下的再点一次接着算。'))
        .toBe('Stopped: 1 game completed; click again to continue with the rest.');
      expect(translateText('批量分析结束：2 局算完，1 局没算成，已跳过。'))
        .toBe('Batch analysis finished: 2 games completed, 1 game failed and skipped.');
      expect(translateText('批量分析结束：3 局算完。')).toBe('Batch analysis finished: 3 games completed.');
      for (const text of ['单局复盘正在算，等它算完再批量分析。', '批量分析正在跑，等它算完再单局复盘。',
        '批量分析正在跑，等它算完', '分析引擎没能加载 —— 这次批量分析没有跑，稍后再试。']) {
        expect(translateText(text), text).not.toBe(text);
        expect(translateText(text), text).not.toMatch(/[\u3400-\u9fff]/);
      }
    } finally {
      setLanguage('zh', { persist: false });
    }
  });
});
