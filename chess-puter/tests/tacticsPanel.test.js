import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BASIC_PROBLEMS } from '../src/game/basicProblems.js';
import {
  getProgress, getProblemSet, getProblemSetNames, getTacticsProgress, recordAttempt,
  replaceTacticsProgress, saveProblemSet, saveReviewProblems, setTacticsPlayer,
} from '../src/game/tacticsStore.js';
import { mountTacticsPanel } from '../src/ui/tacticsPanel.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function fakeNode(name = '', text = '') {
  const classes = new Set();
  const listeners = new Map();
  const attributes = new Map();
  const node = {
    name,
    children: [],
    className: '',
    dataset: {},
    attributes,
    hidden: false,
    open: false,
    disabled: false,
    checked: false,
    value: '',
    style: {},
    _text: text,
    classList: {
      add: (value) => classes.add(value),
      toggle: (value, on) => (on ? classes.add(value) : classes.delete(value)),
      contains: (value) => classes.has(value),
    },
    setAttribute: (name, value) => attributes.set(name, String(value)),
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    emit(type, event = {}) {
      return listeners.get(type)?.(event);
    },
    append(...kids) {
      node.children.push(...kids);
    },
    appendChild(kid) {
      node.children.push(kid);
      return kid;
    },
    replaceChildren(...kids) {
      node.children.length = 0;
      node.children.push(...kids);
    },
    focus() {},
    select() {},
    setSelectionRange() {},
    remove() {
      node.removed = true;
    },
  };
  Object.defineProperty(node, 'textContent', {
    get: () => node._text,
    set: (value) => { node._text = String(value); },
  });
  Object.defineProperty(node, 'innerHTML', {
    get: () => '',
    set: (value) => {
      if (value === '') node.children.length = 0;
    },
  });
  Object.defineProperty(node, 'firstChild', {
    get: () => node.children[0] ?? null,
  });
  return node;
}

function findAll(node, predicate) {
  if (node.children.some((child) => !child)) {
    throw new Error(`Missing child under ${node.name}: ${JSON.stringify(node.children.map((child) => child?.name))}`);
  }
  return [node, ...node.children.flatMap((child) => findAll(child, predicate))]
    .filter(predicate);
}

function visibleProblemIds(container) {
  return findAll(container, (node) => Boolean(node.dataset?.problemId))
    .map((node) => node.dataset.problemId);
}

function enableMistakesFilter(container) {
  const boxes = findAll(container, (node) => node.name === 'input' && node.type === 'checkbox');
  const mistakes = boxes[2];
  mistakes.checked = true;
  mistakes.emit('change');
  return mistakes;
}

function reviewButton(container) {
  return findAll(container, (node) => node.className === 'btn btn-primary btn-sm tactics-review-btn')[0];
}

function mount({
  canManage = false, importContainer = null, problems = BASIC_PROBLEMS, onProgress = () => {},
  onSharedClose = () => {}, getPlayer = () => null, openAccount = () => {}, showToast = () => {}, fetchImpl, setFen,
} = {}) {
  const container = fakeNode('div');
  const importRoot = importContainer ?? fakeNode('div');
  const positions = [];
  vi.stubGlobal('document', {
    createElement: (name) => fakeNode(name),
    createTextNode: (text) => fakeNode('#text', text),
  });
  const panel = mountTacticsPanel(container, {
    canManage,
    importContainer: importRoot,
    problems,
    onProgress,
    onSharedClose,
    getPlayer,
    openAccount,
    showToast,
    fetchImpl,
    setFen: setFen ?? ((fen) => positions.push(fen)),
    getFen: () => START_FEN,
  });
  return { container, importContainer: importRoot, panel, positions };
}

beforeEach(() => {
  vi.unstubAllGlobals();
  const data = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  });
  setTacticsPlayer(null);
});

describe('账号切换', () => {
  it('明确区分游客本地进度与账号待同步进度', () => {
    const { container, panel } = mount();
    const line = findAll(container, (node) => node.className.startsWith('tactics-sync-state'))[0];
    expect(line.textContent).toBe('学习进度仅保存在本机');
    expect(line.attributes.get('aria-live')).toBe('polite');
    setTacticsPlayer(1);
    recordAttempt(BASIC_PROBLEMS[0].id, false);
    expect(line.textContent).toBe('有改动等待同步');
    expect(line.className).toContain('sync-pending');
    panel.destroy();
  });

  it('刷新后不显示上个账号的答题状态和题单', () => {
    setTacticsPlayer(1);
    recordAttempt(BASIC_PROBLEMS[0].id, false);
    saveProblemSet('A 的题单', BASIC_PROBLEMS);
    const { container, panel } = mount({ canManage: true });
    expect(findAll(container, (node) => node.textContent.startsWith('当前 '))[0].textContent).toContain('错题 1');

    setTacticsPlayer(2);
    panel.refresh();

    const stats = findAll(container, (node) => node.textContent.startsWith('当前 '))[0].textContent;
    expect(stats).toContain('错题 0');
    expect(findAll(container, (node) => node.textContent === 'A 的题单')).toHaveLength(0);
    expect(panel.getState()).toMatchObject({ status: 'idle', currentMoveIndex: 0 });
  });
});

describe('公开解题与教练管理', () => {
  it('公众可做题，导入和题目集管理默认隐藏', () => {
    const { container, importContainer, panel } = mount();
    const importSection = importContainer.children[0];
    const manage = findAll(container, (node) => node.className === 'tactics-more tactics-manage')[0];
    expect(panel.getState()).toMatchObject({ canManage: false, status: 'solving' });
    expect(panel.getState().problems).toHaveLength(BASIC_PROBLEMS.length);
    expect(importSection.hidden).toBe(true);
    expect(manage.hidden).toBe(true);
    expect(panel.checkMove('e2e4')).toBe(true);
    expect(panel.getState().status).toBe('correct');
  });

  it('导入区可挂到教练课件页签，并随教练资格隐藏', () => {
    const importContainer = fakeNode('div');
    const { container, panel } = mount({ canManage: true, importContainer });
    const importSection = importContainer.children[0];
    expect(container.children).toHaveLength(4);
    expect(importSection.className).toBe('tactics-more tactics-import');
    expect(importSection.hidden).toBe(false);
    expect(importSection.open).toBe(true);
    panel.setCanManage(false);
    expect(importSection.hidden).toBe(true);
    expect(importSection.open).toBe(false);
  });

  it('教练课件里导入题目后先选中题目，不谎称已摆上棋盘', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const { importContainer, panel, positions } = mount({ canManage: true, problems: [] });
    const textarea = findAll(importContainer, (node) => node.className === 'tactics-textarea')[0];
    const button = findAll(importContainer, (node) => node.textContent === '导入')[0];
    textarea.value = `fen: ${fen}\nsolution: Qxf7#\ndifficulty: 900`;
    button.emit('click');

    expect(panel.getState()).toMatchObject({ canManage: true, status: 'solving' });
    expect(panel.getState().problems).toHaveLength(1);
    expect(positions).toEqual([fen]);
    const result = findAll(importContainer, (node) => node.className.startsWith('tactics-import-result'))[0];
    expect(result.textContent).toBe('新增 1 道 · 重复 0 道 · 坏题 0 道');
  });

  it('资格变化只切换管理 UI，不重置当前题目', () => {
    const { container, importContainer, panel } = mount();
    panel.selectProblemById('basic-tactics-fork');
    panel.setCanManage(true);
    expect(importContainer.children[0].hidden).toBe(false);
    expect(importContainer.children[0].open).toBe(true);
    expect(panel.getState()).toMatchObject({ canManage: true, currentProblemId: 'basic-tactics-fork' });
    panel.setCanManage(false);
    expect(importContainer.children[0].hidden).toBe(true);
    expect(panel.getState().currentProblemId).toBe('basic-tactics-fork');
  });

  it('管理按钮被程序触发也不能越过当前权限', () => {
    saveProblemSet('不该加载', [{ id: 'other', fen: START_FEN, solution: ['d2d4'] }]);
    const { container, panel } = mount();
    const load = findAll(container, (node) => node.name === 'button' && node.textContent === '加载')[0];
    load.emit('click');
    expect(panel.getState().currentProblemId).toBe(BASIC_PROBLEMS[0].id);
  });

  it('内置题目参与翻译，用户导入题目保留原文', () => {
    const contentSelectors = ['tactics-hint', 'problem-id', 'problem-tags'];
    const contentChildren = (container) => contentSelectors.flatMap((className) =>
      findAll(container, (node) => node.className === className).flatMap((node) => node.children));

    const builtin = contentChildren(mount({ problems: [BASIC_PROBLEMS[0]] }).container);
    expect(builtin).toHaveLength(5);
    for (const child of builtin) {
      expect(child.name).toBe('#text');
      expect(child.attributes.has('data-i18n-skip')).toBe(false);
    }

    const imported = {
      id: 'imported',
      source: 'manual',
      title: '我的题目',
      prompt: '请找到最佳走法。',
      tags: ['我的标签'],
      fen: START_FEN,
      solution: ['e2e4'],
    };
    const custom = contentChildren(mount({ problems: [imported] }).container)
      .filter((child) => child.name === 'span');
    expect(custom).toHaveLength(4);
    for (const child of custom) {
      expect(child.attributes.get('data-i18n-skip')).toBe('');
    }
    expect(new Set(custom.map((child) => child.textContent)))
      .toEqual(new Set(['我的题目', '请找到最佳走法。', '我的标签']));
  });
});

describe('题单分享', () => {
  const problem = { id: 'shared-a', title: '分享题', fen: START_FEN, solution: ['e2e4'], difficulty: 1000 };

  function button(container, text) {
    return findAll(container, (node) => node.name === 'button' && node.textContent === text)[0];
  }

  function jsonReply(value, status = 200) {
    return new Response(JSON.stringify(value), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  it('接收分享题单后可直接练习、另存和关闭', () => {
    const showToast = vi.fn();
    const onSharedClose = vi.fn();
    const { container, panel, positions } = mount({ problems: [], showToast, onSharedClose });
    const sharedRoot = findAll(container, (node) => node.className === 'tactics-shared')[0];
    const courseware = { ownerId: 9, name: '基础训练', problemSet: { name: '基础训练', problems: [problem] } };

    expect(panel.openShared(courseware)).toBe(true);
    expect(sharedRoot.hidden).toBe(false);
    expect(panel.getState()).toMatchObject({ currentProblemId: problem.id, status: 'solving' });
    expect(positions).toEqual([START_FEN]);
    expect(panel.checkMove('e2e4')).toBe(true);

    button(container, '另存为我的题单').emit('click');
    expect(getProblemSetNames()).toEqual(['基础训练']);
    expect(getProblemSet('基础训练').problems).toEqual([problem]);
    expect(getProblemSet('基础训练')).not.toHaveProperty('shareToken');
    expect(showToast).toHaveBeenCalledWith('已另存为「基础训练」');

    button(container, '关闭分享题单').emit('click');
    expect(sharedRoot.hidden).toBe(true);
    expect(onSharedClose).toHaveBeenCalledTimes(1);
    expect(panel.openShared({ ...courseware, problemSet: { problems: [] } })).toBe(false);
    panel.destroy();
  });

  it('分享题单含坏 FEN 时整份拒绝，已打开的题单仍可继续使用', () => {
    const { container, panel } = mount({ problems: [] });
    const sharedRoot = findAll(container, (node) => node.className === 'tactics-shared')[0];
    const courseware = { ownerId: 9, name: '基础训练', problemSet: { problems: [problem] } };
    expect(panel.openShared(courseware)).toBe(true);
    const before = panel.getState();

    expect(panel.openShared({
      ...courseware,
      problemSet: { problems: [problem, { ...problem, id: 'broken', fen: 'not-a-fen' }] },
    })).toBe(false);
    expect(panel.openShared({
      ...courseware,
      problemSet: { problems: [{ ...problem, fen: '8/8/8/8/8/8/8/8 w - - 0 1' }] },
    })).toBe(false);
    expect(panel.getState()).toEqual(before);
    expect(sharedRoot.hidden).toBe(false);
    panel.closeShared();
    expect(sharedRoot.hidden).toBe(true);
    expect(panel.openShared(courseware)).toBe(true);
    button(container, '关闭分享题单').emit('click');
    expect(sharedRoot.hidden).toBe(true);
    panel.destroy();
  });

  it('摆棋盘异常只结束当前选题，不让面板失效', () => {
    let fail = true;
    const showToast = vi.fn();
    const { panel } = mount({
      problems: [problem],
      showToast,
      setFen: () => {
        if (fail) throw new Error('board unavailable');
      },
    });
    expect(panel.getState().status).toBe('idle');
    expect(showToast).toHaveBeenCalledWith('棋盘暂时没能摆好，请重试。');

    fail = false;
    panel.selectProblemById(problem.id);
    expect(panel.getState()).toMatchObject({ currentProblemId: problem.id, status: 'solving' });
    panel.destroy();
  });

  it('游客点发布先打开登录，不发出分享请求', async () => {
    saveProblemSet('基础训练', [problem]);
    const openAccount = vi.fn();
    const showToast = vi.fn();
    const fetchImpl = vi.fn();
    const { container, panel } = mount({
      canManage: false,
      getPlayer: () => null,
      openAccount,
      showToast,
      fetchImpl,
    });

    await button(container, '发布链接').emit('click');
    expect(openAccount).toHaveBeenCalledWith('signin');
    expect(showToast).toHaveBeenCalledWith('先登录再发布题单。');
    expect(fetchImpl).not.toHaveBeenCalled();
    panel.destroy();
  });

  it('剪贴板权限被拒时使用备用复制，并清理临时输入框', async () => {
    setTacticsPlayer(1);
    saveProblemSet('基础训练', [problem]);
    const snapshot = getTacticsProgress();
    snapshot.problemSets.基础训练.shareToken = 'a'.repeat(43);
    expect(replaceTacticsProgress(snapshot)).toBe(true);
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    vi.stubGlobal('location', { href: 'https://example.test/chess/?lang=zh' });
    const showToast = vi.fn();
    const { container, panel } = mount({
      canManage: true,
      problems: [problem],
      getPlayer: () => ({ id: 1 }),
      showToast,
    });
    document.body = fakeNode('body');
    document.execCommand = vi.fn(() => true);

    await button(container, '复制链接').emit('click');
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    expect(document.body.children[0].removed).toBe(true);
    expect(document.body.children[0].value).toContain(`courseware=1.${'a'.repeat(43)}`);
    expect(showToast).toHaveBeenLastCalledWith('题单链接已复制。');

    document.execCommand = vi.fn(() => false);
    await button(container, '复制链接').emit('click');
    expect(document.body.children[1].removed).toBe(true);
    expect(showToast).toHaveBeenLastCalledWith('复制没成功 —— 请选中链接手动复制。');
    panel.destroy();
  });

  it('教练可发布、复制、更换和撤销链接，旧链接随之失效', async () => {
    setTacticsPlayer(1);
    saveProblemSet('基础训练', [problem]);
    let server = getTacticsProgress();
    let revision = Math.max(
      server.sync.revision,
      ...Object.values(server.sync.records.problemSets),
    );
    server.sync.dirty = false;
    server.sync.revision = ++revision;
    const baseRevision = revision;
    const requests = [];
    const fetchImpl = vi.fn(async (url, init) => {
      requests.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      if (url.includes('chess_progress_save.php') || url.includes('chess_progress_get.php')) {
        return jsonReply({ ok: true, progress: server });
      }
      if (url.includes('chess_courseware_publish.php')) {
        const { action } = init.body ? JSON.parse(init.body) : {};
        if (action === 'revoke') delete server.problemSets.基础训练.shareToken;
        else server.problemSets.基础训练.shareToken = (action === 'publish' ? 'a' : 'b').repeat(43);
        server.sync.records.problemSets.基础训练 = ++revision;
        server.sync.revision = revision;
        server.sync.dirty = false;
        return jsonReply({ ok: true, progress: server });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('location', { href: 'https://example.test/chess/?lang=zh' });
    const showToast = vi.fn();
    const { container, panel } = mount({
      canManage: true,
      problems: [problem],
      getPlayer: () => ({ id: 1 }),
      showToast,
      fetchImpl,
    });

    await button(container, '发布链接').emit('click');
    expect(getProblemSet('基础训练').shareToken).toBe('a'.repeat(43));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(new URL(writeText.mock.calls[0][0]).searchParams.get('courseware'))
      .toBe(`1.${'a'.repeat(43)}`);

    await button(container, '更换链接').emit('click');
    expect(getProblemSet('基础训练').shareToken).toBe('b'.repeat(43));
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(new URL(writeText.mock.calls[1][0]).searchParams.get('courseware'))
      .toBe(`1.${'b'.repeat(43)}`);

    await button(container, '撤销').emit('click');
    expect(getProblemSet('基础训练')).not.toHaveProperty('shareToken');
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(button(container, '发布链接')).toBeDefined();
    expect(showToast).toHaveBeenLastCalledWith('分享已撤销，旧链接已失效。');

    const shares = requests.filter((request) => request.url.includes('chess_courseware_publish.php'));
    expect(shares.map((request) => request.body)).toEqual([
      { name: '基础训练', action: 'publish', revision: baseRevision },
      { name: '基础训练', action: 'rotate', revision: baseRevision + 1 },
      { name: '基础训练', action: 'revoke', revision: baseRevision + 2 },
    ]);
    expect(shares.every((request) => request.method === 'POST')).toBe(true);
    panel.destroy();
  });
});

describe('导入扩展界面', () => {
  const mateFen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4';

  function importControls(container) {
    const textarea = findAll(container, (node) => node.className === 'tactics-textarea')[0];
    const button = findAll(container, (node) => node.textContent === '导入')[0];
    const result = findAll(container, (node) => node.className.startsWith('tactics-import-result'))[0];
    return { textarea, button, result };
  }

  it('纯 FEN 自动变成待补解法的题块，不直接入题', () => {
    const { importContainer, panel } = mount({ canManage: true, problems: [] });
    const { textarea, button, result } = importControls(importContainer);
    textarea.value = mateFen;
    button.emit('click');
    expect(panel.getState().problems).toEqual([]);
    expect(textarea.value).toBe(`fen: ${mateFen}\nsolution: `);
    expect(result.textContent).toContain('请为每个局面补上 solution');

    textarea.value = `fen: ${mateFen}\nsolution: Qxf7#`;
    button.emit('click');
    expect(panel.getState().problems[0].solution).toEqual(['f3f7']);
  });

  it('多行纯 FEN 保留合法残局，并指出坏行', () => {
    const { importContainer, panel } = mount({ canManage: true, problems: [] });
    const { textarea, button, result } = importControls(importContainer);
    textarea.value = `${mateFen}\n8/8/8/8/8/8/8/8 w - - 0 1`;
    button.emit('click');
    expect(panel.getState().problems).toEqual([]);
    expect(textarea.value).toBe(`fen: ${mateFen}\nsolution: `);
    expect(result.textContent).toContain('第 2 行');
  });

  it('重复导入不改当前题，并分别报告重复和坏题', () => {
    const { importContainer, panel } = mount({ canManage: true, problems: [] });
    const { textarea, button, result } = importControls(importContainer);
    textarea.value = `fen: ${mateFen}\nsolution: Qxf7#`;
    button.emit('click');
    const id = panel.getState().currentProblemId;
    textarea.value = [
      `fen: ${mateFen}\nsolution: Qxf7#`,
      `fen: ${mateFen}\nsolution: Qh8#`,
    ].join('\n\n');
    button.emit('click');
    expect(panel.getState()).toMatchObject({ currentProblemId: id });
    expect(panel.getState().problems).toHaveLength(1);
    expect(result.textContent).toContain('新增 0 道 · 重复 1 道 · 坏题 1 道');
    expect(result.textContent).toContain('第 2 段');
  });

  it('Lichess CSV 导入后保留来源与许可证', () => {
    const { importContainer, panel } = mount({ canManage: true, problems: [] });
    const { textarea, button, result } = importControls(importContainer);
    textarea.value = `PuzzleId,FEN,Moves,Rating\nThemes\n1,${START_FEN.replace(' w ', ' b ')},e7e5 e2e4,1200,opening`;
    button.emit('click');
    expect(panel.getState().problems[0]).toMatchObject({ id: 'lichess-1', license: 'CC0-1.0', sourceName: 'Lichess Puzzle Database' });
    expect(result.textContent).toContain('新增 1 道');
  });

  it('已保存题单里的同题也算重复', () => {
    const custom = { id: 'custom', fen: START_FEN, solution: ['d2d4'] };
    saveProblemSet('旧题单', [custom]);
    const { importContainer, panel } = mount({ canManage: true, problems: [] });
    const { textarea, button, result } = importControls(importContainer);
    textarea.value = `fen: ${START_FEN}\nsolution: d2d4`;
    button.emit('click');
    expect(panel.getState().problems).toEqual([]);
    expect(result.textContent).toContain('重复 1 道');
  });
});

describe('教程推荐选题', () => {
  it('章节练习按推荐顺序切换，最后一题不会跳到其他章节', () => {
    const { container, panel } = mount();
    const ids = [
      'basic-pieces-pawn', 'basic-pieces-knight', 'basic-pieces-bishop',
      'basic-pieces-rook', 'basic-pieces-queen', 'basic-pieces-king',
    ];
    expect(panel.selectLesson(ids)).toBe(true);
    expect(panel.getState().problems.map((problem) => problem.id)).toEqual(ids);
    const next = findAll(container, (node) => node.name === 'button' && node.textContent === '下一题 →')[0];
    for (const id of ids.slice(1)) {
      next.emit('click');
      expect(panel.getState().currentProblemId).toBe(id);
    }
    expect(next.disabled).toBe(true);
  });

  it('推荐题清除筛选并按 ID 选中', () => {
    const { container, panel } = mount();
    const search = findAll(container, (node) => node.className === 'tactics-search')[0];
    search.value = '不会命中';
    search.emit('input');
    expect(panel.selectProblemById('basic-pieces-knight')).toBe(true);
    expect(search.value).toBe('');
    expect(panel.getState().currentProblemId).toBe('basic-pieces-knight');
    expect(findAll(container, (node) => node.dataset.problemId === 'basic-pieces-knight')).toHaveLength(1);
  });

  it('教练导入自定义题后，教程推荐仍能把基础题合并回来', () => {
    const custom = { id: 'custom', title: '自定义', fen: START_FEN, solution: ['d2d4'], difficulty: 1000 };
    const { panel } = mount({ canManage: true, problems: [custom] });
    expect(panel.selectProblemById('basic-rules-castle')).toBe(true);
    expect(panel.getState().currentProblemId).toBe('basic-rules-castle');
    expect(panel.getState().problems.some((problem) => problem.id === 'custom')).toBe(true);
  });
});

describe('复盘题', () => {
  const problem = {
    id: 'generated-review',
    source: 'review',
    title: '错着 · e4',
    prompt: '你走了 e4，找到更好的走法。',
    tags: ['复盘', '错着'],
    fen: START_FEN,
    solution: ['d2d4'],
    difficulty: 1000,
  };

  it('保存后进入完整题库，答错进入错题本和复习队列', () => {
    saveReviewProblems([problem]);
    const { container, panel } = mount({ problems: [] });
    panel.selectAll();
    expect(panel.getState().problems.some((item) => item.id === problem.id)).toBe(true);
    expect(panel.selectProblemById(problem.id)).toBe(true);

    expect(panel.checkMove('e2e4')).toBe(false);
    expect(getProgress(problem.id)).toMatchObject({ attempts: 1, solved: false });
    enableMistakesFilter(container);
    expect(visibleProblemIds(container)).toEqual([problem.id]);
    expect(reviewButton(container).textContent).toBe('复习错题 (1)');
  });

  it('切号后移除上一账号的复盘题，切回后恢复', () => {
    setTacticsPlayer(1);
    saveReviewProblems([problem]);
    const { panel } = mount({ problems: [problem] });
    expect(panel.getState().currentProblemId).toBe(problem.id);

    setTacticsPlayer(2);
    panel.refresh();
    expect(panel.getState().problems.some((item) => item.id === problem.id)).toBe(false);

    setTacticsPlayer(1);
    panel.refresh();
    expect(panel.getState().problems.some((item) => item.id === problem.id)).toBe(true);
  });

  it('复盘题内容交给界面翻译，不按用户导入内容保护', () => {
    const selectors = ['tactics-hint', 'problem-id', 'problem-tags'];
    const children = (container) => selectors.flatMap((className) =>
      findAll(container, (node) => node.className === className).flatMap((node) => node.children));
    const content = children(mount({ problems: [problem] }).container);
    expect(content.length).toBeGreaterThan(0);
    expect(content.every((child) => child.name === '#text')).toBe(true);
  });
});

describe('错题本', () => {
  it('只显示答错且尚未解决的题，并更新错题计数', () => {
    const wrong = BASIC_PROBLEMS[0];
    const solved = BASIC_PROBLEMS[1];
    recordAttempt(wrong.id, false);
    recordAttempt(solved.id, true);
    const { container } = mount();

    enableMistakesFilter(container);

    expect(visibleProblemIds(container)).toEqual([wrong.id]);
    const stats = findAll(container, (node) => node.className === 'tactics-stats-line')[0];
    expect(stats.textContent).toContain('错题 1');
  });

  it('错题解决后立即移出错题本，空列表给出说明', () => {
    const wrong = BASIC_PROBLEMS[0];
    recordAttempt(wrong.id, false);
    const { container, panel } = mount();
    enableMistakesFilter(container);

    expect(panel.checkMove('e2e4')).toBe(true);

    expect(visibleProblemIds(container)).toEqual([]);
    expect(getProgress(wrong.id)).toMatchObject({ attempts: 2, solved: true });
    expect(findAll(container, (node) =>
      node.textContent === '错题本是空的——答错且还没解决的题会出现在这里。')).toHaveLength(1);
  });

  it('错题本按答错次数降序，并显示每题错了几次', () => {
    const low = BASIC_PROBLEMS[0];
    const high = BASIC_PROBLEMS[1];
    recordAttempt(low.id, false);
    recordAttempt(high.id, false);
    recordAttempt(high.id, false);
    const { container } = mount();

    enableMistakesFilter(container);

    expect(visibleProblemIds(container)).toEqual([high.id, low.id]);
    const meta = findAll(container, (node) => node.className === 'problem-meta');
    expect(meta.some((node) => node.textContent.includes('错 2 次'))).toBe(true);
    expect(meta.some((node) => node.textContent.includes('错 1 次'))).toBe(true);
  });

  it('复习队列按错次进入，答对后移出并显示完成状态', () => {
    const problems = [
      { id: 'review-low', title: '低错次', fen: START_FEN, solution: ['e2e4'], difficulty: 1000 },
      { id: 'review-high', title: '高错次', fen: START_FEN, solution: ['d2d4'], difficulty: 1000 },
      { id: 'review-done', title: '已解决', fen: START_FEN, solution: ['g1f3'], difficulty: 1000 },
    ];
    recordAttempt('review-low', false);
    recordAttempt('review-high', false);
    recordAttempt('review-high', false);
    recordAttempt('review-done', true);
    const { container, panel } = mount({ problems });
    const start = reviewButton(container);

    expect(start.textContent).toBe('复习错题 (2)');
    start.emit('click');

    expect(panel.getState()).toMatchObject({
      reviewMode: true,
      currentProblemId: 'review-high',
      problems: [problems[1], problems[0]],
    });
    expect(findAll(container, (node) => node.className === 'tactics-counter')[0].textContent)
      .toContain('复习 1 / 2 · 剩 2 题');
    expect(panel.checkMove('d2d4')).toBe(true);
    expect(visibleProblemIds(container)).toEqual(['review-low']);

    const next = findAll(container, (node) => node.name === 'button' && node.textContent === '下一题 →')[0];
    next.emit('click');
    expect(panel.checkMove('e2e4')).toBe(true);
    expect(visibleProblemIds(container)).toEqual([]);
    expect(findAll(container, (node) => node.textContent === '复习完成，错题本已清空。')).toHaveLength(1);
    expect(start.textContent).toBe('退出复习');

    start.emit('click');
    expect(panel.getState().reviewMode).toBe(false);
    expect(panel.getState().currentProblemId).toBe('review-low');
  });

  it('复习中再次答错会按最新错次重新排序', () => {
    localStorage.setItem('chess-tactics-store:guest', JSON.stringify({
      favorites: [],
      progress: {
        low: { attempts: 1, solved: false, lastAttempt: 1 },
        high: { attempts: 2, solved: false, lastAttempt: 2 },
      },
      problemSets: {},
      userRating: 1000,
      readTopics: [],
    }));
    const problems = [
      { id: 'low', fen: START_FEN, solution: ['e2e4'], difficulty: 1000 },
      { id: 'high', fen: START_FEN, solution: ['d2d4'], difficulty: 1000 },
    ];
    const { container, panel } = mount({ problems });
    reviewButton(container).emit('click');
    const next = findAll(container, (node) => node.name === 'button' && node.textContent === '下一题 →')[0];
    next.emit('click');

    expect(panel.checkMove('d2d4')).toBe(false);

    expect(panel.getState().problems.map((problem) => problem.id)).toEqual(['low', 'high']);
    expect(panel.getState().currentProblemId).toBe('low');
  });

  it('教程推荐选题会清除错题本筛选', () => {
    const { container, panel } = mount();
    const mistakes = enableMistakesFilter(container);

    expect(panel.selectProblemById('basic-pieces-knight')).toBe(true);
    expect(mistakes.checked).toBe(false);
    expect(visibleProblemIds(container)).toHaveLength(BASIC_PROBLEMS.length);
  });
});

describe('逐手判题', () => {
  it('错着不推进解法，随后可直接重试正确走法', () => {
    const { panel } = mount();
    expect(panel.checkMove('d2d4')).toBe(false);
    expect(panel.getState()).toMatchObject({ status: 'incorrect', currentMoveIndex: 0 });
    expect(panel.checkMove('e2e4')).toBe(true);
    expect(panel.getState().status).toBe('correct');
  });

  it('进度回调只在答错或整题解答完成后触发', () => {
    const problem = {
      id: 'multi-progress',
      title: '连续走子',
      fen: START_FEN,
      solution: ['e2e4', 'e7e5', 'g1f3'],
      difficulty: 1000,
    };
    const onProgress = vi.fn();
    const { panel } = mount({ problems: [problem], onProgress });
    expect(panel.checkMove('e2e4')).toBe(true);
    expect(onProgress).not.toHaveBeenCalled();
    expect(panel.checkMove('d2d4')).toBe(false);
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(panel.checkMove('e7e5')).toBe(true);
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(panel.checkMove('g1f3')).toBe(true);
    expect(onProgress).toHaveBeenCalledTimes(2);
  });

  it('多手解法由做题者走完双方回合，最后才记为解决', () => {
    const problem = {
      id: 'multi',
      title: '连续走子',
      fen: START_FEN,
      solution: ['e2e4', 'e7e5', 'g1f3'],
      difficulty: 1000,
    };
    const { panel } = mount({ problems: [problem] });
    expect(panel.checkMove('e2e4')).toBe(true);
    expect(panel.getState()).toMatchObject({ status: 'solving', currentMoveIndex: 1 });
    expect(panel.checkMove('e7e5')).toBe(true);
    expect(panel.getState()).toMatchObject({ status: 'solving', currentMoveIndex: 2 });
    expect(panel.checkMove('g1f3')).toBe(true);
    expect(panel.getState()).toMatchObject({ status: 'correct', currentMoveIndex: 3 });
    expect(getProgress('multi')).toMatchObject({ attempts: 1, solved: true });
  });
});
