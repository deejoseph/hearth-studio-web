import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Chess, START_FEN } from '../src/engine/chess.js';
import { Clock } from '../src/game/clock.js';
import { BASIC_PROBLEMS } from '../src/game/basicProblems.js';
import { learnTopic } from '../src/game/learnContent.js';
import {
  appendToBranch,
  branchAt,
  clearBranches,
  getActiveBranch,
  getBranches,
  restoreBranches,
  setActiveBranch,
} from '../src/game/variations.js';

const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

function extract(name) {
  const match = source.match(new RegExp(`function ${name}\\([^]*?\\n\\}`))?.[0];
  if (!match) throw new Error(`main.js 里找不到 ${name}`);
  return match;
}

describe('练习走法隔离', () => {
  it('错着立即撤销，正确着保留且按 UCI 判题', () => {
    const game = new Chess();
    const checked = [];
    const { acceptTacticsMove } = new Function('game', 'tacticsPanel',
      `${extract('acceptTacticsMove')}
       return { acceptTacticsMove };`,
    )(game, { checkMove: (uci) => { checked.push(uci); return uci === 'e2e4'; } });

    game.move({ from: 'd2', to: 'd4' });
    expect(acceptTacticsMove(game.lastMove())).toBe(false);
    expect(game.fen()).toBe(START_FEN);
    expect(game.history()).toHaveLength(0);

    game.move({ from: 'e2', to: 'e4' });
    expect(acceptTacticsMove(game.lastMove())).toBe(true);
    expect(game.history().map((move) => move.san)).toEqual(['e4']);
    expect(checked).toEqual(['d2d4', 'e2e4']);
  });

  it('练习态不写普通对局存档', () => {
    const calls = [];
    const { saveNow } = new Function(
      'tacticsMode', 'mode', 'gameFinished', 'game', 'clearGame',
      'saveGame', 'gameTimeId', 'clock', 'clockStack', 'myColor', 'calls',
      `let hasSave = true;
       ${extract('saveNow')}
       return { saveNow };`,
    )(true, 'local', () => false, new Chess(), () => calls.push('clear'),
      (value) => calls.push(value), () => 'unlimited', new Clock(null), [], 'w', calls);

    saveNow();
    expect(calls).toEqual([]);
  });

  it('练习态电脑不应棋', () => {
    let computerTurns = 0;
    const { afterMove } = new Function(
      'mode', 'tacticsMode', 'game', 'renderAll', 'showEnd', 'describeEnd',
      'analyzing', 'computerTurn',
      `${extract('afterMove')}
       return { afterMove };`,
    )('computer', true, new Chess(), () => {}, () => {}, () => null, false,
      () => { computerTurns++; });

    afterMove();
    expect(computerTurns).toBe(0);
  });
});

describe('终局与历史回看隔离', () => {
  it('原局认输或判和后，题面仍按自身终局判断', () => {
    const manualEnd = { kind: 'resign', title: '你输了' };
    const harness = new Function(
      'game', 'manualEnd',
      `let tacticsMode = true;
       let mode = 'local';
       let onlineEnd = null;
       ${extract('currentEnd')}
       return {
         currentEnd,
         leavePractice() { tacticsMode = false; },
       };`,
    )(new Chess(), manualEnd);

    expect(harness.currentEnd()).toBe(null);
    harness.leavePractice();
    expect(harness.currentEnd()).toBe(manualEnd);
  });

  it('王对象与王对王题面不会因子力不足锁盘', () => {
    for (const fen of ['4k3/8/8/8/8/8/8/2B1K3 w - - 0 1', '4k3/8/8/8/8/8/8/4K3 w - - 0 1']) {
      const game = new Chess(fen);
      const { currentEnd } = new Function(
        'game',
        `let tacticsMode = true;
         let mode = 'local';
         let onlineEnd = null;
         let manualEnd = null;
         ${extract('currentEnd')}
         return { currentEnd };`,
      )(game);
      expect(currentEnd()).toBe(null);
    }
  });

  it('历史回看标记不会锁住练习走法', () => {
    const { movableColorNow } = new Function(
      'game',
      `let tacticsMode = true;
       let reviewIndex = 0;
       let archiveContext = null;
       let analyzing = false;
       const gameFinished = () => false;
       const reviewing = () => reviewIndex !== null;
       ${extract('movableColorNow')}
       return { movableColorNow };`,
    )(new Chess());

    expect(movableColorNow()).toBe('w');
  });

  it('练习态不能启动逐手复盘', () => {
    const game = new Chess();
    game.move({ from: 'e2', to: 'e4' });
    const { canReview } = new Function(
      'game',
      `let tacticsMode = true;
       let mode = 'local';
       let onlineUiState = 'idle';
       ${extract('canReview')}
       return { canReview };`,
    )(game);

    expect(canReview()).toBe(false);
  });
});

describe('原对局快照', () => {
  it('恢复走法、钟、视角、支线、复盘报告和统计状态', () => {
    const game = new Chess();
    game.move({ from: 'e2', to: 'e4' });
    game.move({ from: 'e7', to: 'e5' });
    const originalFen = game.fen();
    const branch = branchAt([], 0, 'd4');
    appendToBranch(branch, 'd5');
    setActiveBranch(branch, 1);
    const orientations = [];
    const harness = new Function(
      'Chess', 'Clock', 'START_FEN', 'game', 'getActiveBranch', 'getBranches',
      'restoreBranches', 'setActiveBranch', 'clearBranches', 'clearSelection', 'boardView',
      `let gameOrigin = START_FEN;
       let myColor = 'b';
       let viewColor = 'b';
       let analyzing = false;
       let clock = new Clock({ id: '5+0', initial: 300000, increment: 0 });
       let clockStack = [{ w: 300000, b: 300000 }];
       let lowAnnounced = { w: false, b: true };
       let manualEnd = null;
       let reviewData = { results: [{ cls: 'good' }], sans: ['e4', 'e5'], fens: [START_FEN, START_FEN] };
       let reviewOpen = true;
       let reviewMounts = 0;
       let reviewIndex = 1;
       let startTracked = true;
       let endTracked = false;
       let archiveId = 'g-saved';
       let archiveContext = { entry: { id: 'g-saved' } };
       let announcedPlies = 2;
       let tacticsReturn = null;
       let tacticsViewColor = 'w';
       const gameTimeId = () => '5+0';
       const bottomColor = () => myColor;
       const clearReview = () => { reviewData = null; reviewOpen = false; };
       const showReviewResults = () => { reviewMounts++; };
       const setReviewReportOpen = (open) => { reviewOpen = open; };
       const loadBoard = (fen) => { game.load(fen); gameOrigin = fen; clearReview(); };
       ${extract('saveTacticsReturn')}
       ${extract('restoreTacticsReturn')}
       return {
         saveTacticsReturn,
         restoreTacticsReturn,
         usePuzzle(saved) {
           tacticsReturn = saved;
           game.load('${BASIC_PROBLEMS[0].fen}');
           clock = new Clock(null);
           clockStack = [];
           clearBranches();
           clearReview();
         },
         state() {
           return {
             fen: game.fen(), origin: gameOrigin, myColor, viewColor,
             clock: clock.snapshot(), clockStack, lowAnnounced, manualEnd, reviewIndex,
             reviewData, reviewOpen, reviewMounts,
             startTracked, endTracked, archiveId, archiveContext, announcedPlies,
             branches: getBranches(), activeBranch: getActiveBranch(), tacticsReturn,
           };
         },
       };`,
    )(Chess, Clock, START_FEN, game, getActiveBranch, getBranches,
      restoreBranches, setActiveBranch, clearBranches, () => {}, { setOrientation: (color) => orientations.push(color) });

    const saved = harness.saveTacticsReturn();
    expect(saved.clock).toEqual({ w: 300000, b: 300000 });
    harness.usePuzzle(saved);
    harness.restoreTacticsReturn();

    expect(harness.state()).toMatchObject({
      fen: originalFen,
      origin: START_FEN,
      myColor: 'b',
      viewColor: 'b',
      clock: { w: 300000, b: 300000 },
      lowAnnounced: { w: false, b: true },
      reviewIndex: 1,
      reviewData: saved.reviewData,
      reviewOpen: true,
      reviewMounts: 1,
      startTracked: true,
      endTracked: false,
      archiveId: 'g-saved',
      archiveContext: { entry: { id: 'g-saved' } },
      announcedPlies: 2,
      activeBranch: { path: [0], ply: 1 },
      tacticsReturn: null,
    });
    expect(harness.state().branches).toEqual(saved.branches);
    expect(game.history().map((move) => move.san)).toEqual(['e4', 'e5']);
    expect(orientations).toEqual(['b']);
  });
});

describe('练习界面', () => {
  it('题库打开和关闭时同步页面与按钮状态', () => {
    const classes = new Set();
    const pressed = [];
    const { paintTacticsColumn } = new Function(
      'tacticsMode', 'els', 'document',
      `${extract('paintTacticsColumn')}
       return { paintTacticsColumn };`,
    )(true, {
      tacticsBtn: { setAttribute: (name, value) => pressed.push([name, value]) },
    }, { body: { classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } } });

    paintTacticsColumn();
    expect(classes.has('practice-open')).toBe(true);
    expect(pressed).toEqual([['aria-pressed', 'true']]);
  });

  it('练习态隐藏钟面，关闭后恢复原局钟', () => {
    const top = { classList: { toggle(name, on) { this.hidden = on; } } };
    const bottom = { classList: { toggle(name, on) { this.hidden = on; } } };
    const { renderClocks } = new Function(
      'clock', 'tacticsMode', 'els',
      `${extract('renderClocks')}
       return { renderClocks };`,
    )({ enabled: true }, true, { clockTop: top, clockBottom: bottom });

    renderClocks();
    expect(top.classList.hidden).toBe(true);
    expect(bottom.classList.hidden).toBe(true);
  });
});

describe('题库面板生命周期', () => {
  it('新局只重置题库，不销毁常驻面板和教练导入区', () => {
    let destroyed = 0;
    let resets = 0;
    const tacticsPanel = {
      destroy: () => { destroyed++; },
      selectAll: () => { resets++; },
    };
    const harness = new Function(
      'tacticsPanel', 'els',
      `let tacticsMode = false;
       let tacticsReturn = null;
       let tacticsViewColor = 'w';
       const detachTacticsBoard = () => {};
       const paintTacticsColumn = () => {};
       ${extract('clearTactics')}
       return { clearTactics, panel: () => tacticsPanel };`,
    )(tacticsPanel, { tacticsDialog: { open: false, close() {} } });

    harness.clearTactics();
    expect(destroyed).toBe(0);
    expect(resets).toBe(1);
    expect(harness.panel()).toBe(tacticsPanel);
  });
});

describe('题库标题语言切换', () => {
  it('分享副标题随语言更新，关闭后普通标题恢复翻译', () => {
    let language = 'zh';
    const messages = {
      '分享题单 · 2 题 · 含答案': 'Shared problem set · 2 problems · solutions included',
      '国际象棋练习': 'Chess practice',
      '完整题库 · 在棋盘上走出答案': 'Full problem set · find the solution on the board',
    };
    const translate = (text) => language === 'en' ? (messages[text] ?? text) : text;
    const title = {
      textContent: '',
      attributes: new Map(),
      setAttribute: (name, value) => title.attributes.set(name, value),
      removeAttribute: (name) => title.attributes.delete(name),
    };
    const step = { textContent: '' };
    const harness = new Function(
      'els', 'setUserText', 'translateText', 'translateUserText',
      `let tacticsHeading = null;
       ${extract('setTacticsHeading')}
       ${extract('renderTacticsHeading')}
       return { setTacticsHeading, renderTacticsHeading };`,
    )(
      { tacticsDialogTitle: title, tacticsDialogStep: step },
      (element, value) => {
        element.setAttribute('data-i18n-skip', '');
        element.textContent = value;
      },
      translate,
      translate,
    );

    harness.setTacticsHeading('基础训练', '分享题单 · 2 题 · 含答案', true);
    expect(title.textContent).toBe('基础训练');
    expect(title.attributes.get('data-i18n-skip')).toBe('');
    language = 'en';
    harness.renderTacticsHeading();
    expect(step.textContent).toBe('Shared problem set · 2 problems · solutions included');
    expect(title.textContent).toBe('基础训练');

    harness.setTacticsHeading('国际象棋练习', '完整题库 · 在棋盘上走出答案');
    expect(title.attributes.has('data-i18n-skip')).toBe(false);
    expect(title.textContent).toBe('Chess practice');
    language = 'zh';
    harness.renderTacticsHeading();
    expect(title.textContent).toBe('国际象棋练习');
    expect(step.textContent).toBe('完整题库 · 在棋盘上走出答案');
  });
});

describe('公开入口与会话隔离', () => {
  // 完整题库从 12-02 起要确认过邮箱的账号（见 requirePlayAccess）；教程里的
  // 「练一练」仍走公开通路，所以下面默认是游客。
  const VERIFIED = { id: 1, verified: true };

  function makeHarness({
    state = 'none', roomCode = null, classCode = null,
    onlineUiState = 'idle', classUiState = 'idle', reviewAnalyzing = false,
    player = null,
  } = {}) {
    const game = new Chess();
    const mounted = [];
    const toasts = [];
    const opens = [];
    const harness = new Function(
      'game', 'BASIC_PROBLEMS', 'learnTopic', 'mounted', 'toasts', 'opens', 'document',
      `let tacticsPanel = null;
       let tacticsMode = false;
       let tacticsReturn = null;
       let tacticsViewColor = 'w';
       let aiToken = 0;
       let thinking = false;
       let analyzing = false;
       let reviewPanel = null;
       let reviewIndex = 1;
       let reviewAnalyzing = ${JSON.stringify(reviewAnalyzing)};
       let onlineUiState = ${JSON.stringify(onlineUiState)};
       let classUiState = ${JSON.stringify(classUiState)};
       let selected = null;
       let loads = 0;
       let saves = 0;
       let clearReviews = 0;
       const mode = 'local';
       const roomGame = { code: ${JSON.stringify(roomCode)} };
       const classSession = { code: ${JSON.stringify(classCode)} };
       const account = {
         player: () => (${JSON.stringify(player)}),
         open: (which) => opens.push(which),
       };
       const coachApp = { state: () => ${JSON.stringify(state)} };
       const saveTacticsReturn = () => { saves++; return { saved: true }; };
       const restoreTacticsReturn = () => {};
       const clearReview = () => { clearReviews++; };
       const loadBoard = (fen) => game.load(fen);
       const renderAll = () => 0;
       const gameFinished = () => false;
       const updateTacticsHighlight = () => {};
       const boardView = { setOrientation: () => {} };
       const attachTacticsBoard = () => {};
       const detachTacticsBoard = () => {};
       const dialogClasses = new Set();
       const dialog = {
         open: false,
         classList: {
           add: (name) => dialogClasses.add(name),
           remove: (name) => dialogClasses.delete(name),
         },
         showModal() { this.open = true; },
         close() { this.open = false; },
       };
       const els = {
         tacticsPanelContainer: {},
         tacticsDialog: dialog,
         tacticsDialogTitle: { textContent: '', removeAttribute() {} },
         tacticsDialogStep: { textContent: '' },
         tacticsBtn: { setAttribute() {} },
       };
       const showToast = (text) => toasts.push(text);
       const translateText = (text) => 'translated:' + text;
       const translateUserText = (text) => 'translated:' + text;
       const setUserText = (element, value) => { element.textContent = value; };
       const mountTacticsPanel = (container, options) => {
         mounted.push(options);
         return {
           setCanManage() {},
           closeShared() {},
           selectAll() {
             selected ??= BASIC_PROBLEMS[0].id;
             loads++;
             options.setFen(BASIC_PROBLEMS[0].fen);
             return true;
           },
           selectLesson(ids) { selected = ids[0]; loads++; return true; },
           getState() { return { currentProblemId: selected }; },
           selectProblemById(id) { selected = id; loads++; return true; },
         };
       };
       tacticsPanel = mountTacticsPanel(els.tacticsPanelContainer, {
         problems: [],
         canManage: coachApp.state() === 'approved',
         setFen: (fen) => {
           if (!tacticsMode) return;
           loadBoard(fen);
         },
         getFen: () => game.fen(),
       });
       ${extract('playAccess')}
       ${extract('requirePlayAccess')}
       ${extract('canManageTactics')}
       ${extract('paintTacticsColumn')}
       ${extract('setTacticsHeading')}
       ${extract('renderTacticsHeading')}
       ${extract('openTactics')}
       ${extract('openPractice')}
       ${extract('closeTactics')}
       return {
         openTactics,
         openPractice,
         closeTactics,
         isOpen: () => tacticsMode,
         fen: () => game.fen(),
         selected: () => selected,
         loads: () => loads,
         saves: () => saves,
         clearReviews: () => clearReviews,
         reviewIndex: () => reviewIndex,
         lessonMode: () => dialogClasses.has('lesson-mode'),
         dialogOpen: () => dialog.open,
         opens: () => opens,
       };`,
    )(game, BASIC_PROBLEMS, learnTopic, mounted, toasts, opens,
      { body: { classList: { toggle() {} } } });
    return { ...harness, mounted, toasts };
  }

  it('未登录公众也能从教程直接进入推荐题', () => {
    const harness = makeHarness();
    expect(harness.openPractice('pieces')).toBe(true);
    expect(harness.isOpen()).toBe(true);
    expect(harness.selected()).toBe('basic-pieces-pawn');
    expect(harness.lessonMode()).toBe(true);
    expect(harness.dialogOpen()).toBe(true);
    expect(harness.reviewIndex()).toBe(null);
    expect(harness.clearReviews()).toBe(1);
    expect(harness.mounted[0]).toMatchObject({ canManage: false, problems: [] });
  });

  it('课件里导入题目不覆盖主棋盘，进入练习后才摆题', () => {
    const harness = makeHarness({ player: VERIFIED });
    const originalFen = harness.fen();
    harness.mounted[0].setFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    expect(harness.fen()).toBe(originalFen);
    expect(harness.loads()).toBe(0);

    harness.openTactics();
    expect(harness.loads()).toBe(1);
    expect(harness.fen()).toBe(BASIC_PROBLEMS[0].fen);
  });

  it('在线对弈或课堂进行中先提示离开，不覆盖题面', () => {
    const cases = [
      ...['creating', 'hosting', 'joining', 'playing'].map((onlineUiState) => ({
        roomCode: 'ROOM1', onlineUiState,
      })),
      ...['creating', 'joining', 'teaching', 'spectating'].map((classUiState) => ({
        classCode: '1234', classUiState,
      })),
    ];
    for (const options of cases) {
      const harness = makeHarness(options);
      harness.openPractice('setup');
      expect(harness.isOpen()).toBe(false);
      expect(harness.loads()).toBe(0);
      expect(harness.saves()).toBe(0);
      expect(harness.toasts[0]).toContain('translated:先离开');
    }
  });

  it('已结束的在线对弈或课堂不再挡住公开练习', () => {
    for (const options of [
      { roomCode: 'ROOM1', onlineUiState: 'ended' },
      { classCode: '1234', classUiState: 'ended' },
    ]) {
      const harness = makeHarness(options);
      expect(harness.openPractice('setup')).toBe(true);
      expect(harness.isOpen()).toBe(true);
      expect(harness.selected()).toBe('basic-setup-e2-e4');
    }
  });

  it('复盘还在计算时先提示，不保存也不覆盖棋盘', () => {
    const harness = makeHarness({ reviewAnalyzing: true });
    harness.openPractice('setup');
    expect(harness.isOpen()).toBe(false);
    expect(harness.loads()).toBe(0);
    expect(harness.saves()).toBe(0);
    expect(harness.toasts[0]).toContain('translated:复盘还在计算');
  });

  it('重开题库会重新载入刚才那道题', () => {
    const harness = makeHarness({ player: VERIFIED });
    harness.openPractice('pieces');
    const loads = harness.loads();
    harness.closeTactics();
    harness.openTactics();
    expect(harness.isOpen()).toBe(true);
    expect(harness.selected()).toBe('basic-pieces-pawn');
    expect(harness.loads()).toBe(loads + 1);
  });

  it('游客点完整题库先送去登录，不开面板也不摆题面', () => {
    const harness = makeHarness();
    harness.openTactics();
    expect(harness.isOpen()).toBe(false);
    expect(harness.loads()).toBe(0);
    expect(harness.dialogOpen()).toBe(false);
    expect(harness.opens()).toEqual(['signin']);
    expect(harness.toasts[0]).toContain('先注册登录');
  });

  it('没确认邮箱的人点完整题库送去账号面板，练一练照样能进', () => {
    const harness = makeHarness({ player: { id: 1, verified: false } });
    harness.openTactics();
    expect(harness.opens()).toEqual(['account']);
    expect(harness.toasts[0]).toContain('邮箱确认之后');
    expect(harness.openPractice('pieces')).toBe(true);
    expect(harness.isOpen()).toBe(true);
  });
});
