/**
 * 【AI军师】：顶栏入口 + 一整层统计面板（见 v1/chess_stats.php）。
 *
 * 面板上每个版块都由后端那个响应驱动，而且后端已经把「数据够不够」算清楚了：
 * 每块带 ready/reason，reason 是接口的一部分，这里只按它出话，不在前端重算门槛。
 * 不够就直说不够——不补 0、不画假图、不给假名次。
 *
 * 这一层把后端算好的数摆出来：数字、表格和图（#453 的基件）。图上每个点都是
 * 后端给的，够不够画由 reason 说了算 —— 这里只决定摆不摆，不补点、不造线。
 */

import { controlText } from '../game/clock.js';
import { getStats } from '../net/stats.js';
import { ensureBackfilled } from '../net/backfill.js';
import { problemText } from '../net/auth.js';
import { mountLineChart, mountStackedBar } from './charts.js';
import { setUserText } from '../i18n.js';

const $ = (id) => document.getElementById(id);

export const STATS_RANGES = [
  { days: 7, label: '7 天' },
  { days: 30, label: '30 天' },
  { days: 90, label: '90 天' },
  { days: 365, label: '1 年' },
  { days: 0, label: '全部' },
];

const FALLBACK_EMPTY = '数据还不够，先下几盘再说。';

/** 后端每个 reason 对应一句为什么，别在界面里再判一次门槛。 */
const EMPTY_TEXT = {
  no_games: '这段时间还没有对局。换个长一点的范围，或者去下一盘。',
  no_finished_games: '这段时间的棋都还没下完，先算不出胜负。',
  unknown_color: '这些对局没记下你执白还是执黑，战绩暂时归不到你头上。',
  no_analyzed_games: '还没有复盘过的对局。开着【分析】下一盘再存档，这里就有准确率。',
  no_opening_tags: '这些对局没识别出开局。走满三四手常见开局就能认出来。',
  too_few_games: '数据还太少，看不出方向。',
  too_few_buckets: '这些对局都挤在同一两天，连不成趋势。',
  no_rating_points: '还没有等级分记录。做几组题，题库分就会记进来。',
  one_rating_point: '只有一个等级分点，连不成线。',
};

const SOURCE_LABEL = { puzzle: '题库分', self: '自己填的', coach: '教练填的' };

export function statsEmptyText(reason) {
  return EMPTY_TEXT[reason] ?? FALLBACK_EMPTY;
}

/** scoreRate 是 0–1（或 null），显示成一位小数的百分比。 */
export function statsPercent(rate) {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return '—';
  const percent = Math.round(rate * 1000) / 10;
  return `${Number.isInteger(percent) ? percent : percent.toFixed(1)}%`;
}

/** 等级分的变化：0 要说「持平」，不然一个孤零零的 0 看着像没数据。 */
export function statsSigned(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value === 0) return '持平';
  return value > 0 ? `+${value}` : String(value);
}

export function statsLabel(text) {
  const span = document.createElement('span');
  span.className = 'stats-label';
  span.textContent = text;
  return span;
}

export function statsValue(text) {
  const span = document.createElement('span');
  span.className = 'stats-value';
  setUserText(span, text);
  return span;
}

function kpi(item) {
  const box = document.createElement('div');
  box.className = 'stats-kpi';
  box.append(statsValue(item.value), statsLabel(item.label));
  return box;
}

function row(cells) {
  const line = document.createElement('div');
  line.className = 'stats-row';
  for (const cell of cells) {
    const span = document.createElement('span');
    if (cell.skip) setUserText(span, cell.text);
    else span.textContent = cell.text;
    span.className = cell.label ? 'stats-label' : 'stats-value';
    line.append(span);
  }
  return line;
}

function emptyBlock(reason) {
  const p = document.createElement('p');
  p.className = 'stats-empty';
  p.textContent = statsEmptyText(reason);
  return p;
}

/** 全是 0 的堆叠条画出来只是一条空槽，别放进版块里。 */
function hasData(parts) {
  return parts.some((part) => Number.isFinite(part.value) && part.value > 0);
}

/** 时限切片：每种时限一格，超出上限的那几种后端已经折成 otherGames。 */
function controlParts(byControl) {
  const parts = (byControl?.lines ?? []).map((line, index) => ({
    id: `slot-${index}`,
    label: controlText(line.control),
    value: line.games ?? 0,
  }));
  if (byControl?.others > 0) {
    parts.push({ id: 'other', label: `其他 ${byControl.others} 种`, value: byControl.otherGames ?? 0 });
  }
  return parts;
}

/**
 * 图先在版块里占好位置（wrapper），真正画要等版块进了 DOM —— 基件按容器的真实
 * 像素宽度画，没挂上去时量不到宽度。pending 收集起来交给 mountStatsPanel 画。
 */
function block(spec, pending) {
  const section = document.createElement('section');
  section.className = 'stats-block';
  section.dataset.statsBlock = spec.id;
  const title = document.createElement('h3');
  title.className = 'stats-block-title';
  title.textContent = spec.title;
  section.append(title);
  if (!spec.ready) {
    section.append(emptyBlock(spec.reason));
    return section;
  }
  if (spec.kpis?.length) {
    const strip = document.createElement('div');
    strip.className = 'stats-kpis';
    strip.append(...spec.kpis.map(kpi));
    section.append(strip);
  }
  if (spec.rows?.length) {
    const body = document.createElement('div');
    body.className = 'stats-rows';
    body.append(...spec.rows.map(row));
    section.append(body);
  }
  if (spec.note) {
    const note = document.createElement('p');
    note.className = 'stats-note';
    note.textContent = spec.note;
    section.append(note);
  }
  for (const chart of spec.charts ?? []) {
    const wrapper = document.createElement('div');
    wrapper.className = 'stats-chart';
    if (chart.title) {
      const caption = document.createElement('p');
      caption.className = 'stats-chart-title';
      caption.textContent = chart.title;
      wrapper.append(caption);
    }
    const box = document.createElement('div');
    wrapper.append(box);
    section.append(wrapper);
    pending?.push({
      wrapper,
      box,
      kind: chart.kind,
      options: { ...chart, ariaLabel: chart.ariaLabel ?? chart.title },
    });
  }
  return section;
}

function cellLabel(text) {
  return { text, label: true };
}

function cellValue(text, skip = false) {
  return { text, skip };
}

/** 每个版块的「够不够」直接抄后端的 ready/reason；这里只决定摆哪些数字。 */
export function statsViewModel(payload) {
  const blocks = [];
  const totals = payload.totals ?? {};
  if (totals.ready) {
    const kpis = [
      { label: '对局', value: String(totals.games ?? 0) },
      { label: '已收官', value: String(totals.finished ?? 0) },
      { label: '总手数', value: String(totals.moves ?? 0) },
    ];
    blocks.push({
      id: 'totals', title: '概览', ready: true, kpis,
      // 上限（2000 盘）是接口那边的常量，回复里没带出来，所以这句只说"截过"，不报数。
      note: totals.truncated ? '这段时间的对局太多，只统计了最近的一部分。' : null,
    });
  } else {
    blocks.push({ id: 'totals', title: '概览', ready: false, reason: totals.reason });
  }

  const record = payload.record ?? {};
  if (!record.ready) {
    blocks.push({ id: 'record', title: '战绩', ready: false, reason: record.reason });
  } else {
    const rows = [];
    for (const side of ['w', 'b']) {
      const half = record.byColor?.[side];
      if (!half || !half.games) continue;
      rows.push([
        cellLabel(side === 'w' ? '白方' : '黑方'),
        cellValue(`${half.wins} / ${half.draws} / ${half.losses}`),
        cellValue(statsPercent(half.scoreRate)),
      ]);
    }
    const counts = [];
    if (record.unknown) counts.push([cellLabel('没记颜色'), cellValue(String(record.unknown))]);
    if (record.unfinished) counts.push([cellLabel('未收官'), cellValue(String(record.unfinished))]);
    blocks.push({
      id: 'record',
      title: '战绩',
      ready: true,
      kpis: [
        { label: '胜', value: String(record.wins ?? 0) },
        { label: '和', value: String(record.draws ?? 0) },
        { label: '负', value: String(record.losses ?? 0) },
        { label: '得分率', value: statsPercent(record.scoreRate) },
      ],
      rows: [...rows, ...counts],
      charts: [{
        id: 'record-mix',
        kind: 'stacked',
        ariaLabel: '战绩',
        parts: [
          { id: 'win', label: '胜', value: record.wins ?? 0 },
          { id: 'draw', label: '和', value: record.draws ?? 0 },
          { id: 'loss', label: '负', value: record.losses ?? 0 },
        ],
      }],
    });
  }

  const activity = payload.activity ?? {};
  if (!activity.ready) {
    blocks.push({ id: 'activity', title: '练习强度', ready: false, reason: activity.reason });
  } else {
    const monthly = activity.granularity === 'month';
    const charts = [];
    const buckets = activity.buckets ?? [];
    if (buckets.length) {
      charts.push({
        id: 'activity-trend',
        kind: 'line',
        title: monthly ? '每月下了几盘' : '每天下了几盘',
        // 空桶后端照发（那天 0 盘），所以 y 就是 0，不是「没数据」——
        // 折线在 0 上是真的「那天没下」，不能断开。
        series: [{
          id: 'games',
          label: '对局',
          points: buckets.map((bucket, index) => ({
            x: index,
            y: bucket.games ?? 0,
            label: monthly ? bucket.key : String(bucket.key).slice(5),
          })),
        }],
        yMin: 0,
        yInteger: true,
        labelWidth: monthly ? 48 : 34,
      });
    }
    // 三个词跟模式切换那三个页签一致（电脑 / 讲解 / 在线，见 index.html）。
    const modes = payload.record?.byMode ?? {};
    const modeParts = [
      { id: 'computer', label: '电脑', value: modes.computer ?? 0 },
      { id: 'local', label: '讲解', value: modes.local ?? 0 },
      { id: 'online', label: '在线', value: modes.online ?? 0 },
    ];
    if (hasData(modeParts)) {
      charts.push({ id: 'activity-modes', kind: 'stacked', title: '按模式', parts: modeParts });
    }
    const controlSlice = controlParts(payload.record?.byControl);
    if (hasData(controlSlice)) {
      charts.push({ id: 'activity-controls', kind: 'stacked', title: '按时限', parts: controlSlice });
    }
    blocks.push({
      id: 'activity',
      title: '练习强度',
      ready: true,
      kpis: [
        { label: '对局', value: String(activity.games ?? 0) },
        { label: monthly ? '有棋的月份' : '有棋的天数', value: String(activity.activeBuckets ?? 0) },
      ],
      charts,
      note: null,
    });
  }

  const quality = payload.quality ?? {};
  if (!quality.ready) {
    blocks.push({ id: 'quality', title: '对局质量', ready: false, reason: quality.reason });
  } else {
    const rows = [];
    if (quality.plyAvg !== null && quality.plyAvg !== undefined) {
      rows.push([cellLabel('平均每盘手数'), cellValue(String(quality.plyAvg))]);
    }
    rows.push([cellLabel('已复盘'), cellValue(`${quality.analyzed} / ${quality.games}`)]);
    blocks.push({
      id: 'quality',
      title: '对局质量',
      ready: true,
      kpis: [
        { label: '平均准确率', value: quality.accuracyAvg === null ? '—' : String(quality.accuracyAvg) },
        { label: '最高准确率', value: quality.accuracyHigh === null ? '—' : String(quality.accuracyHigh) },
        // 三个分类的词按 game/review.js 的 CLASSIFY_LABEL：错着 = blunder；
        // errorsPer10 是错着 + 漏着 + 不精确，所以那一格说"失误"，不说"错着"。
        { label: '每 10 手失误', value: quality.errorsPer10 === null ? '—' : String(quality.errorsPer10) },
        { label: '错着数', value: String(quality.blunders ?? 0) },
      ],
      rows,
      note: quality.trend?.ready ? null : statsEmptyText(quality.trend?.reason ?? quality.reason),
    });
  }

  const openings = payload.openings ?? {};
  if (!openings.ready) {
    blocks.push({ id: 'openings', title: '常用开局', ready: false, reason: openings.reason });
  } else {
    // 开局名不标 data-i18n-skip：存档里那列名就是 openingDisplayName 的结果
    // （词典有中文的用中文，没有的本来就是英文），词典能反向覆盖到英文官方名。
    const rows = (openings.lines ?? []).map((line) => [
      cellValue(line.eco),
      cellValue(line.name ?? '—'),
      cellValue(String(line.games)),
      cellValue(statsPercent(line.scoreRate)),
    ]);
    blocks.push({
      id: 'openings',
      title: '常用开局',
      ready: true,
      kpis: [{ label: '认出的开局', value: String(openings.tagged ?? 0) }],
      rows,
      note: `每条开局线要满 ${openings.minGames ?? 5} 盘才列出来。`,
    });
  }

  const ratings = payload.ratings ?? {};
  if (!ratings.ready) {
    blocks.push({ id: 'ratings', title: '等级分', ready: false, reason: ratings.reason });
  } else {
    // 每条曲线一行：现在多少 / 最高多少，最后一个是变化。数字里不夹中文，
    // 免得每加一列就要一条正则；记录了几次单独一行说。
    const rows = [[cellLabel('记录点'), cellValue(String(ratings.points ?? 0))]];
    for (const series of ratings.series ?? []) {
      rows.push([
        cellLabel(SOURCE_LABEL[series.source] ?? series.source),
        cellValue(`${series.current} / ${series.peak}`),
        cellValue(statsSigned(series.change)),
      ]);
    }
    blocks.push({
      id: 'ratings', title: '等级分', ready: true,
      kpis: [{ label: '最高', value: ratings.peak === null ? '—' : String(ratings.peak) }],
      rows,
      note: null,
    });
  }
  return blocks;
}

export function mountStatsPanel({ player, openAccount, fetchImpl, onOpen }) {
  const el = {
    entry: $('stats-entry'),
    dialog: $('stats-dialog'),
    ranges: $('stats-ranges'),
    status: $('stats-status'),
    blocks: $('stats-blocks'),
    close: $('stats-close'),
    signin: $('stats-signin'),
  };

  let range = 30;
  /** 每次请求记一号：切范围的旧回复不能盖掉新的。 */
  let epoch = 0;
  /** 画过的图：清场时先 destroy，观察器才不会挂在已经拆掉的节点上。 */
  let charts = [];

  function paintRanges() {
    for (const button of el.ranges.querySelectorAll('button')) {
      const selected = Number(button.dataset.range) === range;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
  }

  function say(text) {
    el.status.textContent = text;
    el.status.hidden = !text;
  }

  function clearBlocks() {
    for (const handle of charts) handle.destroy();
    charts = [];
    el.blocks.replaceChildren();
  }

  async function load() {
    const myEpoch = ++epoch;
    say('正在统计…');
    clearBlocks();
    // 补分析列要赶在取数之前：旧行没补过，后端就照实报「没有对局」那种假空态。
    // 一天一轮、并发共享、失败不出声，全在 net/backfill.js 里判，这里只等它跑完。
    await ensureBackfilled({ playerId: player()?.id, fetchImpl });
    const reply = await getStats(range, { fetchImpl });
    if (myEpoch !== epoch || !el.dialog.open) return;
    el.signin.hidden = true;
    if (!reply?.ok) {
      say(problemText(reply));
      return;
    }
    // 未登录时后端回的是同一副空态形状（不是错误码），所以「先登录」得在这儿判。
    // 面板开着的时候 cookie 过期也是这一条路。
    if (!reply.signedIn) {
      clearBlocks();
      el.signin.hidden = false;
      say('这里看的是你自己的对局，先登录。');
      return;
    }
    say('');
    const pending = [];
    el.blocks.append(...statsViewModel(reply).map((spec) => block(spec, pending)));
    // 版块进了 DOM 才画：基件按容器的真实像素宽度出图，没挂上去量不到宽度。
    for (const item of pending) {
      const handle = item.kind === 'line'
        ? mountLineChart(item.box, item.options)
        : mountStackedBar(item.box, item.options);
      // 没什么可画的图不留空壳，连标题一起撤掉。
      if (!handle) {
        item.wrapper.replaceChildren();
        continue;
      }
      charts.push(handle);
    }
  }

  function buildRanges() {
    for (const item of STATS_RANGES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-ghost btn-sm stats-range';
      button.dataset.range = String(item.days);
      button.textContent = item.label;
      button.addEventListener('click', () => {
        if (item.days === range) return;
        range = item.days;
        paintRanges();
        void load();
      });
      el.ranges.append(button);
    }
  }

  async function open() {
    paintRanges();
    if (!player()) {
      openAccount('signin');
      return;
    }
    el.dialog.showModal();
    // 面板里不止统计：还有一块不归这里管的战术资料库（v1/chess_tactics_list.php），
    // 每次开面板让它自己去取列表。
    onOpen?.();
    await load();
  }

  buildRanges();
  paintRanges();
  el.signin.hidden = true;
  el.entry?.addEventListener('click', () => {
    if (player()) void open();
    else openAccount('signin');
  });
  el.close?.addEventListener('click', () => el.dialog.close());
  el.signin?.addEventListener('click', () => {
    el.dialog.close();
    openAccount('signin');
  });
  el.dialog.addEventListener('close', () => {
    epoch += 1;
    clearBlocks();
    say('');
  });

  return { open, reload: () => (el.dialog.open ? load() : undefined) };
}
