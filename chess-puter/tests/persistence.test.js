import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  clearGame,
  loadGame,
  parseSavedGame,
  saveGame,
  setGamePlayer,
} from '../src/game/persistence.js';

const mainSource = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

function startupSource() {
  const match = mainSource.match(/function startApp\([^]*?\n\}/)?.[0];
  if (!match) throw new Error('main.js 里找不到 startApp');
  return match;
}

/** 门禁那三个函数：startApp 现在要先读它们，抽出来一起喂进沙箱。 */
function gateSource() {
  const match = mainSource.match(/function playAccess\(\)[^]*?\n(?=\/\* -+ \*\/)/)?.[0];
  if (!match) throw new Error('main.js 里找不到账号门禁的代码段');
  return match;
}

/** The shape main.js writes, which everything here starts from. */
const valid = () => ({
  v: 1,
  mode: 'computer',
  myColor: 'b',
  time: '5+3',
  moves: [['e2', 'e4'], ['e7', 'e5'], ['g7', 'g8', 'q']],
  clock: [298000, 299500],
  clockStack: [[300000, 300000], [298000, 300000], [298000, 299500]],
});

const withSave = (patch) => parseSavedGame({ ...valid(), ...patch });

const game = (myColor = 'w', to = 'e4') => ({
  mode: 'computer',
  myColor,
  time: '5+3',
  moves: [{ from: 'e2', to, promotion: null }],
  clock: { w: 298000, b: 299500 },
  clockStack: [{ w: 300000, b: 300000 }],
});

let storage;

beforeEach(() => {
  storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  });
  setGamePlayer(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('reading a saved game', () => {
  it('accepts what the app writes', () => {
    const saved = parseSavedGame(valid());
    expect(saved).toMatchObject({ mode: 'computer', myColor: 'b', time: '5+3' });
    expect(saved.moves).toEqual([
      { from: 'e2', to: 'e4', promotion: null },
      { from: 'e7', to: 'e5', promotion: null },
      { from: 'g7', to: 'g8', promotion: 'q' },
    ]);
    expect(saved.clock).toEqual({ w: 298000, b: 299500 });
    expect(saved.clockStack).toHaveLength(3);
  });

  it('rejects a save from another format version', () => {
    expect(withSave({ v: 2 })).toBe(null);
    expect(withSave({ v: undefined })).toBe(null);
  });

  it('rejects anything that is not an object', () => {
    for (const junk of [null, undefined, 0, 'x', [], true]) {
      expect(parseSavedGame(junk)).toBe(null);
    }
  });

  it('refuses modes that cannot be resumed', () => {
    // An online game's connection cannot outlive the page, so a save claiming
    // to be one is not something to restore into.
    expect(withSave({ mode: 'online' })).toBe(null);
    expect(withSave({ mode: 'nonsense' })).toBe(null);
    expect(withSave({ mode: 'local' })).not.toBe(null);
  });

  it('refuses a bad side', () => {
    expect(withSave({ myColor: 'white' })).toBe(null);
    expect(withSave({ myColor: null })).toBe(null);
  });

  it('refuses an empty or oversized move list', () => {
    expect(withSave({ moves: [] })).toBe(null);
    expect(withSave({ moves: 'e2e4' })).toBe(null);
    const huge = Array.from({ length: 1001 }, () => ['e2', 'e4']);
    expect(withSave({ moves: huge })).toBe(null);
  });

  it('refuses moves that are not squares', () => {
    expect(withSave({ moves: [['e2', 'e9']] })).toBe(null);
    expect(withSave({ moves: [['j2', 'e4']] })).toBe(null);
    expect(withSave({ moves: [['e2']] })).toBe(null);
    expect(withSave({ moves: [[2, 4]] })).toBe(null);
    expect(withSave({ moves: [['e2', 'e4', 'k']] })).toBe(null);
  });

  it('refuses a time control id that could not be one', () => {
    expect(withSave({ time: 42 })).toBe(null);
    expect(withSave({ time: 'x'.repeat(17) })).toBe(null);
    // Unknown-but-plausible ids get through here and are resolved (to an
    // untimed game) by the caller, so a future control never voids a save.
    expect(withSave({ time: '90+30' })).not.toBe(null);
  });

  it('survives a missing or broken clock', () => {
    expect(withSave({ clock: null }).clock).toBe(null);
    expect(withSave({ clock: [1] }).clock).toBe(null);
    expect(withSave({ clock: ['a', 'b'] }).clock).toBe(null);
    expect(withSave({ clock: [-1, 5] }).clock).toBe(null);
    expect(withSave({ clock: [Infinity, 5] }).clock).toBe(null);
    // A broken clock costs the clock, not the game.
    expect(withSave({ clock: undefined }).moves).toHaveLength(3);
  });

  it('drops an undo stack that does not line up with the moves', () => {
    expect(withSave({ clockStack: [[1, 2]] }).clockStack).toEqual([]);
    expect(withSave({ clockStack: 'nope' }).clockStack).toEqual([]);
    expect(withSave({ clockStack: [[1, 2], [3, 'x'], [5, 6]] }).clockStack).toEqual([]);
    expect(withSave({ clockStack: undefined }).clockStack).toEqual([]);
  });
});

describe('account-specific game saves', () => {
  it('carries the guest save into the account and keeps accounts apart', () => {
    saveGame(game('w', 'e4'));
    setGamePlayer(101);
    saveGame(game('b', 'd4'));
    setGamePlayer(202);

    expect(loadGame()).toBe(null);
    expect([...storage.keys()].sort()).toEqual(['chess-game:101']);

    setGamePlayer(101);
    expect(loadGame()).toMatchObject({ myColor: 'b' });
    expect(loadGame().moves[0]).toMatchObject({ from: 'e2', to: 'd4' });

    // 游客那盘已经搬进 101，退出登录不再把它留在设备上。
    setGamePlayer(null);
    expect(loadGame()).toBe(null);
  });

  it('takes over the guest save only while the account has none', () => {
    saveGame(game('w', 'e4'));
    setGamePlayer(101);

    expect(loadGame()).toMatchObject({ myColor: 'w' });
    expect(loadGame().moves[0]).toMatchObject({ from: 'e2', to: 'e4' });
    expect(storage.has('chess-game:guest')).toBe(false);

    setGamePlayer(null);
    expect(loadGame()).toBe(null);
  });

  it('clears only the current account when a game is discarded', () => {
    saveGame(game('w', 'e4'));
    setGamePlayer(101);
    saveGame(game('b', 'd4'));
    setGamePlayer(202);
    saveGame(game('b', 'e5'));

    clearGame();

    expect(loadGame()).toBe(null);
    expect(storage.has('chess-game:guest')).toBe(false);
    expect(storage.has('chess-game:101')).toBe(true);
    expect(storage.has('chess-game:202')).toBe(false);
  });

  it('drops the old shared save on first identity setup without touching guest data', async () => {
    storage.set('chess-game', JSON.stringify(valid()));
    storage.set('chess-game:guest', JSON.stringify(valid()));
    vi.resetModules();
    const fresh = await import('../src/game/persistence.js');

    fresh.setGamePlayer(null);

    expect(storage.has('chess-game')).toBe(false);
    expect(fresh.loadGame()).toMatchObject({ mode: 'computer', myColor: 'b' });
  });
});

describe('first render after reload', () => {
  function harness(mode, { invited = null, hasSave = false, player = { id: 1, verified: true } } = {}) {
    const calls = [];
    const gate = {
      hidden: true,
      textContent: '',
      classList: {
        toggle: (name, on) => {
          if (name === 'hidden') gate.hidden = Boolean(on);
        },
      },
    };
    // updateModeUi 是沙箱外数的账，所以要一个两边共用的对象，不能靠闭包变量。
    const modeUi = { n: 0 };
    const { startApp, state } = new Function(
      'mode', 'invited', 'enterOnlineIdle', 'enterClassIdle', 'restoreGame', 'newGame',
      'account', 'els', 'showToast', 'updateModeUi', 'modeUi',
      `${gateSource()}
       ${startupSource()}
       return { startApp, state: () => ({ mode, modeUi: modeUi.n }) };`,
    )(
      mode,
      invited,
      (options) => calls.push(['online', options]),
      () => calls.push(['class']),
      () => { calls.push(['restore']); return hasSave; },
      () => calls.push(['new']),
      { player: () => player, open: (which) => calls.push(['open', which]) },
      { playGate: gate },
      (message) => calls.push(['toast', message]),
      () => { modeUi.n++; },
      modeUi,
    );
    return { startApp, calls, gate, state };
  }

  it('initializes the classroom instead of calling the no-op newGame', () => {
    const { startApp, calls } = harness('class');
    startApp();
    expect(calls).toEqual([['class']]);
  });

  it('keeps an online invite in the online idle setup', () => {
    const { startApp, calls } = harness('online', { invited: 'ABCD' });
    startApp();
    expect(calls).toEqual([['online', { inviteCode: 'ABCD' }]]);
  });

  it.each(['computer', 'local'])('starts a new %s game when no save restores', (mode) => {
    const { startApp, calls } = harness(mode);
    startApp();
    expect(calls).toEqual([['restore'], ['new']]);
  });

  it.each(['computer', 'local'])('renders the restored %s game without starting over', (mode) => {
    const { startApp, calls, gate, state } = harness(mode, { hasSave: true });
    startApp();
    expect(calls).toEqual([['restore']]);
    expect(gate.hidden).toBe(true);
    // 放行的人照存档那一档走，startApp 不该替他重刷模式标签。
    expect(state()).toEqual({ mode, modeUi: 0 });
  });

  // 没确认邮箱的人看到的是讲解模式下摆好的棋盘：动不了子（见 movableColorNow），
  // 所以不能让他停在电脑模式上等一手永远不会来的回应。存的模式不动，确认后照旧。
  it.each([[null], [{ id: 1, verified: false }]])('拦下 %j 的启动：换成讲解那盘新棋，并把门禁说明摆出来', (player) => {
    const { startApp, calls, gate, state } = harness('computer', { hasSave: true, player });
    startApp();
    expect(calls).toEqual([['new']]);
    expect(gate.hidden).toBe(false);
    expect(gate.textContent).toContain(player ? '邮箱还没确认' : '注册并确认邮箱');
    // 标签要跟着亮在「讲解」上，否则键还停在存档那一档，看着像棋盘自己死了。
    expect(state()).toEqual({ mode: 'local', modeUi: 1 });
  });

  it('waits for account identity before restoring a game and opening shared courseware', async () => {
    let release;
    const ready = new Promise((resolve) => {
      release = resolve;
    });
    const startApp = vi.fn();
    const refreshAnnotations = vi.fn();
    const openSharedCourseware = vi.fn().mockResolvedValue(undefined);
    const account = { ready, player: () => ({ id: 101 }) };
    const bootstrap = mainSource.match(
      /void account\.ready\.then\(\(\) => \{[\s\S]*?\n\}\);/,
    )?.[0];
    if (!bootstrap) throw new Error('main.js 里找不到等待身份的启动代码');

    const state = new Function(
      'account',
      'identityReady',
      'boardPlayerId',
      'startApp',
      'annotationOverlay',
      'openSharedCourseware',
      `${bootstrap}
       return { ready: () => identityReady, playerId: () => boardPlayerId };`,
    )(account, false, null, startApp, { refresh: refreshAnnotations }, openSharedCourseware);

    expect(startApp).not.toHaveBeenCalled();
    expect(refreshAnnotations).not.toHaveBeenCalled();
    expect(openSharedCourseware).not.toHaveBeenCalled();

    release();
    await ready;
    await Promise.resolve();

    expect(state.ready()).toBe(true);
    expect(state.playerId()).toBe(101);
    expect(refreshAnnotations).toHaveBeenCalledOnce();
    expect(startApp).toHaveBeenCalledOnce();
    expect(openSharedCourseware).toHaveBeenCalledOnce();
  });
});
