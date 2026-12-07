/**
 * 战术资料库（见 src/ui/tacticsLibrary.js、v1/chess_tactics_*.php）。
 *
 * 它和棋谱库是两本账：棋谱库喂战绩统计，这里存的是「想练成的方向」。
 * 测试盯四样 —— 两行说明的数字没串位、存进/取出/删掉的请求形状、
 * 游客与换身份时不演假数据、这块的任何东西都不进统计。
 *
 * 面板跑不到真 DOM 里，fake 节点只给模块用到的那几个成员；id 名单现读
 * index.html，改了一边忘了另一边就直接红。
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage, translateText } from '../src/i18n.js';
import { problemText } from '../src/net/auth.js';
import { deleteTactic, getTactic, listTactics, saveTactic } from '../src/net/tacticsLibrary.js';
import {
  mountTacticsLibrary,
  tacticDraftSummary,
  tacticRowMeta,
  tacticStamp,
} from '../src/ui/tacticsLibrary.js';

const UI_SOURCE = readFileSync(new URL('../src/ui/tacticsLibrary.js', import.meta.url), 'utf8');
const MAIN_SOURCE = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const STATS_PANEL_SOURCE = readFileSync(new URL('../src/ui/statsPanel.js', import.meta.url), 'utf8');
const MARKUP = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const API = [
  resolve(process.cwd(), '../ichessgeek-api/v1'),
  resolve(process.cwd(), '../../ichessgeek-api/v1'),
  resolve(process.cwd(), '../../../ichessgeek-api/v1'),
].find((path) => existsSync(path));
const WORD = (name) => readFileSync(resolve(API, name), 'utf8');
const LIST_PHP = WORD('chess_tactics_list.php');
const STATS_PHP = WORD('chess_stats.php');
const STATS_CORE = WORD('chess_stats_core.php');

const at = new Date(2026, 11, 7, 21, 4).getTime();

/** 棋盘上按下【存战术】时抓的那一份：主线走在半路，一条支线。 */
const draftOf = (over = {}) => ({
  id: 'tabc123',
  kind: 'game',
  startFen: null,
  sans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'],
  variations: [{ branchIndex: 3, moves: ['d4', 'exd4'], children: [] }],
  opening: { eco: 'C50', name: '意大利开局' },
  addedAt: at,
  ...over,
});

/** 列表里的一行（形状照 chess_tactics_summary）。 */
const rowItem = (over = {}) => ({
  id: 'tlist1',
  title: '练反西西里',
  note: null,
  kind: 'game',
  opening: { eco: 'B50', name: '西西里防御' },
  plyCount: 12,
  branchCount: 3,
  addedAt: at,
  ...over,
});

describe('战术资料库的两行说明', () => {
  it('时间戳补零，年份不写进列表', () => {
    expect(tacticStamp(at)).toBe('12-07 21:04');
  });

  it('存盘摘要：主线手数、支线条数、开局名，按有的说', () => {
    expect(tacticDraftSummary(draftOf())).toBe('主线 6 手 · 支线 1 条 · 意大利开局');
    expect(tacticDraftSummary(draftOf({ variations: [], opening: null }))).toBe('主线 6 手');
    expect(tacticDraftSummary(draftOf({ kind: 'position', sans: [], variations: [], startFen: '8/8/8/8/8/8/8/K6k w - - 0 1' })))
      .toBe('一个局面，没有主线走法 · 意大利开局');
    expect(tacticDraftSummary(draftOf({ kind: 'position', sans: [], variations: [], opening: null })))
      .toBe('一个局面，没有主线走法');
  });

  it('列表行：开局带 ECO，局面行说「单个局面」，行尾是存档时间', () => {
    expect(tacticRowMeta(rowItem())).toBe('B50 西西里防御 · 主线 12 手 · 支线 3 条 · 12-07 21:04');
    expect(tacticRowMeta(rowItem({ opening: { eco: '', name: 'Italian Game' }, branchCount: 0 })))
      .toBe('Italian Game · 主线 12 手 · 12-07 21:04');
    expect(tacticRowMeta(rowItem({ kind: 'position', opening: null, plyCount: 0, branchCount: 0 })))
      .toBe('单个局面 · 12-07 21:04');
  });

  it('嵌套支线按条数都算上', () => {
    const nested = draftOf({
      variations: [
        { branchIndex: 3, moves: ['d4'], children: [{ branchIndex: 1, moves: ['exd4'], children: [] }] },
        { branchIndex: 5, moves: ['Qe7'], children: [] },
      ],
    });
    expect(tacticDraftSummary(nested)).toBe('主线 6 手 · 支线 3 条 · 意大利开局');
  });
});

describe('战术资料库的接线', () => {
  it('挂载点都在 index.html 里', () => {
    const ids = [...UI_SOURCE.matchAll(/\$\('([^']+)'\)/g)].map((match) => match[1]);
    expect(ids).toHaveLength(13);
    for (const id of ids) expect(MARKUP.includes(`id="${id}"`), id).toBe(true);
  });

  it('棋盘把快照、门禁和打开动作都交给它；AI军师开面板时让它同步', () => {
    expect(MAIN_SOURCE).toContain('mountTacticsLibrary({');
    expect(MAIN_SOURCE).toContain('snapshot: tacticDraftFromBoard');
    expect(MAIN_SOURCE).toContain('canSave: requirePlayAccess');
    expect(MAIN_SOURCE).toContain('onOpen: openTactic');
    expect(MAIN_SOURCE).toContain('onOpen: () => tacticsLibrary?.sync()');
    expect(MAIN_SOURCE).toContain('els.tacticSaveBtn.disabled');
    expect(STATS_PANEL_SOURCE).toContain('onOpen?.();');
  });

  it('列表接口两条路都交代 signedIn；战术留不进统计', () => {
    expect(LIST_PHP.match(/'signedIn' => /g)).toHaveLength(2);
    expect(STATS_PHP.includes('chess_tactics')).toBe(false);
    expect(STATS_CORE.includes('chess_tactics')).toBe(false);
  });

  it('四个请求的方法与地址都不串', async () => {
    const requests = [];
    const fetchImpl = async (url, init) => {
      requests.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ ok: true, items: [] }) };
    };
    await saveTactic({ id: 'x' }, { fetchImpl });
    await listTactics({ fetchImpl });
    await getTactic('t 1', { fetchImpl });
    await deleteTactic('t9', { fetchImpl });
    expect(requests.map((item) => [item.init.method, item.url])).toEqual([
      ['POST', '/api/v1/chess_tactics_save.php'],
      ['GET', '/api/v1/chess_tactics_list.php'],
      ['GET', '/api/v1/chess_tactics_get.php?id=t+1'],
      ['POST', '/api/v1/chess_tactics_delete.php'],
    ]);
    expect(JSON.parse(requests[0].init.body)).toEqual({ id: 'x' });
    expect(JSON.parse(requests[3].init.body)).toEqual({ id: 't9' });
  });

  it('保存等得比读接口久：读 20 秒到点，保存要到 45 秒', async () => {
    vi.useFakeTimers();
    try {
      const hang = (url, init) => new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      });
      const read = getTactic('t1', { fetchImpl: hang });
      await vi.advanceTimersByTimeAsync(20000);
      expect((await read).code).toBe('timeout');

      const save = saveTactic({ id: 'x' }, { fetchImpl: hang });
      let settledReply = null;
      save.then((reply) => { settledReply = reply; });
      await vi.advanceTimersByTimeAsync(20000);
      expect(settledReply).toBe(null);
      await vi.advanceTimersByTimeAsync(25000);
      expect((await save).code).toBe('timeout');
    } finally {
      vi.useRealTimers();
    }
  });
});

/** 只给 tacticsLibrary.js 用到的那些成员。 */
function fakeNode(name = '') {
  const classes = new Set();
  const listeners = new Map();
  const attributes = new Map();
  const node = {
    name,
    children: [],
    className: '',
    textContent: '',
    value: '',
    dataset: {},
    hidden: false,
    open: false,
    disabled: false,
    attributes,
    classList: {
      toggle: (className, on) => (on ? classes.add(className) : classes.delete(className)),
      add: (className) => classes.add(className),
      remove: (className) => classes.delete(className),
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
    showModal() {
      node.open = true;
    },
    close() {
      node.open = false;
      listeners.get('close')?.();
    },
    focus() {},
  };
  return node;
}

function textOf(node) {
  return [node.textContent, ...node.children.map(textOf)].filter(Boolean).join(' ');
}

/** 请求要跑过几层 await，把微任务队列抽干就够了。 */
const settled = async () => {
  for (let index = 0; index < 24; index += 1) await Promise.resolve();
};

let nodes;
let requests;
let toasts;
let confirms;
let openedItems;

/** 每个接口都有默认回复，用例只覆盖自己关心的那一条。 */
function mount(options = {}) {
  nodes = new Map();
  requests = [];
  toasts = [];
  confirms = [];
  openedItems = [];
  const replies = {
    list: options.listReply ?? { ok: true, signedIn: true, items: [rowItem()] },
    save: options.saveReply ?? { ok: true, item: rowItem() },
    get: options.getReply ?? { ok: true, item: { ...draftOf(), title: '练反西西里' } },
    delete: options.deleteReply ?? { ok: true },
  };
  const get = (id) => {
    if (!MARKUP.includes(`id="${id}"`)) throw new Error(`index.html has no id="${id}"`);
    if (!nodes.has(id)) nodes.set(id, fakeNode(id));
    return nodes.get(id);
  };
  vi.stubGlobal('document', {
    getElementById: get,
    createElement: (name) => fakeNode(name),
  });
  const answer = (reply) => ({
    ok: reply?.ok !== false,
    status: reply?.ok === false ? 400 : 200,
    json: async () => reply,
  });
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    if (url.includes('chess_tactics_list.php')) return answer(replies.list);
    if (url.includes('chess_tactics_save.php')) {
      if (options.saveTimesOut) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      return answer(replies.save);
    }
    if (url.includes('chess_tactics_get.php')) return answer(replies.get);
    if (url.includes('chess_tactics_delete.php')) return answer(replies.delete);
    return answer({ ok: true });
  };
  const playerDep = 'player' in options ? options.player : { id: 7 };
  return mountTacticsLibrary({
    showToast: (text) => toasts.push(text),
    askConfirm: (details, onConfirm) => confirms.push({ details, onConfirm }),
    snapshot: options.snapshot ?? (() => draftOf()),
    canSave: options.canSave ?? (() => true),
    onOpen: (item) => {
      openedItems.push(item);
      return options.onOpenResult ?? true;
    },
    player: () => (typeof playerDep === 'function' ? playerDep() : playerDep),
    fetchImpl,
  });
}

const listNode = () => nodes.get('tactics-lib-list');
const rows = () => listNode().children;
const rowButton = (index, action) => rows()[index].children[1].children
  .find((button) => button.dataset.action === action);
const dialog = () => nodes.get('tactic-save-dialog');
const statsOpen = (open = true) => {
  nodes.get('stats-dialog').open = open;
};
const listGets = () => requests.filter((item) => item.url.includes('chess_tactics_list.php'));

describe('战术资料库的列表与开合', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setLanguage('zh', { persist: false });
  });

  it('面板没开时不取列表，开了且登录着才取，行上带开局与时间', async () => {
    const lib = mount();
    lib.sync();
    expect(requests.length).toBe(0);
    expect(nodes.get('tactics-lib').classList.contains('hidden')).toBe(true);

    statsOpen();
    lib.sync();
    expect(nodes.get('tactics-lib').classList.contains('hidden')).toBe(false);
    expect(nodes.get('tactics-lib-status').textContent).toBe('正在取战术资料…');
    await settled();
    expect(listGets().length).toBe(1);
    expect(rows().length).toBe(1);
    expect(textOf(rows()[0])).toContain('练反西西里');
    expect(textOf(rows()[0])).toContain('B50 西西里防御 · 主线 12 手 · 支线 3 条');
    expect(listNode().classList.contains('hidden')).toBe(false);
    expect(nodes.get('tactics-lib-empty').classList.contains('hidden')).toBe(true);
  });

  it('登录着但一条都没有：摆空态那一句', async () => {
    const lib = mount({ listReply: { ok: true, signedIn: true, items: [] } });
    statsOpen();
    lib.sync();
    await settled();
    expect(rows().length).toBe(0);
    expect(listNode().classList.contains('hidden')).toBe(true);
    expect(nodes.get('tactics-lib-empty').classList.contains('hidden')).toBe(false);
  });

  it('游客会话回 signedIn:false：整块收起来，不演空列表', async () => {
    const lib = mount({ listReply: { ok: true, signedIn: false, items: [] } });
    statsOpen();
    lib.sync();
    await settled();
    expect(nodes.get('tactics-lib').classList.contains('hidden')).toBe(true);
    expect(nodes.get('tactics-lib-empty').classList.contains('hidden')).toBe(true);
    expect(nodes.get('tactics-lib-status').hidden).toBe(true);
  });

  it('没登录时不发请求，也不留上一个人的行', async () => {
    let player = { id: 7 };
    const lib = mount({ player: () => player });
    statsOpen();
    lib.sync();
    await settled();
    expect(rows().length).toBe(1);
    player = null;
    lib.sync();
    expect(rows().length).toBe(0);
    expect(nodes.get('tactics-lib').classList.contains('hidden')).toBe(true);
    expect(listGets().length).toBe(1);
  });

  it('取列表失败只说一句人话，不留半张表', async () => {
    const lib = mount({ listReply: { ok: false, code: 'service' } });
    statsOpen();
    lib.sync();
    await settled();
    expect(rows().length).toBe(0);
    expect(nodes.get('tactics-lib-status').hidden).toBe(false);
    expect(nodes.get('tactics-lib-status').textContent).toBe(problemText({ code: 'service' }));
  });
});

describe('存进战术资料库', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setLanguage('zh', { persist: false });
  });

  it('摘要与名字预填、空名字和超长都拦在本地、成功后发一条 save', async () => {
    mount();
    nodes.get('tactic-save-btn').emit('click');
    expect(dialog().open).toBe(true);
    expect(nodes.get('tactic-save-summary').textContent).toBe('主线 6 手 · 支线 1 条 · 意大利开局');
    expect(nodes.get('tactic-save-name').value).toBe('意大利开局');

    nodes.get('tactic-save-name').value = '   ';
    nodes.get('tactic-save-confirm').emit('click');
    await settled();
    expect(requests.length).toBe(0);
    expect(nodes.get('tactic-save-error').textContent).toBe('给这条战术起个名字。');

    nodes.get('tactic-save-name').value = 'x'.repeat(81);
    nodes.get('tactic-save-confirm').emit('click');
    await settled();
    expect(requests.length).toBe(0);
    expect(nodes.get('tactic-save-error').textContent).toBe('名字太长了，缩到 80 个字以内。');

    nodes.get('tactic-save-name').value = ' 练反西西里 ';
    nodes.get('tactic-save-note').value = 'x'.repeat(1001);
    nodes.get('tactic-save-confirm').emit('click');
    await settled();
    expect(requests.length).toBe(0);
    expect(nodes.get('tactic-save-error').textContent).toBe('说明太长了，缩到 1000 个字以内。');

    nodes.get('tactic-save-note').value = ' 记住 d5 的时间点 ';
    nodes.get('tactic-save-confirm').emit('click');
    await settled();
    expect(requests.length).toBe(1);
    expect(requests[0].url).toContain('chess_tactics_save.php');
    expect(JSON.parse(requests[0].init.body)).toMatchObject({
      id: 'tabc123',
      title: '练反西西里',
      note: '记住 d5 的时间点',
      kind: 'game',
      startFen: null,
      sans: draftOf().sans,
      variations: draftOf().variations,
      opening: { eco: 'C50', name: '意大利开局' },
    });
    expect(dialog().open).toBe(false);
    expect(toasts).toEqual(['已存进战术资料库。']);
  });

  it('说明留空就送 null；面板开着时存完立刻重取列表', async () => {
    const lib = mount();
    statsOpen();
    lib.sync();
    await settled();
    expect(listGets().length).toBe(1);

    nodes.get('tactic-save-btn').emit('click');
    nodes.get('tactic-save-name').value = '练反西西里';
    nodes.get('tactic-save-note').value = '   ';
    nodes.get('tactic-save-confirm').emit('click');
    await settled();
    const save = requests.find((item) => item.url.includes('chess_tactics_save.php'));
    expect(JSON.parse(save.init.body).note).toBe(null);
    expect(listGets().length).toBe(2);
  });

  it('存满了把服务器的原因说出来，对话框留着', async () => {
    mount({ saveReply: { ok: false, code: 'too_many_tactics' } });
    nodes.get('tactic-save-btn').emit('click');
    nodes.get('tactic-save-name').value = '练反西西里';
    nodes.get('tactic-save-confirm').emit('click');
    await settled();
    expect(nodes.get('tactic-save-error').textContent).toBe('战术资料库满了，先删掉一些再存。');
    expect(nodes.get('tactic-save-error').hidden).toBe(false);
    expect(dialog().open).toBe(true);
    expect(nodes.get('tactic-save-confirm').disabled).toBe(false);
  });

  it('保存到点没回话：按同一个 id 回去问一句，查到了就算存成功', async () => {
    mount({ saveTimesOut: true });
    nodes.get('tactic-save-btn').emit('click');
    nodes.get('tactic-save-name').value = '练反西西里';
    nodes.get('tactic-save-confirm').emit('click');
    await settled();
    const gets = requests.filter((item) => item.url.includes('chess_tactics_get.php'));
    expect(gets.length).toBe(1);
    expect(gets[0].url).toContain('id=tabc123');
    expect(nodes.get('tactic-save-error').hidden).toBe(true);
    expect(dialog().open).toBe(false);
    expect(toasts).toEqual(['已存进战术资料库。']);
  });

  it('保存到点没回话、回去问也没查到：对话框留着，说超时那句', async () => {
    mount({ saveTimesOut: true, getReply: { ok: false, code: 'no_such_tactic' } });
    nodes.get('tactic-save-btn').emit('click');
    nodes.get('tactic-save-name').value = '练反西西里';
    nodes.get('tactic-save-confirm').emit('click');
    await settled();
    expect(nodes.get('tactic-save-error').textContent).toBe(problemText({ code: 'timeout' }));
    expect(dialog().open).toBe(true);
    expect(nodes.get('tactic-save-confirm').disabled).toBe(false);
    expect(toasts).toEqual([]);
  });

  it('账号门禁拦下时不弹框、不先要快照；棋盘上没东西可存只提示一句', () => {
    let asked = 0;
    mount({
      canSave: () => false,
      snapshot: () => {
        asked += 1;
        return null;
      },
    });
    nodes.get('tactic-save-btn').emit('click');
    expect(dialog().open).toBe(false);
    expect(asked).toBe(0);
    expect(toasts).toEqual([]);

    mount({ snapshot: () => null });
    nodes.get('tactic-save-btn').emit('click');
    expect(dialog().open).toBe(false);
    expect(toasts).toEqual(['棋盘上还没有能存的走法或局面。']);
  });
});

describe('打开与删除战术资料', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setLanguage('zh', { persist: false });
  });

  const openList = async (options = {}) => {
    const lib = mount(options);
    statsOpen();
    lib.sync();
    await settled();
    return lib;
  };

  it('打开一条：先取全文再交给棋盘，成功后面板关掉', async () => {
    await openList();
    listNode().emit('click', { target: rowButton(0, 'open') });
    await settled();
    const gets = requests.filter((item) => item.url.includes('chess_tactics_get.php?id=tlist1'));
    expect(gets.length).toBe(1);
    expect(openedItems[0].title).toBe('练反西西里');
    expect(openedItems[0].sans).toEqual(draftOf().sans);
    expect(nodes.get('stats-dialog').open).toBe(false);
  });

  it('棋盘说这会儿开不了：按钮回来，面板不关', async () => {
    await openList({ onOpenResult: false });
    const button = rowButton(0, 'open');
    listNode().emit('click', { target: button });
    await settled();
    expect(openedItems.length).toBe(1);
    expect(button.disabled).toBe(false);
    expect(nodes.get('stats-dialog').open).toBe(true);
  });

  it('在别处删掉了：说一句，行也撤掉', async () => {
    await openList({ getReply: { ok: false, code: 'no_such_tactic' } });
    listNode().emit('click', { target: rowButton(0, 'open') });
    await settled();
    expect(rows().length).toBe(0);
    expect(nodes.get('tactics-lib-status').textContent)
      .toBe('没找到这条战术资料，可能已经在别处删掉了。');
  });

  it('删除先问一句，确认后才发 delete；删成功行就没了', async () => {
    await openList();
    listNode().emit('click', { target: rowButton(0, 'delete') });
    expect(confirms).toHaveLength(1);
    expect(confirms[0].details.title).toBe('删除这条战术资料？');
    expect(confirms[0].details.confirmLabel).toBe('删除');
    expect(requests.filter((item) => item.url.includes('chess_tactics_delete.php')).length).toBe(0);

    await confirms[0].onConfirm();
    await settled();
    const deletes = requests.filter((item) => item.url.includes('chess_tactics_delete.php'));
    expect(deletes.length).toBe(1);
    expect(JSON.parse(deletes[0].init.body)).toEqual({ id: 'tlist1' });
    expect(rows().length).toBe(0);
    expect(toasts).toEqual(['战术资料已删除。']);
  });

  it('删除失败行留着，把原因说出来', async () => {
    await openList({ deleteReply: { ok: false, code: 'service' } });
    listNode().emit('click', { target: rowButton(0, 'delete') });
    await confirms[0].onConfirm();
    await settled();
    expect(rows().length).toBe(1);
    expect(nodes.get('tactics-lib-status').textContent).toBe(problemText({ code: 'service' }));
  });
});

describe('英文界面', () => {
  afterEach(() => {
    // 先摘掉 mount 那个没有 documentElement 的假 document，再回中文。
    vi.unstubAllGlobals();
    setLanguage('zh', { persist: false });
  });

  it('这块的固定话与拼出来的两行都翻干净', () => {
    setLanguage('en', { persist: false });
    const fixed = [
      '存战术',
      '把这一局和试过的支线存进战术资料库（AI军师）',
      '战术资料库',
      '想练成的方向 —— 从任何局面存下来的主线与支线。它不进上面的战绩和准确率；在棋盘上复盘时点「存战术」就会到这里。',
      '还没有收进战术资料库的局面。',
      '存进战术资料库',
      '这里收的是目标方向 —— 想发展成什么样的攻防体系。它不进战绩，也不算准确率。',
      '名字',
      '想练什么（选填）',
      '正在取战术资料…',
      '棋盘上还没有能存的走法或局面。',
      '给这条战术起个名字。',
      '名字太长了，缩到 80 个字以内。',
      '说明太长了，缩到 1000 个字以内。',
      '已存进战术资料库。',
      '战术资料已删除。',
      '删除这条战术资料？',
      '从账号里删掉，别的设备上也看不到了；棋谱库里的对局不受影响。',
      '先关闭题库或等复盘算完，再打开战术资料。',
      '先离开在线对弈或课堂，再打开战术资料。',
      '这条战术资料无法按记录的起始局面重放。',
      '已打开战术资料，可以回看和试走支线。',
      '打开',
      '删除',
    ];
    for (const text of fixed) {
      expect(translateText(text), text).not.toMatch(/[\u3400-\u9fff]/);
    }
    for (const code of ['too_many_tactics', 'no_such_tactic']) {
      expect(translateText(problemText({ code })), code).not.toMatch(/[\u3400-\u9fff]/);
    }
    expect(translateText(tacticDraftSummary(draftOf())))
      .toBe('Main line 6 moves · 1 variation · Italian Game');
    expect(translateText(tacticDraftSummary(draftOf({ kind: 'position', sans: [], variations: [] }))))
      .toBe('A single position with no main-line moves · Italian Game');
    expect(translateText(tacticRowMeta(rowItem())))
      .toBe('B50 Sicilian Defense · Main line 12 moves · 3 variations · 12-07 21:04');
    expect(translateText('单个局面 · 12-07 21:04')).toBe('Single position · 12-07 21:04');
  });

  it('用户起的名字和说明不翻', async () => {
    setLanguage('en', { persist: false });
    const lib = mount({
      listReply: {
        ok: true,
        signedIn: true,
        items: [rowItem({ title: '我的反西西里计划', note: '记住 d5' })],
      },
    });
    statsOpen();
    lib.sync();
    await settled();
    const text = rows()[0].children[0];
    expect(text.children[0].textContent).toBe('我的反西西里计划');
    expect(text.children[0].getAttribute('data-i18n-skip')).toBe('');
    expect(text.children[2].textContent).toBe('记住 d5');
    expect(text.children[2].getAttribute('data-i18n-skip')).toBe('');
  });
});
