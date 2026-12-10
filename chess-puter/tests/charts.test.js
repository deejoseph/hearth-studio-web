/**
 * 图表基件（见 src/ui/charts.js）。
 *
 * 这层只有两件事要盯：算出来的坐标对不对（纯函数那半边），和画出来的东西是不是
 * 「有几点画几点」—— 没数据就断开、只有一个点就只给一个点，不补 0、不连假线。
 *
 * 面板跑不到真 DOM 里，fake 节点只给 charts.js 用到的那几个成员。
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chartLinePath,
  chartPick,
  chartScale,
  chartStack,
  chartTicks,
  mountColumnChart,
  mountLineChart,
  mountStackedBar,
} from '../src/ui/charts.js';

const SOURCE = readFileSync(new URL('../src/ui/charts.js', import.meta.url), 'utf8');

function fakeNode(tag = '') {
  const classes = new Set();
  const listeners = new Map();
  const attributes = new Map();
  const node = {
    tag,
    children: [],
    className: '',
    textContent: '',
    clientWidth: 0,
    offsetWidth: 0,
    style: {},
    attributes,
    classList: {
      add: (name) => classes.add(name),
      contains: (name) => classes.has(name),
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
    getBoundingClientRect: () => ({ left: 0, top: 0, width: node.clientWidth, height: 0 }),
  };
  return node;
}

const walk = (node, out = []) => {
  out.push(node);
  node.children.forEach((kid) => walk(kid, out));
  return out;
};
const findAll = (node, tag) => walk(node).filter((item) => item.tag === tag);
const classOf = (node) => `${node.className} ${node.getAttribute('class') ?? ''}`;
const byClass = (node, name) => walk(node).filter((item) => classOf(item).split(/\s+/).includes(name));
const textOf = (node) => [node.textContent, ...node.children.map(textOf)].filter(Boolean).join(' ');

function container(width = 360) {
  const node = fakeNode('div');
  node.clientWidth = width;
  return node;
}

/** 记下每个观察器，测试里手动触发一次宽度变化。 */
const observers = [];
class FakeResizeObserver {
  constructor(callback) {
    this.callback = callback;
    this.disconnected = false;
    observers.push(this);
  }

  observe() {}

  disconnect() {
    this.disconnected = true;
  }
}

function stubDom() {
  observers.length = 0;
  vi.stubGlobal('document', {
    createElement: (tag) => fakeNode(tag),
    createElementNS: (_namespace, tag) => fakeNode(tag),
  });
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
}

const days = (count) => Array.from({ length: count }, (_, index) => ({
  x: index,
  y: index % 3,
  label: `d${String(index + 1).padStart(2, '0')}`,
}));

describe('图表的坐标换算', () => {
  it('刻度落在整步上，上下都包住数据', () => {
    expect(chartTicks(0, 100, 4).ticks).toEqual([0, 25, 50, 75, 100]);
    expect(chartTicks(1180, 1305, 3).ticks).toEqual([1150, 1200, 1250, 1300, 1350]);
    expect(chartTicks(0, 1, 4).ticks).toEqual([0, 0.25, 0.5, 0.75, 1]);
    const single = chartTicks(1500, 1500, 3);
    expect(single.min).toBeLessThan(1500);
    expect(single.max).toBeGreaterThan(1500);
    expect(single.ticks).toContain(1500);
  });

  it('计数轴只出整数刻度，坏输入退回 0–1', () => {
    expect(chartTicks(0, 9, 3, { integer: true }).ticks).toEqual([0, 5, 10]);
    expect(chartTicks(0, 1, 3, { integer: true }).ticks).toEqual([0, 1]);
    expect(chartTicks(0, 100, 4, { integer: true }).ticks.every(Number.isInteger)).toBe(true);
    expect(chartTicks(Number.NaN, 5).ticks).toEqual([0, 1]);
  });

  it('线性映射按定义域摊开，定义域退化成一点就都落在起点', () => {
    expect(chartScale(0, 10, 0, 100)(5)).toBe(50);
    expect(chartScale(0, 10, 100, 0)(0)).toBe(100);
    expect(chartScale(3, 3, 10, 20)(3)).toBe(10);
  });

  it('横轴标签按像素抽稀，首尾一定在，相邻两个隔够距离', () => {
    expect(chartPick([], 68)).toEqual([]);
    expect(chartPick([0, 80, 160, 240, 320], 68)).toEqual([0, 1, 2, 3, 4]);
    expect(chartPick([0, 10, 20, 30, 40], 68)).toEqual([0, 4]);

    const positions = Array.from({ length: 30 }, (_, index) => index * 24);
    const picks = chartPick(positions, 68);
    expect(picks[0]).toBe(0);
    expect(picks[picks.length - 1]).toBe(29);
    expect([...picks].sort((a, b) => a - b)).toEqual(picks);
    // 按下标平均分会把某一格挤到只剩一格宽，标签就叠上了；这里逐对量间距。
    for (let index = 1; index < picks.length; index += 1) {
      expect(positions[picks[index]] - positions[picks[index - 1]]).toBeGreaterThanOrEqual(68);
    }
  });

  it('堆叠按顺序累计，全 0 时占比也是 0', () => {
    const parts = chartStack([
      { id: 'win', value: 11 },
      { id: 'draw', value: 4 },
      { id: 'loss', value: 6 },
    ]);
    expect(parts.map((part) => [part.id, part.start, part.end])).toEqual([
      ['win', 0, 11], ['draw', 11, 15], ['loss', 15, 21],
    ]);
    expect(parts[0].share).toBeCloseTo(11 / 21);
    expect(chartStack([{ id: 'a', value: 0 }, { id: 'b', value: -3 }, { id: 'c', value: Number.NaN }]))
      .toEqual([
        { id: 'a', value: 0, start: 0, end: 0, share: 0 },
        { id: 'b', value: 0, start: 0, end: 0, share: 0 },
        { id: 'c', value: 0, start: 0, end: 0, share: 0 },
      ]);
  });
});

describe('折线的路径', () => {
  it('两点连成线，单点画不出线', () => {
    expect(chartLinePath([{ x: 0, y: 0 }, { x: 10, y: 10 }])).toBe('M0,0 L10,10');
    expect(chartLinePath([{ x: 0, y: 0 }])).toBe(null);
    expect(chartLinePath([])).toBe(null);
  });

  it('没数据的那一格断开，不跨过去连一条假线', () => {
    const points = [
      { x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: null }, { x: 30, y: 5 }, { x: 40, y: 6 },
    ];
    expect(chartLinePath(points)).toBe('M0,0 L10,10 M30,5 L40,6');
    expect(chartLinePath([{ x: 0, y: 0 }, { x: 10, y: null }, { x: 20, y: 5 }])).toBe(null);
  });
});

describe('折线图', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const twoSeries = () => ({
    series: [
      { id: 'puzzle', label: '题库分', points: [{ x: 1, y: 1200, label: '12-01' }, { x: 2, y: 1240, label: '12-02' }] },
      { id: 'self', label: '自己填的', points: [{ x: 1, y: 1500, label: '12-01' }] },
    ],
    ariaLabel: '等级分走势',
  });

  it('两条线各画各的：一个点的那条只给点，不给线', () => {
    stubDom();
    const box = container();
    const handle = mountLineChart(box, twoSeries());
    expect(typeof handle.destroy).toBe('function');
    expect(box.classList.contains('chart')).toBe(true);

    const svg = findAll(box, 'svg')[0];
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('等级分走势');
    expect(svg.getAttribute('width')).toBe('360');

    const paths = findAll(box, 'path');
    expect(paths).toHaveLength(1);
    expect(classOf(paths[0])).toContain('chart-line-puzzle');
    expect(paths[0].getAttribute('d')).toMatch(/^M[\d.]+,[\d.]+ L[\d.]+,[\d.]+$/);

    // 两点那条给两个点，一个点那条给一个点。
    expect(findAll(box, 'circle')).toHaveLength(3);
    expect(findAll(box, 'circle').filter((dot) => classOf(dot).includes('chart-dot-self'))).toHaveLength(1);
  });

  it('多条线才出图例，名字交给界面去翻', () => {
    stubDom();
    const box = container();
    mountLineChart(box, twoSeries());
    const legend = byClass(box, 'chart-legend')[0];
    expect(legend).toBeTruthy();
    expect(byClass(box, 'chart-legend-item').map(textOf)).toEqual(['题库分', '自己填的']);
    expect(byClass(box, 'chart-swatch').map(classOf).join(' ')).toContain('chart-swatch-self');

    const single = container();
    mountLineChart(single, { series: [{ id: 'puzzle', label: '题库分', points: [{ x: 1, y: 1200 }, { x: 2, y: 1240 }] }] });
    expect(byClass(single, 'chart-legend')).toHaveLength(0);
  });

  it('没有任何能画的点就不画，容器保持原样', () => {
    stubDom();
    const box = container();
    expect(mountLineChart(box, { series: [{ id: 'puzzle', points: [{ x: 1, y: null }] }] })).toBe(null);
    expect(mountLineChart(box, { series: [] })).toBe(null);
    expect(box.children).toHaveLength(0);
    expect(box.classList.contains('chart')).toBe(false);
  });

  it('悬停报出那一格每条线的值，离开就收起', () => {
    stubDom();
    const box = container();
    mountLineChart(box, twoSeries());
    const svg = findAll(box, 'svg')[0];
    const tooltip = byClass(box, 'chart-tooltip')[0];
    const cursor = byClass(box, 'chart-cursor')[0];
    expect(tooltip.style.display).toBe('none');
    expect(cursor.getAttribute('opacity')).toBe('0');

    svg.emit('pointermove', { clientX: 0 });
    expect(tooltip.style.display).toBe('block');
    expect(tooltip.style.left).toBe('0px');
    expect(byClass(tooltip, 'chart-tooltip-head')[0].textContent).toBe('12-01');
    expect(byClass(tooltip, 'chart-tooltip-row').map(textOf)).toEqual(['题库分 1200', '自己填的 1500']);
    expect(cursor.getAttribute('opacity')).toBe('1');

    svg.emit('pointerleave');
    expect(tooltip.style.display).toBe('none');
    expect(cursor.getAttribute('opacity')).toBe('0');
  });

  it('窄屏按宽度抽稀横轴标签，不缩字号也不横滑', () => {
    stubDom();
    const narrow = container(200);
    mountLineChart(narrow, { series: [{ id: 'puzzle', points: days(30) }] });
    const axisTexts = findAll(narrow, 'text').filter((item) => item.textContent.startsWith('d'));
    const narrowLabels = axisTexts.map((item) => item.textContent);
    expect(narrowLabels).toHaveLength(3);
    expect(narrowLabels[0]).toBe('d01');
    expect(narrowLabels[narrowLabels.length - 1]).toBe('d30');
    // 首尾贴边对齐：第一个不往左伸到纵轴刻度上，最后一个不伸出图外。
    expect(axisTexts[0].getAttribute('text-anchor')).toBe('start');
    expect(axisTexts[axisTexts.length - 1].getAttribute('text-anchor')).toBe('end');
    // 字号是 1 个 SVG 单位 = 1 个像素画出来的，窄屏不缩。
    expect(findAll(narrow, 'svg')[0].getAttribute('viewBox')).toBe('0 0 200 170');

    const wide = container(900);
    mountLineChart(wide, { series: [{ id: 'puzzle', points: days(30) }] });
    const wideLabels = findAll(wide, 'text').map((item) => item.textContent).filter((text) => text.startsWith('d'));
    expect(wideLabels.length).toBeGreaterThan(narrowLabels.length);
  });

  it('宽度变了重画一次，destroy 清场并停掉观察器', () => {
    stubDom();
    const box = container(360);
    const handle = mountLineChart(box, twoSeries());
    expect(findAll(box, 'svg')[0].getAttribute('width')).toBe('360');

    box.clientWidth = 900;
    observers[0].callback();
    expect(findAll(box, 'svg')[0].getAttribute('width')).toBe('900');

    // 宽度没变就不必重画，第二次触发不该多出一张图。
    observers[0].callback();
    expect(findAll(box, 'svg')).toHaveLength(1);

    handle.destroy();
    expect(box.children).toHaveLength(0);
    expect(observers[0].disconnected).toBe(true);
  });

  it('计数轴只出整数刻度，两盘以内不出现「0.5 盘」', () => {
    stubDom();
    const series = [{
      id: 'games',
      points: [{ x: 0, y: 0, label: 'd01' }, { x: 1, y: 1, label: 'd02' }],
    }];
    const axisTexts = (box) => findAll(box, 'text').map((item) => item.textContent);

    const plain = container();
    mountLineChart(plain, { series });
    expect(axisTexts(plain)).toContain('0.5');

    const counted = container();
    mountLineChart(counted, { series, yInteger: true });
    const numbers = axisTexts(counted).filter((text) => /^-?\d/.test(text)).map(Number);
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers.every(Number.isInteger)).toBe(true);
    expect(axisTexts(counted)).not.toContain('0.5');
  });
});

describe('堆叠横条', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('每段按占比分宽，数字写在图例里', () => {
    stubDom();
    const box = container(360);
    const handle = mountStackedBar(box, {
      parts: [
        { id: 'win', label: '胜', value: 11 },
        { id: 'draw', label: '和', value: 4 },
        { id: 'loss', label: '负', value: 6 },
      ],
      ariaLabel: '战绩',
    });
    expect(typeof handle.destroy).toBe('function');
    const rects = findAll(box, 'rect');
    expect(rects).toHaveLength(4);
    expect(classOf(rects[0])).toContain('chart-track');
    expect(rects.slice(1).map((rect) => classOf(rect).trim())).toEqual([
      'chart-seg chart-seg-win',
      'chart-seg chart-seg-draw',
      'chart-seg chart-seg-loss',
    ]);
    expect(Number(rects[1].getAttribute('width'))).toBeCloseTo((11 / 21) * 360);
    expect(Number(rects[2].getAttribute('x'))).toBeCloseTo((11 / 21) * 360);
    expect(Number(rects[3].getAttribute('width'))).toBeCloseTo((6 / 21) * 360);
    expect(byClass(box, 'chart-legend-item').map(textOf)).toEqual(['胜 11', '和 4', '负 6']);
  });

  it('没有可分的东西就不画', () => {
    stubDom();
    const box = container();
    expect(mountStackedBar(box, { parts: [{ id: 'win', label: '胜', value: 0 }] })).toBe(null);
    expect(mountStackedBar(box, { parts: [] })).toBe(null);
    expect(box.children).toHaveLength(0);
  });
});

describe('柱状图', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('一格一根，刻度只出整数', () => {
    stubDom();
    const box = container(360);
    mountColumnChart(box, {
      points: [
        { x: 0, y: 3, label: '12-01' },
        { x: 1, y: 0, label: '12-02' },
        { x: 2, y: 5, label: '12-03' },
      ],
      ariaLabel: '每天下了几盘',
    });
    expect(findAll(box, 'rect')).toHaveLength(3);
    const numbers = findAll(box, 'text')
      .map((item) => item.textContent)
      .filter((text) => /^-?\d+$/.test(text))
      .map(Number);
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers.every(Number.isInteger)).toBe(true);
    // 没棋的那天也占一根，宽度跟别的一样。
    const widths = findAll(box, 'rect').map((rect) => rect.getAttribute('width'));
    expect(new Set(widths).size).toBe(1);
  });

  it('悬停报出那一天下了几盘', () => {
    stubDom();
    const box = container(360);
    mountColumnChart(box, {
      points: [
        { x: 0, y: 3, label: '12-01' },
        { x: 1, y: 0, label: '12-02' },
        { x: 2, y: 5, label: '12-03' },
      ],
    });
    const tooltip = byClass(box, 'chart-tooltip')[0];
    findAll(box, 'svg')[0].emit('pointermove', { clientX: 350 });
    expect(byClass(tooltip, 'chart-tooltip-head')[0].textContent).toBe('12-03');
    expect(textOf(tooltip)).toContain('5');
    findAll(box, 'svg')[0].emit('pointerleave');
    expect(tooltip.style.display).toBe('none');
  });

  it('没有点就不画', () => {
    stubDom();
    const box = container();
    expect(mountColumnChart(box, { points: [] })).toBe(null);
    expect(mountColumnChart(box, { points: [{ x: 1, y: null }] })).toBe(null);
    expect(box.children).toHaveLength(0);
  });
});

describe('图表的画法', () => {
  it('不碰 innerHTML，也不写 style 属性（线上 CSP 是 style-src self）', () => {
    expect(SOURCE).not.toMatch(/innerHTML/);
    expect(SOURCE).not.toMatch(/setAttribute\(\s*'style'/);
    expect(SOURCE).toMatch(/createElementNS/);
  });

  it('底色的 .chart-swatch 规则排在分色规则之前，色块才跟着堆叠条换色', () => {
    const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
    const base = css.indexOf('.chart-swatch {');
    expect(base).toBeGreaterThan(-1);
    for (const name of ['win', 'slot-0', 'other']) {
      expect(css.indexOf(`.chart-swatch-${name} {`)).toBeGreaterThan(base);
    }
  });
});
