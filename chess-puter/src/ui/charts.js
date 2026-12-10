/**
 * AI军师的图表基件：折线、堆叠横条、柱状（见 #453）。
 *
 * 三个图都按容器的真实像素宽度画（1 个 SVG 单位 = 1 个 CSS 像素），不靠 viewBox
 * 整体缩放 —— 那样窄屏会把字一起缩没。窄屏放不下的横轴标签按宽度抽稀，不缩字号；
 * 宽度变了（转屏、抽屉展开）由 ResizeObserver 重画一次。
 *
 * 图上不写颜色：每个图元只带一个类名，配色在 style.css 里按主题变量给
 * （跟 ui/evalGraph.js 一个规矩）。线上 CSP 是 style-src 'self'，所以提示框的定位
 * 只能走 el.style，不能往 style 属性里塞字符串。
 *
 * 这里只管「有几点就画几点」：够不够画由后端那份 ready/reason 说了算，调用方按它
 * 决定画不画，不在这里补 0、也不在这里造一条假线。
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 160;
const PADDING = { top: 10, right: 10, bottom: 20, left: 40 };
/** 相邻两个点靠得比这还近就只画前一个，免得挤成一条粗线。 */
const DOT_GAP = 10;
/** 一个横轴标签估多宽（11px 字，日期 5 个字符）。抽稀的间距从它算，不写死。 */
const LABEL_WIDTH = 34;

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

function tidy(value) {
  return Number(value.toPrecision(12));
}

function extent(values) {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min === Infinity ? null : { min, max };
}

/**
 * 把 [min, max] 收成一套好看的刻度：上下都落在整步上，返回 { min, max, step, ticks }。
 * integer 给计数用的轴（对局数不会 0.5 局）。
 */
export function chartTicks(min, max, target = 4, { integer = false } = {}) {
  let low = min;
  let high = max;
  if (!Number.isFinite(low) || !Number.isFinite(high)) return { min: 0, max: 1, step: 1, ticks: [0, 1] };
  if (low === high) {
    // 只有一个值：上下各让出一截，别把线贴在边框上。
    const pad = Math.abs(low) > 0 ? Math.abs(low) / 10 : 1;
    low -= pad;
    high += pad;
  }
  const raw = (high - low) / Math.max(1, target);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const normalized = raw / magnitude;
  let step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10) * magnitude;
  if (integer) step = Math.max(1, Math.ceil(step));
  if (!Number.isFinite(step) || step <= 0) return { min: low, max: high, step: high - low || 1, ticks: [low, high] };

  const niceMin = Math.floor(low / step) * step;
  const niceMax = Math.ceil(high / step) * step;
  const ticks = [];
  const count = Math.min(64, Math.round((niceMax - niceMin) / step));
  for (let index = 0; index <= count; index += 1) ticks.push(tidy(niceMin + step * index));
  return { min: tidy(niceMin), max: tidy(niceMax), step, ticks };
}

/** 线性映射；定义域退化成一点时所有值都落在 rangeStart 上。 */
export function chartScale(domainMin, domainMax, rangeStart, rangeEnd) {
  const span = domainMax - domainMin;
  if (!Number.isFinite(span) || span === 0) return () => rangeStart;
  return (value) => rangeStart + ((value - domainMin) / span) * (rangeEnd - rangeStart);
}

/**
 * 折线的 d 属性。points 是已经换算成像素的 { x, y }，y 为 null 表示那一格没数据：
 * 线在那里断开，不跨过去连一条假线。只有一个点的段画不出线，返回 null。
 */
export function chartLinePath(points) {
  const parts = [];
  let run = [];
  const flush = () => {
    if (run.length >= 2) {
      parts.push(`M${run.map((point) => `${tidy(point.x)},${tidy(point.y)}`).join(' L')}`);
    }
    run = [];
  };
  for (const point of points) {
    if (Number.isFinite(point?.x) && Number.isFinite(point?.y)) run.push(point);
    else flush();
  }
  flush();
  return parts.length ? parts.join(' ') : null;
}

/**
 * 按像素位置抽稀横轴标签：相邻两个标签之间至少隔 minGap，首尾一定在。
 * positions 是每个点的横坐标（像素）。按下标平均分会把某一格挤到只剩一格宽，
 * 标签就叠上了 —— 所以这里按实际位置走，隔不够就跳过。
 */
export function chartPick(positions, minGap) {
  const total = positions.length;
  if (total === 0) return [];
  const picks = [0];
  for (let index = 1; index < total - 1; index += 1) {
    if (positions[index] - positions[picks[picks.length - 1]] >= minGap) picks.push(index);
  }
  const last = total - 1;
  while (picks.length > 1 && positions[last] - positions[picks[picks.length - 1]] < minGap) picks.pop();
  if (picks[picks.length - 1] !== last) picks.push(last);
  return picks;
}

/** 堆叠：给每段算好起止位置和占比，总额为 0 时占比也是 0（不补 NaN）。 */
export function chartStack(parts) {
  const safe = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
  const total = parts.reduce((sum, part) => sum + safe(part.value), 0);
  let cursor = 0;
  return parts.map((part) => {
    const value = safe(part.value);
    const start = cursor;
    cursor += value;
    return { ...part, value, start, end: cursor, share: total > 0 ? value / total : 0 };
  });
}

function measure(container) {
  const width = Number(container.clientWidth);
  if (!Number.isFinite(width) || width < MIN_WIDTH) return DEFAULT_WIDTH;
  return Math.floor(width);
}

/** 宽度变了才重画；没有 ResizeObserver 的环境（单测）就只画一次。 */
function watchWidth(container, onChange) {
  if (typeof ResizeObserver !== 'function') return () => {};
  const observer = new ResizeObserver(() => onChange());
  observer.observe(container);
  return () => observer.disconnect();
}

function legendBox(items) {
  const box = document.createElement('div');
  box.className = 'chart-legend';
  for (const item of items) {
    const entry = document.createElement('span');
    entry.className = 'chart-legend-item';
    const swatch = document.createElement('span');
    swatch.className = `chart-swatch chart-swatch-${item.id}`;
    const text = document.createElement('span');
    text.textContent = item.label;
    entry.append(swatch, text);
    box.append(entry);
  }
  return box;
}

function tooltipBox() {
  const tooltip = document.createElement('div');
  tooltip.className = 'chart-tooltip';
  tooltip.style.display = 'none';
  return tooltip;
}

/** 提示框按指针位置摆，贴边时往里收，免得把面板撑出横向滚动条。 */
function placeTooltip(tooltip, px, width) {
  const half = (tooltip.offsetWidth || 0) / 2;
  const left = Math.min(Math.max(px, half), Math.max(half, width - half));
  tooltip.style.left = `${left}px`;
  tooltip.style.top = '0px';
}

function axisText(x, y, text, anchor = 'middle') {
  const label = svgEl('text', { x, y, 'text-anchor': anchor, class: 'chart-axis' });
  label.textContent = text;
  return label;
}

/**
 * 横轴标签：按像素位置抽稀，首尾两个贴边对齐（不往图外伸，也不压到纵轴刻度上）。
 * items 按点序排；positionOf 收的是下标，返回那一格的像素横坐标。
 *
 * 间距取 labelWidth 的两倍：首尾贴边对齐的标签各往外让出半个字宽，中间两个各占一半，
 * 只留一个字的空当标签就叠上了。
 */
function xAxisLabels(svg, items, positionOf, height, labelWidth = LABEL_WIDTH) {
  const positions = items.map((_, index) => positionOf(index));
  const picks = chartPick(positions, labelWidth * 2);
  picks.forEach((index, order) => {
    const anchor = picks.length < 2 ? 'middle'
      : order === 0 ? 'start'
        : order === picks.length - 1 ? 'end' : 'middle';
    svg.append(axisText(positions[index], height - 6, items[index], anchor));
  });
}

/**
 * 折线图：等级分走势、准确率趋势。
 *
 * series: [{ id, label, points: [{ x, y, label }] }]，x 是数值（时间戳或序号），
 * y 为 null 表示那一格没数据。series 里只有一条时不出图例。
 * yInteger 给计数轴用（每天几盘），刻度只出整数，不出现「0.5 盘」。
 * 没有任何能画的点就返回 null，容器保持原样（空态由调用方按 reason 出话）。
 */
export function mountLineChart(container, {
  series = [],
  yFormat = (value) => String(value),
  yMin,
  yMax,
  yInteger = false,
  ariaLabel = '',
  height = 170,
  labelWidth = LABEL_WIDTH,
} = {}) {
  const prepared = series.map((item) => ({
    id: item.id,
    label: item.label ?? String(item.id),
    points: (item.points ?? []).map((point) => ({
      x: Number(point?.x),
      y: point?.y === null || point?.y === undefined ? null : Number(point.y),
      label: point?.label ?? String(point?.x ?? ''),
    })),
  }));
  const xs = [...new Set(prepared.flatMap((item) => item.points.map((point) => point.x))
    .filter(Number.isFinite))].sort((a, b) => a - b);
  const ys = prepared.flatMap((item) => item.points.map((point) => point.y)).filter(Number.isFinite);
  if (!xs.length || !ys.length) return null;

  const labels = new Map();
  for (const item of prepared) {
    for (const point of item.points) {
      if (Number.isFinite(point.x) && !labels.has(point.x)) labels.set(point.x, point.label);
    }
  }
  const xMin = xs[0];
  const xMax = xs[xs.length - 1];
  const dataY = extent(ys);
  const domain = chartTicks(yMin ?? dataY.min, yMax ?? dataY.max, 3, { integer: yInteger });
  const plotHeight = Math.max(1, height - PADDING.top - PADDING.bottom);
  const yScale = chartScale(domain.min, domain.max, PADDING.top + plotHeight, PADDING.top);

  let drawnWidth = 0;

  function draw(width) {
    const plotWidth = Math.max(1, width - PADDING.left - PADDING.right);
    const xScale = xMin === xMax
      ? () => PADDING.left + plotWidth / 2
      : chartScale(xMin, xMax, PADDING.left, PADDING.left + plotWidth);

    const svg = svgEl('svg', {
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': ariaLabel,
    });

    for (const tick of domain.ticks) {
      const y = yScale(tick);
      svg.append(svgEl('line', {
        x1: PADDING.left, y1: y, x2: PADDING.left + plotWidth, y2: y, class: 'chart-grid',
      }));
      svg.append(axisText(PADDING.left - 6, y + 4, yFormat(tick), 'end'));
    }
    xAxisLabels(svg, xs.map((x) => labels.get(x) ?? String(x)), (index) => xScale(xs[index]), height, labelWidth);

    for (const item of prepared) {
      const plotted = item.points
        .filter((point) => Number.isFinite(point.x))
        .map((point) => ({ x: xScale(point.x), y: point.y === null ? null : yScale(point.y) }));
      const path = chartLinePath(plotted);
      if (path) svg.append(svgEl('path', { d: path, class: `chart-line chart-line-${item.id}` }));
      let lastX = null;
      plotted.forEach((point, index) => {
        if (point.y === null) return;
        const isLast = index === plotted.length - 1;
        if (lastX !== null && !isLast && Math.abs(point.x - lastX) < DOT_GAP) return;
        svg.append(svgEl('circle', {
          cx: point.x, cy: point.y, r: 3, class: `chart-dot chart-dot-${item.id}`,
        }));
        lastX = point.x;
      });
    }

    const cursor = svgEl('line', {
      x1: PADDING.left, y1: PADDING.top, x2: PADDING.left, y2: PADDING.top + plotHeight,
      class: 'chart-cursor', opacity: 0,
    });
    svg.append(cursor);

    const tooltip = tooltipBox();
    const nearest = (px) => {
      let best = xs[0];
      let bestGap = Math.abs(xScale(best) - px);
      for (const x of xs) {
        const gap = Math.abs(xScale(x) - px);
        if (gap < bestGap) {
          best = x;
          bestGap = gap;
        }
      }
      return best;
    };
    const describe = (x) => {
      const nodes = [];
      const head = document.createElement('div');
      head.className = 'chart-tooltip-head';
      head.textContent = labels.get(x) ?? String(x);
      nodes.push(head);
      for (const item of prepared) {
        const point = item.points.find((candidate) => candidate.x === x);
        if (!point) continue;
        const line = document.createElement('div');
        line.className = 'chart-tooltip-row';
        const name = document.createElement('span');
        name.className = 'chart-tooltip-name';
        name.textContent = item.label;
        const value = document.createElement('span');
        value.className = 'chart-tooltip-value';
        value.textContent = point.y === null ? '—' : yFormat(point.y);
        line.append(name, value);
        nodes.push(line);
      }
      return nodes;
    };
    const show = (event) => {
      const rect = svg.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const x = nearest(px);
      const at = xScale(x);
      cursor.setAttribute('x1', at);
      cursor.setAttribute('x2', at);
      cursor.setAttribute('opacity', 1);
      tooltip.replaceChildren(...describe(x));
      tooltip.style.display = 'block';
      placeTooltip(tooltip, px, width);
    };
    const hide = () => {
      cursor.setAttribute('opacity', 0);
      tooltip.style.display = 'none';
    };
    svg.addEventListener('pointermove', show);
    svg.addEventListener('pointerleave', hide);

    container.replaceChildren();
    container.classList.add('chart');
    if (prepared.length > 1) container.append(legendBox(prepared));
    container.append(svg, tooltip);
    drawnWidth = width;
  }

  draw(measure(container));
  const stop = watchWidth(container, () => {
    const width = measure(container);
    if (width !== drawnWidth) draw(width);
  });

  return {
    destroy() {
      stop();
      container.replaceChildren();
    },
  };
}

/**
 * 堆叠横条：胜 / 和 / 负各占多宽。数字写在下面的图例里，不塞进条里 ——
 * 窄屏上一段只有几个像素宽，塞字必然重叠。
 *
 * parts: [{ id, label, value }]。全是 0 就不画，返回 null。
 */
export function mountStackedBar(container, {
  parts = [],
  format = (value) => String(value),
  ariaLabel = '',
  barHeight = 14,
} = {}) {
  const stacked = chartStack(parts);
  const total = stacked.length ? stacked[stacked.length - 1].end : 0;
  if (total <= 0) return null;

  let drawnWidth = 0;

  function draw(width) {
    const svg = svgEl('svg', {
      width,
      height: barHeight,
      viewBox: `0 0 ${width} ${barHeight}`,
      role: 'img',
      'aria-label': ariaLabel,
    });
    svg.append(svgEl('rect', { x: 0, y: 0, width, height: barHeight, rx: barHeight / 2, class: 'chart-track' }));
    for (const part of stacked) {
      if (part.value <= 0) continue;
      svg.append(svgEl('rect', {
        x: (part.start / total) * width,
        y: 0,
        width: Math.max(1, (part.value / total) * width),
        height: barHeight,
        class: `chart-seg chart-seg-${part.id}`,
      }));
    }

    const legend = legendBox(stacked);
    for (const [index, part] of stacked.entries()) {
      const value = document.createElement('span');
      value.className = 'chart-legend-value';
      value.textContent = format(part.value);
      legend.children[index].append(value);
    }

    container.replaceChildren();
    container.classList.add('chart');
    container.append(svg, legend);
    drawnWidth = width;
  }

  draw(measure(container));
  const stop = watchWidth(container, () => {
    const width = measure(container);
    if (width !== drawnWidth) draw(width);
  });

  return {
    destroy() {
      stop();
      container.replaceChildren();
    },
  };
}

/**
 * 柱状图：一格一根（每天下了几盘）。按点序等距排布，x 只用来认标签，
 * 所以后端把没棋的日子补成 0 也照样一根不少。
 *
 * points: [{ x, y, label }]。没有点就返回 null。
 */
export function mountColumnChart(container, {
  points = [],
  yFormat = (value) => String(value),
  ariaLabel = '',
  height = 150,
  labelWidth = LABEL_WIDTH,
} = {}) {
  const prepared = points.map((point) => ({
    x: Number(point?.x),
    // null 是「那天没数据」，不是 0 —— Number(null) 会悄悄变成 0，凭空多出一根。
    y: point?.y === null || point?.y === undefined ? null : Number(point.y),
    label: point?.label ?? String(point?.x ?? ''),
  })).filter((point) => Number.isFinite(point.y));
  if (!prepared.length) return null;

  const top = Math.max(...prepared.map((point) => point.y), 1);
  const domain = chartTicks(0, top, 3, { integer: true });
  const plotHeight = Math.max(1, height - PADDING.top - PADDING.bottom);
  const yScale = chartScale(domain.min, domain.max, PADDING.top + plotHeight, PADDING.top);
  const baseY = yScale(0);

  let drawnWidth = 0;

  function draw(width) {
    const plotWidth = Math.max(1, width - PADDING.left - PADDING.right);
    const slot = plotWidth / prepared.length;
    const barWidth = Math.max(1, Math.min(slot * 0.7, 24));
    const xScale = (index) => PADDING.left + slot * index + (slot - barWidth) / 2;

    const svg = svgEl('svg', {
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': ariaLabel,
    });
    for (const tick of domain.ticks) {
      const y = yScale(tick);
      svg.append(svgEl('line', {
        x1: PADDING.left, y1: y, x2: PADDING.left + plotWidth, y2: y, class: 'chart-grid',
      }));
      svg.append(axisText(PADDING.left - 6, y + 4, yFormat(tick), 'end'));
    }
    prepared.forEach((point, index) => {
      const topY = yScale(point.y);
      svg.append(svgEl('rect', {
        x: xScale(index),
        y: Math.min(topY, baseY),
        width: barWidth,
        height: Math.max(1, Math.abs(baseY - topY)),
        class: 'chart-bar',
      }));
    });
    xAxisLabels(
      svg,
      prepared.map((point) => point.label),
      (index) => xScale(index) + barWidth / 2,
      height,
      labelWidth,
    );

    const tooltip = tooltipBox();
    const show = (event) => {
      const rect = svg.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const index = Math.min(prepared.length - 1, Math.max(0, Math.floor((px - PADDING.left) / slot)));
      const point = prepared[index];
      const head = document.createElement('div');
      head.className = 'chart-tooltip-head';
      head.textContent = point.label;
      const value = document.createElement('div');
      value.className = 'chart-tooltip-row';
      value.textContent = yFormat(point.y);
      tooltip.replaceChildren(head, value);
      tooltip.style.display = 'block';
      placeTooltip(tooltip, px, width);
    };
    const hide = () => {
      tooltip.style.display = 'none';
    };
    svg.addEventListener('pointermove', show);
    svg.addEventListener('pointerleave', hide);

    container.replaceChildren();
    container.classList.add('chart');
    container.append(svg, tooltip);
    drawnWidth = width;
  }

  draw(measure(container));
  const stop = watchWidth(container, () => {
    const width = measure(container);
    if (width !== drawnWidth) draw(width);
  });

  return {
    destroy() {
      stop();
      container.replaceChildren();
    },
  };
}
