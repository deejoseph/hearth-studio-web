import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Chess } from '../src/engine/chess.js';
import {
  ClassSession,
  classAdoptions,
  classAskState,
  classBranchLabel,
} from '../src/net/classroom.js';
import {
  appendToBranch,
  branchAt,
  clearBranches,
  creditBranch,
  existingMoveAt,
  findBranch,
  getActiveBranch,
  getBranches,
  getNode,
  isViewingBranch,
  promoteBranch,
  pruneBranches,
  restoreBranches,
  setActiveBranch,
} from '../src/game/variations.js';

const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const classCallSource = source.match(/async function classCall\(what\) \{[\s\S]*?\n\}/)?.[0];
const clearAnnotationToolSource = source.match(/function clearAnnotationTool\(\) \{[\s\S]*?\n\}/)?.[0];
const approveStudentSource = source.match(/async function approveStudent\(playerId, approve\) \{[\s\S]*?\n\}/)?.[0];
const rebuildClassSource = source.match(/function rebuildClass\(cls\) \{[\s\S]*?\n\}/)?.[0];
const setToolSource = readFileSync(new URL('../src/ui/annotations.js', import.meta.url), 'utf8')
  .match(/  setTool\(tool\) \{[\s\S]*?\n  \}/)?.[0];

function functionSource(name) {
  const match = source.match(new RegExp(`(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`));
  if (!match) throw new Error(`main.js 里找不到回归测试所需函数：${name}`);
  return match[0];
}

const branchingEnabledSource = functionSource('branchingEnabled');
const describeEndSource = functionSource('describeEnd');
const bottomColorSource = functionSource('bottomColor');
const setViewColorSource = functionSource('setViewColor');
const canUndoSource = functionSource('canUndo');
const newGameSource = functionSource('newGame');
const undoTurnSource = functionSource('undoTurn');
const enterBranchSource = functionSource('enterBranch');
const recordBranchMoveSource = functionSource('recordBranchMove');
const applyClassBranchSource = functionSource('applyClassBranch');
const applyClassUndoSource = functionSource('applyClassUndo');
const applyClassResetSource = functionSource('applyClassReset');
const clampReviewSource = functionSource('clampReview');
const attemptMoveSource = functionSource('attemptMove');
const handleClassSnapshotSource = functionSource('handleClassSnapshot');
const sendClassBranchSource = functionSource('sendClassBranch');
const requestClassNewGameSource = functionSource('requestClassNewGame');
const recordAnswerLineSource = functionSource('recordAnswerLine');
const replayMainLineSource = functionSource('replayMainLine');
const applyClassPromoteSource = functionSource('applyClassPromote');
const branchKeySource = functionSource('branchKey');
const classLineCreditsSource = functionSource('classLineCredits');
const followClassAskSource = functionSource('followClassAsk');
const releaseClassAskViewSource = functionSource('releaseClassAskView');
const applyClassEventsSource = functionSource('applyClassEvents');
const classNarrationSource = `${functionSource('syncClassNarration')}
       ${functionSource('resetClassNarration')}`;
// rebuildClass 现在要从事件表里重读"问到哪一步、谁的答案被采纳了"，测试给一份最小状态。
const classNarrationState = `let classAskLive = null;
       let classAdopted = new Map();
       let classSentAnswer = null;`;

if (!classCallSource || !clearAnnotationToolSource || !approveStudentSource || !rebuildClassSource || !setToolSource) {
  throw new Error('main.js 或 annotations.js 里找不到课堂回归测试所需函数');
}

beforeEach(() => clearBranches());

function makeHarness() {
  const busyDuringRepaint = [];
  const undoStates = [];
  const harness = new Function(
    'busyDuringRepaint', 'undoStates',
    `let classRequestOut = false;
     const els = { undoBtn: { disabled: true } };
     const canUndo = () => !classRequestOut;
     const updateModeUi = () => busyDuringRepaint.push(classRequestOut);
     const simulateRepaint = () => {
       els.undoBtn.disabled = !canUndo();
       undoStates.push(els.undoBtn.disabled);
     };
     ${classCallSource}
     return {
       classCall,
       updateModeUi,
       simulateRepaint,
       undoDisabled: () => els.undoBtn.disabled,
     };`,
  )(busyDuringRepaint, undoStates);
  return { ...harness, busyDuringRepaint, undoStates };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('课堂请求结束后的界面刷新', () => {
  it('快照在请求期间禁用按钮，请求结束后立即重新启用', async () => {
    const harness = makeHarness();
    const answer = deferred();
    const call = harness.classCall(async () => {
      harness.updateModeUi();
      harness.simulateRepaint();
      await answer.promise;
      harness.updateModeUi();
      harness.simulateRepaint();
      return 'ok';
    });
    expect(harness.busyDuringRepaint).toEqual([true]);
    expect(harness.undoStates).toEqual([true]);
    answer.resolve('ok');
    await expect(call).resolves.toBe('ok');
    expect(harness.busyDuringRepaint).toEqual([true, true, false]);
    expect(harness.undoStates).toEqual([true, true]);
    expect(harness.undoDisabled()).toBe(false);
  });

  it('请求失败也要刷新，不能把禁用状态留在屏幕上', async () => {
    const harness = makeHarness();
    const answer = deferred();
    const call = harness.classCall(() => answer.promise);
    answer.reject(new Error('network'));
    await expect(call).rejects.toThrow('network');
    expect(harness.busyDuringRepaint.at(-1)).toBe(false);
  });

  it('每次轮询都先禁用、结束后再恢复', async () => {
    const harness = makeHarness();
    for (let i = 0; i < 3; i++) {
      const answer = deferred();
      const call = harness.classCall(() => {
        harness.updateModeUi();
        return answer.promise;
      });
      answer.resolve();
      await call;
    }
    expect(harness.busyDuringRepaint).toEqual([true, false, true, false, true, false]);
  });
});

describe('课堂棋盘操作', () => {
  it('离开或进入课堂时收起画笔，并清除所有画笔按钮的选中态', () => {
    const tools = [];
    const pressed = [];
    const toolbar = {
      querySelectorAll: () => ['arrow', 'erase', 'square'].map((tool) => ({
        setAttribute: (name, value) => pressed.push([tool, name, value]),
      })),
    };
    const { clearAnnotationTool } = new Function(
      'annotationOverlay', 'els',
      `${clearAnnotationToolSource}
       return { clearAnnotationTool };`,
    )({ setTool: (tool) => tools.push(tool) }, { annotationToolbar: toolbar });

    clearAnnotationTool();
    expect(tools).toEqual([null]);
    expect(pressed).toEqual([
      ['arrow', 'aria-pressed', 'false'],
      ['erase', 'aria-pressed', 'false'],
      ['square', 'aria-pressed', 'false'],
    ]);
  });

  it('切换或收起画笔时取消未完成的临时箭头', () => {
    const setTool = new Function(`return function ${setToolSource};`)();
    const overlay = {
      activeTool: 'arrow',
      _arrowStart: 'e2',
      _tempArrow: { remove: () => { overlay.removed = true; } },
    };
    setTool.call(overlay, null);
    expect(overlay).toMatchObject({ activeTool: null, _arrowStart: null, _tempArrow: null, removed: true });
  });

  it('老师批准按钮调用 approveMove，并把批准或收回准确传给课堂会话', async () => {
    const calls = [];
    const { approveStudent } = new Function(
      'calls',
      `let classUiState = 'teaching';
       const classSession = { code: '1993', approveMove: (...args) => calls.push(args) };
       const classCall = (ask) => ask();
       ${approveStudentSource}
       return { approveStudent };`,
    )(calls);

    await approveStudent(2, true);
    await approveStudent(2, false);
    expect(calls).toEqual([[2, true], [2, false]]);
  });

  it('中途加入时按事件发生时的局面恢复标注，跳过举手和批准事件', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const afterE4Fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    const beforeMove = [{ type: 'square', square: 'e2', color: '#ffeb3b' }];
    const afterMove = [{ type: 'arrow', from: 'e7', to: 'e5', color: '#2196f3' }];
    const events = [
      { seq: 1, type: 'annotation', data: { annotations: beforeMove } },
      { seq: 2, type: 'hand', data: { hand: 'raised' } },
      { seq: 3, type: 'approve', data: { hand: 'approved' } },
      { seq: 4, type: 'move', data: { san: 'e4' } },
      { seq: 5, type: 'annotation', data: { annotations: afterMove } },
    ];
    const applied = [];
    let fen = startFen;
    const harness = new Function(
      'events', 'applied',
      `let classAppliedSeq = 0;
       let classSentSan = 'e4';
       let classAdoptLedger = new Map();
       let clamped = 0;
       const fenCore = (value) => value.split(' ')[0];
       const game = {
         fen: () => fen,
         move: (san) => {
           if (san !== 'e4') return null;
           fen = '${afterE4Fen}';
           return {};
         },
       };
       const annotationOverlay = { applyRemote: (at, list) => applied.push([at, list]) };
       const classSession = { events, seqSeen: () => events.length, ask: null, adoptions: new Map() };
       const resetBoard = () => { fen = '${startFen}'; };
       const loadBoard = () => { throw new Error('合法走法不需要直接载入终局'); };
       const clampReview = () => { clamped++; };
       const isViewingBranch = () => false;
       ${classNarrationState}
       ${classNarrationSource}
       ${rebuildClassSource}
       return {
         rebuildClass,
         getAppliedSeq: () => classAppliedSeq,
         getSentSan: () => classSentSan,
         getClamped: () => clamped,
         getFen: () => fen,
       };`,
    )(events, applied);

    harness.rebuildClass({ fen: afterE4Fen });
    expect(applied).toEqual([[startFen, beforeMove], [afterE4Fen, afterMove]]);
    expect(harness.getFen()).toBe(afterE4Fen);
    expect(harness.getAppliedSeq()).toBe(5);
    expect(harness.getSentSan()).toBeNull();
    expect(harness.getClamped()).toBe(1);
  });
});

function makeClassReplayHarness(moves = ['e4', 'e5', 'Nf3'], events = []) {
  const game = new Chess();
  for (const san of moves) game.move(san);
  const state = { dialogs: 0, renders: 0, toasts: [] };
  // 提问与署名从事件表里现读，和 ClassSession 的 getter 同一份算法 —— 测试不另存状态。
  const classSession = {
    events,
    seqSeen: () => events.at(-1)?.seq ?? 0,
    isTeacher: false,
    handRequired: true,
    get ask() { return classAskState(events); },
    get adoptions() { return classAdoptions(events); },
  };
  return new Function(
    'game', 'classSession', 'state', 'branchAt', 'appendToBranch', 'existingMoveAt',
    'findBranch', 'getActiveBranch', 'getNode', 'setActiveBranch', 'clearBranches',
    'isViewingBranch', 'getBranches', 'creditBranch', 'classBranchLabel',
    'promoteBranch', 'restoreBranches', 'pruneBranches',
    `let reviewIndex = null;
     let classEndShown = true;
     let announcedPlies = 9;
     let manualEnd = { kind: 'loss' };
     let classAppliedSeq = 0;
     let classSentSan = null;
     let classSentBranch = null;
     let classAdoptLedger = new Map();
     let gameOverTimer = 0;
     let gameOrigin = '';
     const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
     const mode = 'class';
     const clearReview = () => { reviewIndex = null; };
     const resetBoard = () => { game.reset(); gameOrigin = START_FEN; clearReview(); clearBranches(); };
     const loadBoard = (fen) => { game.load(fen); gameOrigin = fen; clearReview(); clearBranches(); };
     const undoPly = () => game.undo();
     const resetTracking = () => {};
     const clearTimeout = () => {};
     const closeDialogs = () => { state.dialogs++; };
     const clearSelection = () => {};
     const renderAll = () => { state.renders++; };
     const els = { srStatus: { textContent: '' } };
     const track = () => {};
     const announceReview = () => {};
     const showToast = (text) => state.toasts.push(text);
     const boardView = { cancelDrag: () => {} };
     const annotationOverlay = { applyRemote: () => {} };
     const trackGameStart = () => {};
     const fenCore = (fen) => fen.split(' ')[0];
     const mainSans = () => game.history().map((move) => move.san);
     const viewPlies = () => reviewIndex === null ? game.history().length : reviewIndex;
     ${classNarrationState}
     ${recordAnswerLineSource}
     ${classNarrationSource}
     ${clampReviewSource}
     ${replayMainLineSource}
     ${applyClassPromoteSource}
     ${branchKeySource}
     ${enterBranchSource}
     ${recordBranchMoveSource}
     ${followClassAskSource}
     ${releaseClassAskViewSource}
     ${applyClassBranchSource}
     ${applyClassUndoSource}
     ${applyClassResetSource}
     ${rebuildClassSource}
     ${applyClassEventsSource}
     return {
       applyClassBranch,
       applyClassUndo,
       applyClassReset,
       applyClassPromote,
       applyClassEvents,
       rebuildClass,
       state,
       getReviewIndex: () => reviewIndex,
       getEndShown: () => classEndShown,
       getAnnounced: () => announcedPlies,
       getManualEnd: () => manualEnd,
       getAppliedSeq: () => classAppliedSeq,
       getAskLive: () => classAskLive,
       getAdopted: () => classAdopted,
       getLedger: () => classAdoptLedger,
       getSentAnswer: () => classSentAnswer,
       getSentBranch: () => classSentBranch,
       setPendingAnswer: (data) => { classSentAnswer = branchKey(data); },
       setStatus: () => els.srStatus.textContent,
       history: () => game.history().map((move) => move.san),
     };`,
  )(
    game, classSession, state, branchAt, appendToBranch, existingMoveAt,
    findBranch, getActiveBranch, getNode, setActiveBranch, clearBranches,
    isViewingBranch, getBranches, creditBranch, classBranchLabel,
    promoteBranch, restoreBranches, pruneBranches,
  );
}

describe('讲解与课堂的支线权限', () => {
  it('讲解和课堂不开分析也能分支，电脑和在线仍受分析开关控制', () => {
    const enabled = new Function(
      'mode', 'tacticsMode', 'analyzing',
      `${branchingEnabledSource}\nreturn branchingEnabled();`,
    );
    expect(enabled('local', false, false)).toBe(true);
    expect(enabled('class', false, false)).toBe(true);
    expect(enabled('computer', false, false)).toBe(false);
    expect(enabled('online', false, false)).toBe(false);
    expect(enabled('computer', false, true)).toBe(true);
    expect(enabled('online', false, true)).toBe(true);
    expect(enabled('local', true, false)).toBe(false);
    expect(enabled('local', true, true)).toBe(true);
  });

  it('课堂换黑白视角只翻棋盘，不改变走棋方', () => {
    const orientations = [];
    const harness = new Function(
      'boardView', 'els',
      `let mode = 'class';
       let viewColor = 'w';
       const tacticsMode = false;
       const tacticsViewColor = 'w';
       const myColor = 'b';
       const renderAll = () => {};
       const colorName = (color) => color === 'w' ? '白方' : '黑方';
       ${bottomColorSource}
       ${setViewColorSource}
       return {
         bottomColor,
         setViewColor,
         getViewColor: () => viewColor,
       };`,
    )(
      { setOrientation: (color) => orientations.push(color) },
      { srStatus: { textContent: '' } },
    );
    expect(harness.bottomColor()).toBe('w');
    harness.setViewColor('b');
    expect(harness.bottomColor()).toBe('b');
    expect(harness.getViewColor()).toBe('b');
    expect(orientations).toEqual(['b']);
  });

  it('课堂悔棋只在老师且主线非空、没有请求在飞时可用', () => {
    const canUndoFor = new Function(
      'isTeacher', 'requestOut', 'historyLength', 'reviewingNow',
      `const mode = 'class';
       const archiveContext = null;
       const tacticsMode = false;
       const classUiState = 'teaching';
       const classSession = { isTeacher };
       const classRequestOut = requestOut;
       const classSentSan = null;
       const game = { history: () => Array(historyLength) };
       const reviewing = () => reviewingNow;
       ${canUndoSource}
       return canUndo();`,
    );
    expect(canUndoFor(true, false, 2, false)).toBe(true);
    expect(canUndoFor(false, false, 2, false)).toBe(false);
    expect(canUndoFor(true, true, 2, false)).toBe(false);
    expect(canUndoFor(true, false, 0, false)).toBe(false);
    expect(canUndoFor(true, false, 2, true)).toBe(false);
  });

  it('只有老师能向服务端创建课堂支线', async () => {
    const calls = [];
    const harness = new Function(
      'calls',
      `let classRequestOut = false;
       let classSentBranch = null;
       const classSession = {
         isTeacher: false,
         code: '1234',
         cls: null,
         control: (...args) => { calls.push(args); return { ok: true }; },
       };
       const branchKey = (data) => JSON.stringify(data);
       const classCall = (ask) => ask();
       const rebuildClass = () => {};
       const renderAll = () => {};
       ${sendClassBranchSource}
       return {
         sendClassBranch,
         becomeTeacher: () => { classSession.isTeacher = true; },
         getSentBranch: () => classSentBranch,
       };`,
    )(calls);
    const data = { path: [], ply: 1, san: 'Nc3' };
    await harness.sendClassBranch(data);
    expect(calls).toHaveLength(0);
    harness.becomeTeacher();
    await harness.sendClassBranch(data);
    expect(calls).toHaveLength(1);
    expect(harness.getSentBranch()).toBe(JSON.stringify(data));
  });

  it.each([{ ok: false }, new Error('network')])(
    '支线请求失败时撤掉乐观更新：%s',
    async (failure) => {
      let rebuilt = 0;
      const harness = new Function(
        'failure', 'onRebuild',
        `let classRequestOut = false;
         let classSentBranch = null;
         const classSession = {
           isTeacher: true,
           code: '1234',
           cls: {},
           control: () => failure instanceof Error ? (() => { throw failure; })() : failure,
         };
         const branchKey = (data) => JSON.stringify(data);
         const classCall = (ask) => ask();
         const rebuildClass = () => onRebuild();
         const renderAll = () => {};
         ${sendClassBranchSource}
         return { sendClassBranch, getSentBranch: () => classSentBranch };`,
      )(failure, () => rebuilt++);
      await harness.sendClassBranch({ path: [], ply: 1, san: 'Nc3' });
      expect(rebuilt).toBe(1);
      expect(harness.getSentBranch()).toBeNull();
    },
  );
});

describe('课堂悔棋、支线与重放', () => {
  it('重复走已有主线或支线只导航，不生成新的课堂事件', () => {
    const game = new Chess();
    game.move('e4');
    game.move('e5');
    const harness = new Function(
      'game', 'branchAt', 'appendToBranch', 'existingMoveAt', 'findBranch',
      'getActiveBranch', 'getNode', 'setActiveBranch',
      `const mode = 'class';
       let reviewIndex = 1;
       const viewPlies = () => reviewIndex;
       const mainSans = () => game.history().map((move) => move.san);
       const showToast = () => {};
       const boardView = { cancelDrag: () => {} };
       const clearSelection = () => {};
       ${enterBranchSource}
       ${recordBranchMoveSource}
       return {
         recordBranchMove,
         setReview: (ply) => { reviewIndex = ply; },
         rewindBranch: () => setActiveBranch([0], 0),
       };`,
    )(game, branchAt, appendToBranch, existingMoveAt, findBranch,
      getActiveBranch, getNode, setActiveBranch);
    expect(harness.recordBranchMove('e5')).toBe(false);
    expect(getBranches()).toEqual([]);
    harness.setReview(1);
    expect(harness.recordBranchMove('Nc3')).toBe(true);
    harness.rewindBranch();
    expect(harness.recordBranchMove('Nc3')).toBe(false);
    expect(getBranches()).toEqual([
      { path: [0], branchIndex: 1, moves: ['Nc3'], children: [] },
    ]);
  });

  it('主线撤空后仍保持支线视角，续走不会变成主线新局', () => {
    const totalRef = { value: 0 };
    const path = branchAt([], 0, 'e4');
    setActiveBranch(path, 1);
    const harness = new Function(
      'totalRef', 'pruneBranches', 'getActiveBranch', 'getNode',
      `let reviewIndex = null;
       const game = { history: () => Array(totalRef.value) };
       ${clampReviewSource}
       return { clampReview, getReviewIndex: () => reviewIndex };`,
    )(totalRef, pruneBranches, getActiveBranch, getNode);
    harness.clampReview();
    expect(harness.getReviewIndex()).toBe(0);
    totalRef.value = 3;
    harness.clampReview();
    expect(harness.getReviewIndex()).toBe(0);
  });

  it('课堂支线请求在飞或轮询中时不接受新的乐观走子', () => {
    const game = new Chess();
    let moved = 0;
    const harness = new Function(
      'game', 'onMoved',
      `let mode = 'class';
       let classAskLive = null;
       const classSession = { isTeacher: true };
       let classRequestOut = true;
       let classSentBranch = null;
       let classSentSan = null;
       const archiveContext = null;
       const branchingEnabled = () => true;
       const reviewing = () => true;
       const shownPosition = () => ({ move: () => { onMoved(); return { san: 'e4' }; } });
       ${attemptMoveSource}
       return { attemptMove, allow: () => { classRequestOut = false; } };`,
    )(game, () => moved++);
    harness.attemptMove('e2', 'e4', { animate: false });
    expect(moved).toBe(0);
  });

  it('悔棋撤掉主线最后一手，并打开可继续的悔棋支线', () => {
    const harness = makeClassReplayHarness();
    expect(harness.applyClassUndo({ san: 'Nf3' })).toBe(true);
    expect(getBranches()).toEqual([
      { path: [0], branchIndex: 2, moves: ['Nf3'], children: [] },
    ]);
    expect(getActiveBranch()).toEqual({ path: [0], ply: 1 });
    expect(harness.getEndShown()).toBe(false);
    expect(harness.state.dialogs).toBe(1);

    expect(harness.applyClassBranch({ path: [0], ply: 1, san: 'Nf6' })).toBe(true);
    expect(getNode([0]).moves).toEqual(['Nf3', 'Nf6']);
    expect(getActiveBranch()).toEqual({ path: [0], ply: 2 });
  });

  it('课堂支线事件不会改写主线', () => {
    const harness = makeClassReplayHarness();
    expect(harness.applyClassBranch({ path: [], ply: 1, san: 'Nc3' })).toBe(true);
    expect(harness.history()).toEqual(['e4', 'e5', 'Nf3']);
    expect(getBranches()).toEqual([
      { path: [0], branchIndex: 1, moves: ['Nc3'], children: [] },
    ]);
    expect(getActiveBranch()).toEqual({ path: [0], ply: 1 });
  });

  it('新局事件清空主线、支线、复盘位置和终局状态', () => {
    const harness = makeClassReplayHarness();
    harness.applyClassUndo({ san: 'Nf3' });
    expect(harness.applyClassReset()).toBe(true);
    expect(getBranches()).toEqual([]);
    expect(getActiveBranch()).toBeNull();
    expect(harness.getReviewIndex()).toBeNull();
    expect(harness.getEndShown()).toBe(false);
    expect(harness.getManualEnd()).toBeNull();
    expect(harness.getAnnounced()).toBe(0);
  });

  it('中途加入按悔棋、支线、新局顺序完整重放', () => {
    const events = [
      { seq: 1, type: 'move', data: { san: 'e4' } },
      { seq: 2, type: 'move', data: { san: 'e5' } },
      { seq: 3, type: 'move', data: { san: 'Nf3' } },
      { seq: 4, type: 'undo', data: { san: 'Nf3' } },
      { seq: 5, type: 'branch', data: { path: [0], ply: 1, san: 'Nf6' } },
      { seq: 6, type: 'reset', data: {} },
      { seq: 7, type: 'move', data: { san: 'd4' } },
    ];
    const harness = makeClassReplayHarness([], events);
    harness.rebuildClass({ fen: new Chess('rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq d3 0 1').fen() });
    expect(harness.getAppliedSeq()).toBe(7);
    expect(getBranches()).toEqual([]);
    expect(getActiveBranch()).toBeNull();
    expect(harness.state.dialogs).toBeGreaterThan(0);
  });

  it('课堂终局弹窗每次终局只出现一次', () => {
    const shown = { value: 0 };
    const harness = new Function(
      'shown',
      `let classEndShown = false;
       const mode = 'class';
       const classUiState = 'teaching';
       const classSession = { isTeacher: true };
       const game = { status: () => ({ over: true }) };
       const applyClassEvents = () => true;
       const classDrifted = () => false;
       const endClass = () => {};
       const announceHand = () => {};
       const updateClassRoster = () => {};
       const updateModeUi = () => {};
       const renderAll = () => {};
       const describeEnd = () => ({ title: '白方获胜' });
       const showEnd = () => { shown.value++; };
       ${handleClassSnapshotSource}
       return { handleClassSnapshot };`,
    )(shown);
    harness.handleClassSnapshot({ status: 'open' }, []);
    harness.handleClassSnapshot({ status: 'open' }, []);
    expect(shown.value).toBe(1);
  });

  it('课堂将死文案说明获胜颜色，不说“你赢了”', () => {
    const describe = new Function(
      'mode', 'myColor', 'colorName', 'otherColor',
      `${describeEndSource}\nreturn describeEnd({ reason: 'checkmate', result: '0-1' });`,
    );
    expect(describe('class', 'w', (c) => c === 'w' ? '白方' : '黑方', (c) => c === 'w' ? 'b' : 'w'))
      .toMatchObject({ title: '黑方获胜', sub: '将死 —— 白方的王无路可走。' });
  });
});

describe('课堂一对一举手规则', () => {
  function sessionWithStudents(count) {
    const session = new ClassSession();
    session.code = '1234';
    session.cls = {
      code: '1234',
      status: 'open',
      you: { role: 'student', hand: 'none', can_move: count <= 1 },
      members: [
        { id: 1, role: 'teacher', hand: 'none' },
        ...Array.from({ length: count }, (_, index) => ({
          id: index + 2, role: 'student', hand: 'none',
        })),
      ],
    };
    return session;
  }

  it('老师加一名学生无需举手，第二名学生会开启举手', () => {
    const one = sessionWithStudents(1);
    expect(one.studentCount).toBe(1);
    expect(one.handRequired).toBe(false);
    expect(one.canMove).toBe(true);
    const group = sessionWithStudents(2);
    expect(group.handRequired).toBe(true);
    expect(group.canMove).toBe(false);
  });

  it('多人退回一对一后自动恢复直接走棋', () => {
    const session = sessionWithStudents(2);
    expect(session.handRequired).toBe(true);
    session.cls.members.pop();
    session.cls.you.can_move = true;
    expect(session.studentCount).toBe(1);
    expect(session.handRequired).toBe(false);
    expect(session.canMove).toBe(true);
  });
});

describe('课堂与在线的新局入口', () => {
  it('课堂新局和课堂悔棋分别路由到服务端控制', async () => {
    const calls = [];
    const harness = new Function(
      'calls',
      `let mode = 'class';
       const canUndo = () => true;
       const requestClassNewGame = () => calls.push('new');
       const enterOnlineIdle = () => calls.push('idle');
       const sendClassUndo = () => calls.push('undo');
       ${newGameSource}
       ${undoTurnSource}
       return { newGame, undoTurn };`,
    )(calls);
    harness.newGame();
    harness.undoTurn();
    expect(calls).toEqual(['new', 'undo']);
  });

  it('在线终局的新局按钮回到在线开局，不创建假房间', () => {
    const calls = [];
    const newGameForMode = new Function(
      'mode', 'calls',
      `const requestClassNewGame = () => calls.push('class');
       const enterOnlineIdle = () => calls.push('idle');
       ${newGameSource}
       newGame();`,
    );
    newGameForMode('online', calls);
    expect(calls).toEqual(['idle']);
  });

  it('全班新局先确认，确认后发送 reset', () => {
    const state = { confirmed: null, resets: 0 };
    const harness = new Function(
      'game', 'getBranches', 'state',
      `const classSession = { isTeacher: true, code: '1234' };
       const closeDialogs = () => {};
       const askConfirm = (options, action) => { state.confirmed = { options, action }; };
       const sendClassNewGame = () => { state.resets++; };
       ${requestClassNewGameSource}
       return {
         requestClassNewGame,
         getConfirmed: () => state.confirmed,
         getResets: () => state.resets,
       };`,
    )({ history: () => ['e4'] }, () => [], state);
    harness.requestClassNewGame();
    expect(harness.getConfirmed().options).toMatchObject({
      title: '全班开始新的一局？',
      confirmLabel: '全班新的一局',
      danger: false,
    });
    expect(harness.getResets()).toBe(0);
    harness.getConfirmed().action();
    expect(harness.getResets()).toBe(1);
  });
});

const fenAfter = (sans) => {
  const g = new Chess();
  for (const san of sans) g.move(san);
  return g.fen();
};

describe('课堂答案只多一条署名支线，不动全班棋盘', () => {
  it('实名答案记进棋谱，主线、眼位和支线视角都不动', () => {
    const harness = makeClassReplayHarness(['e4', 'e5']);
    const ok = harness.applyClassBranch({ path: [], ply: 1, san: 'c5', named: true, label: 'Anna', owner: 7 });
    expect(ok).toBe(true);
    expect(harness.history()).toEqual(['e4', 'e5']);
    expect(getBranches()).toEqual([
      { path: [0], branchIndex: 1, moves: ['c5'], children: [], label: 'Anna', owner: 7 },
    ]);
    expect(getActiveBranch()).toBeNull();        // 没把全班拽进这条线
    expect(harness.getReviewIndex()).toBeNull(); // 眼睛仍停在最后一步
    expect(harness.state.toasts).toEqual([]);
  });

  it('两个学生交同一手，并成一条线，名字多一个', () => {
    const harness = makeClassReplayHarness(['e4']);
    harness.applyClassBranch({ path: [], ply: 1, san: 'c5', named: true, label: 'Anna', owner: 7 });
    harness.applyClassBranch({ path: [], ply: 1, san: 'c5', named: true, label: 'Bea', owner: 8 });
    expect(getBranches()).toEqual([
      { path: [0], branchIndex: 1, moves: ['c5'], children: [], label: 'Anna、Bea', owner: 7 },
    ]);
  });

  it('自己交的答案回来只补名字，不会多出一条重复支线', () => {
    const events = [];
    const harness = makeClassReplayHarness(['e4'], events);
    harness.applyClassBranch({ path: [], ply: 1, san: 'c5', named: true, label: 'Anna', owner: 7 });
    harness.setPendingAnswer({ path: [], ply: 1, san: 'c5' });
    events.push({ seq: 3, type: 'branch', data: { path: [], ply: 1, san: 'c5', named: true, label: 'Anna', owner: 7 } });
    expect(harness.applyClassEvents(events)).toBe(true);
    expect(getBranches()).toHaveLength(1);
    expect(getBranches()[0].label).toBe('Anna');
    expect(harness.getSentAnswer()).toBeNull();
    expect(harness.getAppliedSeq()).toBe(3);
    expect(harness.history()).toEqual(['e4']);
  });

  it('老师在这条答案上继续拆解，续着长在实名支线上', () => {
    const harness = makeClassReplayHarness(['e4']);
    harness.applyClassBranch({ path: [], ply: 1, san: 'c5', named: true, label: 'Anna', owner: 7 });
    expect(harness.applyClassBranch({ path: [0], ply: 1, san: 'd4' })).toBe(true);
    expect(getNode([0]).moves).toEqual(['c5', 'd4']);
    expect(getNode([0]).label).toBe('Anna');
    expect(harness.history()).toEqual(['e4']);
  });
});

describe('提问、采纳与全班眼位', () => {
  it('提问把眼位挪到被问的那一步，答案不动它，走子之后交还', () => {
    const e4 = { seq: 1, type: 'move', data: { san: 'e4' } };
    const e5 = { seq: 2, type: 'move', data: { san: 'e5' } };
    const ask = { seq: 3, type: 'ask', data: { ply: 1, fen: fenAfter(['e4']) } };
    // 事件表就是快照里那一份：课堂记忆每次都是从它上面重读的。
    const events = [e4, e5];
    const harness = makeClassReplayHarness([], events);
    expect(harness.applyClassEvents(events)).toBe(true);
    expect(harness.getReviewIndex()).toBeNull();

    events.push(ask);
    expect(harness.applyClassEvents(events)).toBe(true);
    expect(harness.getAskLive()).toEqual({ ply: 1, fen: fenAfter(['e4']) });
    expect(harness.getReviewIndex()).toBe(1);
    expect(harness.setStatus()).toContain('老师在提问这一步');

    const answer = { seq: 4, type: 'branch', data: { path: [], ply: 1, san: 'c5', named: true, label: 'Bea', owner: 8 } };
    events.push(answer);
    expect(harness.applyClassEvents(events)).toBe(true);
    expect(harness.getReviewIndex()).toBe(1);       // 全班还看着被问的那一步
    expect(harness.getAskLive()).not.toBeNull();

    events.push({ seq: 5, type: 'move', data: { san: 'Nf3' } });
    expect(harness.applyClassEvents(events)).toBe(true);
    expect(harness.getAskLive()).toBeNull();
    expect(harness.getReviewIndex()).toBeNull();
  });

  it('采纳把主线缩短时，不许报成悔棋', () => {
    const harness = makeClassReplayHarness(['e4', 'e5', 'Nf3', 'd6', 'Nc3']);
    const branch = { seq: 1, type: 'branch', data: { path: [], ply: 3, san: 'Nc6', named: true, label: '小A', owner: 7 } };
    const promote = {
      seq: 2, type: 'promote',
      data: { ply: 3, san: 'Nc6', label: '小A', fen_after: fenAfter(['e4', 'e5', 'Nf3', 'Nc6']) },
    };
    expect(harness.applyClassEvents([branch, promote])).toBe(true);
    expect(harness.history()).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    // 重画时 announceState 拿步数比：不对齐到新主线末尾，它就会盖一句「已悔棋」。
    expect(harness.getAnnounced()).toBe(harness.history().length);
    expect(harness.setStatus()).toContain('正解换了：老师采纳了 小A');
  });

  it('问在起点：一步都没走也能提问', () => {
    const ask = { seq: 1, type: 'ask', data: { ply: 0, fen: fenAfter([]) } };
    const events = [ask];
    const harness = makeClassReplayHarness([], events);
    expect(harness.applyClassEvents(events)).toBe(true);
    expect(harness.getReviewIndex()).toBe(0);
    const answer = { seq: 2, type: 'branch', data: { path: [], ply: 0, san: 'e4', named: true, label: 'Anna', owner: 7 } };
    events.push(answer);
    expect(harness.applyClassEvents(events)).toBe(true);
    expect(getBranches()[0]).toMatchObject({ branchIndex: 0, moves: ['e4'], label: 'Anna' });
    expect(harness.getAskLive()).toEqual({ ply: 0, fen: fenAfter([]) });
    expect(harness.history()).toEqual([]);
  });

  it('问在末尾那一手：答案是"接下来还可以这样走"', () => {
    const ask = { seq: 1, type: 'ask', data: { ply: 2, fen: fenAfter(['e4', 'e5']) } };
    const events = [ask];
    const harness = makeClassReplayHarness(['e4', 'e5'], events);
    expect(harness.applyClassEvents(events)).toBe(true);
    expect(harness.getReviewIndex()).toBe(2);
    const answer = { seq: 2, type: 'branch', data: { path: [], ply: 2, san: 'd4', named: true, label: 'Anna', owner: 7 } };
    events.push(answer);
    expect(harness.applyClassEvents(events)).toBe(true);
    expect(getBranches()[0]).toMatchObject({ branchIndex: 2, moves: ['d4'], label: 'Anna' });
    expect(harness.history()).toEqual(['e4', 'e5']);
  });

  it('问的位置超出棋谱：这一条记不下去，报给整盘重读', () => {
    const ask = { seq: 1, type: 'ask', data: { ply: 7, fen: fenAfter(['e4', 'e5']) } };
    const harness = makeClassReplayHarness(['e4', 'e5'], [ask]);
    expect(harness.applyClassEvents([ask])).toBe(false);
    expect(harness.getReviewIndex()).toBeNull();
  });

  it('整盘重放：中途加入也停在被问的那一步', () => {
    const events = [
      { seq: 1, type: 'move', data: { san: 'e4' } },
      { seq: 2, type: 'move', data: { san: 'e5' } },
      { seq: 3, type: 'move', data: { san: 'Nf3' } },
      { seq: 4, type: 'ask', data: { ply: 2, fen: fenAfter(['e4', 'e5']) } },
      { seq: 5, type: 'branch', data: { path: [], ply: 2, san: 'Nc3', named: true, label: 'Anna', owner: 7 } },
    ];
    const harness = makeClassReplayHarness([], events);
    harness.rebuildClass({ fen: fenAfter(['e4', 'e5', 'Nf3']) });
    expect(harness.history()).toEqual(['e4', 'e5', 'Nf3']);
    expect(harness.getReviewIndex()).toBe(2);
    expect(harness.getAskLive()).toEqual({ ply: 2, fen: fenAfter(['e4', 'e5']) });
    expect([...harness.getAdopted()]).toEqual([]);
    expect(getBranches()).toEqual([
      { path: [0], branchIndex: 2, moves: ['Nc3'], children: [], label: 'Anna', owner: 7 },
    ]);
  });

  it('采纳：答案升为主线，被顶掉的旧尾巴退回成匿名支线', () => {
    const harness = makeClassReplayHarness(['e4', 'e5', 'Nf3']);
    harness.applyClassBranch({ path: [], ply: 1, san: 'c5', named: true, label: 'Anna', owner: 7 });
    const ok = harness.applyClassPromote({ ply: 1, san: 'c5', label: 'Anna', fen_after: fenAfter(['e4', 'c5']) });
    expect(ok).toBe(true);
    expect(harness.history()).toEqual(['e4', 'c5']);
    expect(getBranches()).toEqual([
      { path: [0], branchIndex: 1, moves: ['e5', 'Nf3'], children: [] },
    ]);
    expect([...harness.getLedger()]).toEqual([[1, { moves: ['c5'], label: 'Anna', owner: 7 }]]);
  });

  it('反悔：再采纳被顶掉的那一截，Anna 的名字跟着退回支线', () => {
    const harness = makeClassReplayHarness(['e4', 'e5', 'Nf3']);
    harness.applyClassBranch({ path: [], ply: 1, san: 'c5', named: true, label: 'Anna', owner: 7 });
    harness.applyClassPromote({ ply: 1, san: 'c5', label: 'Anna', fen_after: fenAfter(['e4', 'c5']) });
    const ok = harness.applyClassPromote({ ply: 1, san: 'e5', fen_after: fenAfter(['e4', 'e5', 'Nf3']) });
    expect(ok).toBe(true);
    expect(harness.history()).toEqual(['e4', 'e5', 'Nf3']);
    // 被顶回来的那截带着 Anna 的名字，不然老师认不出刚才讲的是哪条正解，反悔也没有入口。
    expect(getBranches()).toEqual([
      { path: [0], branchIndex: 1, moves: ['c5'], children: [], label: 'Anna', owner: 7 },
    ]);
    expect([...harness.getLedger()]).toEqual([]);
  });

  it('悔棋退到采纳点之前：那一条台账跟着作废', () => {
    const harness = makeClassReplayHarness(['e4', 'e5', 'Nf3']);
    harness.applyClassBranch({ path: [], ply: 1, san: 'c5', named: true, label: 'Anna', owner: 7 });
    harness.applyClassPromote({ ply: 1, san: 'c5', label: 'Anna', fen_after: fenAfter(['e4', 'c5']) });
    expect(harness.getLedger().size).toBe(1);
    expect(harness.applyClassUndo({ san: 'c5' })).toBe(true);
    expect(harness.history()).toEqual(['e4']);
    expect([...harness.getLedger()]).toEqual([]);
  });

  it('新局把上一盘的采纳台账清掉：名字不能漏到下一盘', () => {
    const harness = makeClassReplayHarness(['e4', 'e5', 'Nf3']);
    harness.applyClassBranch({ path: [], ply: 1, san: 'c5', named: true, label: 'Anna', owner: 7 });
    harness.applyClassPromote({ ply: 1, san: 'c5', label: 'Anna', fen_after: fenAfter(['e4', 'c5']) });
    expect(harness.getLedger().size).toBe(1);
    expect(harness.applyClassReset()).toBe(true);
    expect([...harness.getLedger()]).toEqual([]);
    expect(harness.history()).toEqual([]);
  });

  it('采纳回来的局面和端上算的不一致：支线原样退回', () => {
    const harness = makeClassReplayHarness(['e4', 'e5', 'Nf3']);
    harness.applyClassBranch({ path: [], ply: 1, san: 'c5', named: true, label: 'Anna', owner: 7 });
    const before = getBranches();
    expect(harness.applyClassPromote({ ply: 1, san: 'c5', fen_after: fenAfter(['e4', 'e5']) })).toBe(false);
    expect(getBranches()).toEqual(before);
    // 台账也得跟着退回去，否则名字在这一次失败里悄悄丢了。
    expect([...harness.getLedger()]).toEqual([]);
  });

  it('棋谱里没有那条线，采纳记不下去', () => {
    const harness = makeClassReplayHarness(['e4', 'e5']);
    expect(harness.applyClassPromote({ ply: 1, san: 'd5' })).toBe(false);
    expect(harness.history()).toEqual(['e4', 'e5']);
    expect(getBranches()).toEqual([]);
  });

  it('名字只在主线那一手还是他答的那一手时才写进棋谱', () => {
    const credits = new Function(
      'classAdopted', 'sans', `${classLineCreditsSource}\nreturn classLineCredits(sans);`,
    );
    const adopted = new Map([[1, { san: 'c5', label: 'Anna' }]]);
    expect([...credits(adopted, ['e4', 'c5', 'Nf3'])]).toEqual([[1, 'Anna']]);
    expect(credits(adopted, ['e4', 'e5', 'Nf3'])).toBeNull();
    expect(credits(new Map(), ['e4', 'c5'])).toBeNull();
  });
});

/**
 * 学生这一端把答案交出去的那条路。判合法性必须用提问那一刻快照的局面，不能用棋盘
 * 现在看的那一份 —— 眼睛停在主线末尾时那份就是 game 本身，在它上面走一步就把全班
 * 的主线改了，等轮询重放回来还要多报一句"已悔棋"。
 */
function makeAnswerHarness({ moves = ['e4', 'e5', 'Nf3'], ask = null, canMove = true, tail = false } = {}) {
  const game = new Chess();
  for (const san of moves) game.move(san);
  const live = ask ?? { ply: moves.length, fen: game.fen() };
  const state = { sends: [], toasts: [], renders: 0, followed: 0 };
  const api = new Function(
    'game', 'Chess', 'state', 'live', 'canMove', 'tail',
    'findBranch', 'branchAt', 'creditBranch', 'isViewingBranch', 'classBranchLabel',
    `${classNarrationState}
     let classRequestOut = false;
     let classSentSan = null;
     let classSentBranch = null;
     let classSentAt = 0;
     const CLASS_SENT_MS = 8000;
     const account = { player: () => ({ id: 7, nickname: '  小A ' }) };
     const classSession = { canMove, handRequired: true };
     const clearSelection = () => {};
     const renderAll = () => { state.renders++; };
     const showToast = (text) => state.toasts.push(text);
     const viewPlies = () => (tail ? 0 : game.history().length);
     const followClassAsk = () => { state.followed++; return true; };
     const sendClassAnswer = (san) => state.sends.push(san);
     ${recordAnswerLineSource}
     ${branchKeySource}
     ${functionSource('ownAnswerCredit')}
     ${functionSource('answerClassQuestion')}
     classAskLive = live;
     return {
       answer: (from, to) => answerClassQuestion(from, to),
       state,
       history: () => game.history().map((move) => move.san),
       fen: () => game.fen(),
       getSentAnswer: () => classSentAnswer,
     };`,
  )(
    game, Chess, state, live, canMove, tail,
    findBranch, branchAt, creditBranch, isViewingBranch, classBranchLabel,
  );
  return { ...api, asked: live };
}

describe('学生交答案的这一手只记支线，不动主线', () => {
  it('交出去只多一条署名支线，主线和棋盘原地不动', () => {
    const harness = makeAnswerHarness();
    harness.answer('b8', 'c6');
    expect(harness.history()).toEqual(['e4', 'e5', 'Nf3']);
    expect(harness.fen()).toBe(harness.asked.fen);
    expect(getBranches()).toEqual([
      { path: [0], branchIndex: 3, moves: ['Nc6'], children: [], label: '小A', owner: 7 },
    ]);
    expect(harness.state.sends).toEqual(['Nc6']);
    expect(harness.getSentAnswer()).toBe(JSON.stringify([[], 3, 'Nc6']));
  });

  it('第一手还悬着时不再交第二手，棋谱不会堆出两条同样的线', () => {
    const harness = makeAnswerHarness();
    harness.answer('b8', 'c6');
    harness.answer('b8', 'c6');
    expect(harness.state.sends).toEqual(['Nc6']);
    expect(getBranches()).toHaveLength(1);
    expect(harness.history()).toEqual(['e4', 'e5', 'Nf3']);
  });

  it('答案在被问的那一步上非法，什么都不记', () => {
    const harness = makeAnswerHarness();
    harness.answer('h8', 'g8');
    expect(harness.state.sends).toEqual([]);
    expect(getBranches()).toEqual([]);
    expect(harness.history()).toEqual(['e4', 'e5', 'Nf3']);
    expect(harness.getSentAnswer()).toBeNull();
  });

  it('吃子的答案也只是支线，主线那一手不会被吃掉', () => {
    const harness = makeAnswerHarness({ moves: ['e4', 'e5', 'f4'] });
    harness.answer('e5', 'f4');
    expect(harness.history()).toEqual(['e4', 'e5', 'f4']);
    expect(getBranches()[0]).toMatchObject({ branchIndex: 3, moves: ['exf4'], label: '小A' });
  });

  it('还没被老师点到时不交，只提醒先举手', () => {
    const harness = makeAnswerHarness({ canMove: false });
    harness.answer('b8', 'c6');
    expect(harness.state.sends).toEqual([]);
    expect(getBranches()).toEqual([]);
    expect(harness.state.toasts).toEqual(['先举手，老师点到你才能交这一手。']);
  });

  it('眼睛不在被提问的那一步上：先跟回去，这一手不交', () => {
    const harness = makeAnswerHarness({ tail: true });
    harness.answer('b8', 'c6');
    expect(harness.state.sends).toEqual([]);
    expect(harness.state.followed).toBe(1);
    expect(harness.state.toasts).toEqual(['回到老师提问的那一步再交答案。']);
    expect(getBranches()).toEqual([]);
  });
});

describe('老师那侧的【采纳】按钮摆在哪儿', () => {
  const offerFor = ({ mode, isTeacher, requestOut, path }) => new Function(
    'mode', 'isTeacher', 'requestOut', 'path',
    `const classSession = { isTeacher };
     const classRequestOut = requestOut;
     ${functionSource('classAdoptionOffer')}
     return classAdoptionOffer({ path });`,
  )(mode, isTeacher, requestOut, path);

  it('顶层那条支线才摆，套在支线里的子变化不摆', () => {
    expect(offerFor({ mode: 'class', isTeacher: true, requestOut: false, path: [0] })).toBe(true);
    expect(offerFor({ mode: 'class', isTeacher: true, requestOut: false, path: [0, 1] })).toBe(false);
  });

  const markFor = ({ label = '', requestOut = false } = {}) => {
    const document = {
      createElement: () => ({
        dataset: {},
        attributes: {},
        setAttribute(name, value) { this.attributes[name] = value; },
      }),
    };
    const host = { children: [], append(...items) { this.children.push(...items); } };
    new Function(
      'document', 'host', 'label', 'requestOut',
      `let mode = 'class';
       const classSession = { isTeacher: true };
       const classRequestOut = requestOut;
       ${functionSource('classAdoptionOffer')}
       ${functionSource('appendAdoptionMark')}
       appendAdoptionMark({ path: [0], moves: ['e5', 'Nf3'], label }, host);`,
    )(document, host, label, requestOut);
    return host.children.find((item) => item !== ' ');
  };

  it('旧主线降下来的无名支线也能采纳，按钮带走法供读屏辨认', () => {
    const mark = markFor();
    expect(mark.textContent).toBe('采纳');
    expect(mark.dataset.path).toBe('0');
    expect(mark.disabled).toBe(false);
    expect(mark.attributes['aria-label']).toContain('e5 Nf3');
    expect(mark.attributes['aria-label']).not.toContain('undefined');
  });

  it('请求在飞时，无名支线的采纳按钮只禁用不消失', () => {
    expect(markFor({ requestOut: true }).disabled).toBe(true);
  });

  it('实名支线的按钮仍带着学生名字', () => {
    expect(markFor({ label: 'Anna' }).attributes['aria-label']).toBe('把 Anna 的答案采纳成正解');
  });

  it('学生端和非课堂模式都摆不出来', () => {
    expect(offerFor({ mode: 'class', isTeacher: false, requestOut: false, path: [0] })).toBe(false);
    expect(offerFor({ mode: 'computer', isTeacher: true, requestOut: false, path: [0] })).toBe(false);
  });

  it('请求在飞时照样摆（只禁用）：加入课堂那次渲染就在这趟请求里，省掉就再也没机会画', () => {
    expect(offerFor({ mode: 'class', isTeacher: true, requestOut: true, path: [0] })).toBe(true);
  });
});

describe('提问挂着的时候，谁能碰这张棋盘', () => {
  // 老师问在第 1 手之后：那张棋盘上该黑方走。
  const ask = { ply: 1, fen: fenAfter(['e4']) };
  const movableFor = ({ isTeacher, canMove, live, reviewIndex }) => {
    const game = new Chess();
    game.move('e4');
    return new Function(
      'Chess', 'game', 'isTeacher', 'canMove', 'live', 'reviewIndex',
      `let mode = 'class';
       let classUiState = isTeacher ? 'teaching' : 'spectating';
       let classSession = { isTeacher, canMove };
       let classAskLive = live;
       let classSentSan = null;
       let archiveContext = null;
       let tacticsMode = false;
       let analyzing = false;
       const gameFinished = () => false;
       const branchingEnabled = () => true;
       // 进课堂本身就要确认过邮箱（见 setMode），这里把门禁按"已放行" stub 掉。
       const playAccess = () => ({ id: 1, verified: true });
       const reviewing = () => reviewIndex !== null;
       const viewPlies = () => (reviewIndex === null ? game.history().length : reviewIndex);
       const shownPosition = () => new Chess(live ? live.fen : game.fen());
       ${functionSource('movableColorNow')}
       return movableColorNow();`,
    )(Chess, game, isTeacher, canMove, live, reviewIndex);
  };

  it('点到的学生能在被问的那一步把答案走出来', () => {
    expect(movableFor({ isTeacher: false, canMove: true, live: ask, reviewIndex: 1 })).toBe('b');
  });

  it('没点到的学生还是碰不了', () => {
    expect(movableFor({ isTeacher: false, canMove: false, live: ask, reviewIndex: 1 })).toBe(null);
  });

  it('没提问挂着的时候，旧局面仍然只是一张照片', () => {
    expect(movableFor({ isTeacher: false, canMove: true, live: null, reviewIndex: 1 })).toBe(null);
  });

  it('老师在被问的那一步照样能拆', () => {
    expect(movableFor({ isTeacher: true, canMove: true, live: ask, reviewIndex: 1 })).toBe('b');
  });
});
