import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  MAX_GAMES,
  addEntry,
  clearLibrary,
  clearLibraryEverywhere,
  getLibrarySyncState,
  loadLibrary,
  parseEntry,
  pendingLibraryCount,
  pushToServer,
  removeEntry,
  setLibraryPlayer,
  syncFromServer,
} from '../src/game/library.js';

/**
 * The storage layer of 棋谱库: what a finished game has to look like to be
 * kept, and what comes back out. The key is 'chess-library', which is a stored
 * name rather than interface text, so it is spelled out here too.
 */
const KEY = 'chess-library:1';
const GUEST_KEY = 'chess-library:guest';

/** The shape main.js writes when a game ends. */
const valid = () => ({
  v: 2,
  id: 'g1',
  at: 1766000000000,
  mode: 'computer',
  level: 'medium',
  sans: ['e4', 'e5', 'Qh5'],
  result: '1-0',
  white: 'Player',
  black: 'Computer (Medium)',
  control: [300000, 3000],
  termination: 'normal',
});

const withPatch = (patch) => parseEntry({ ...valid(), ...patch });

function fakeStore(rows = {}) {
  const data = new Map(Object.entries(rows));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    /** What a reload would find under the library's own key. */
    written: () => (data.has(KEY) ? JSON.parse(data.get(KEY)) : null),
  };
}

let store;

beforeEach(() => {
  store = fakeStore();
  vi.stubGlobal('localStorage', store);
  setLibraryPlayer(1);
});

afterEach(() => {
  setLibraryPlayer(null);
  vi.unstubAllGlobals();
});

describe('account isolation', () => {
  it('keeps each player in a separate bucket', () => {
    addEntry(valid());
    setLibraryPlayer(2);
    expect(loadLibrary()).toEqual([]);
    addEntry({ ...valid(), id: 'g2' });
    expect(loadLibrary().map((entry) => entry.id)).toEqual(['g2']);
    setLibraryPlayer(1);
    expect(loadLibrary().map((entry) => entry.id)).toEqual(['g1']);
  });

  it('moves a signed-out game into the account once, and never again', () => {
    addEntry(valid());
    setLibraryPlayer(null);
    expect(loadLibrary()).toEqual([]);
    // at 要早于 g1：两盘同 at 时排序落到 revision，而 revision 取的是 Date.now()，
    // 先后只隔一毫秒就会翻转断言。
    addEntry({ ...valid(), id: 'guest', at: 1765999999000 });
    expect(loadLibrary().map((entry) => entry.id)).toEqual(['guest']);
    // 游客 → 账号：这一盘并进来，并且排进待上传，换设备也还在。
    setLibraryPlayer(1);
    expect(loadLibrary().map((entry) => entry.id)).toEqual(['g1', 'guest']);
    expect(store.getItem(GUEST_KEY)).toBe(null);
    expect(JSON.parse(store.getItem('chess-library:pending:1')).guest).toMatchObject({ id: 'guest' });
    // 搬完就空了：再登出登录不会凭空多出一盘，也不会送给下一个人。
    setLibraryPlayer(null);
    expect(loadLibrary().map((entry) => entry.id)).toEqual([]);
    setLibraryPlayer(1);
    expect(loadLibrary().map((entry) => entry.id)).toEqual(['g1', 'guest']);
    setLibraryPlayer(2);
    expect(loadLibrary()).toEqual([]);
  });

  it('does not let a guest copy resurrect a game the account deleted', () => {
    const g = valid();
    store.setItem('chess-library:1', JSON.stringify([]));
    store.setItem('chess-library:deleted:1', JSON.stringify({ g1: { id: 'g1', revision: g.at + 10 } }));
    store.setItem(GUEST_KEY, JSON.stringify([g]));
    setLibraryPlayer(null);
    setLibraryPlayer(1);

    expect(loadLibrary()).toEqual([]);
    expect(store.getItem(GUEST_KEY)).toBe(null);
    expect(JSON.parse(store.getItem('chess-library:pending:1') ?? 'null')).toBe(null);
  });

  it('removes the old shared cache instead of assigning it to an account', () => {
    store.setItem('chess-library', JSON.stringify([valid()]));
    setLibraryPlayer(2);
    expect(store.getItem('chess-library')).toBe(null);
    expect(loadLibrary()).toEqual([]);
  });

  it('clears only the current account', () => {
    addEntry(valid());
    setLibraryPlayer(2);
    addEntry({ ...valid(), id: 'g2' });
    clearLibrary();
    expect(loadLibrary()).toEqual([]);
    setLibraryPlayer(1);
    expect(loadLibrary().map((entry) => entry.id)).toEqual(['g1']);
  });

  it('does not merge a late server reply into the next account', async () => {
    let release;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { release = resolve; })));
    const pending = syncFromServer();
    await Promise.resolve();
    setLibraryPlayer(2);
    addEntry({ ...valid(), id: 'g2' });
    release({ ok: true, status: 200, json: async () => ({ ok: true, games: [valid()] }) });
    await pending;
    expect(loadLibrary().map((entry) => entry.id)).toEqual(['g2']);
    setLibraryPlayer(1);
    expect(loadLibrary()).toEqual([]);
  });

  it('syncs server games into the current account only', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, games: [valid()] }),
    })));
    await syncFromServer();
    expect(loadLibrary().map((entry) => entry.id)).toEqual(['g1']);
    expect(store.getItem(GUEST_KEY)).toBe(null);
    setLibraryPlayer(null);
    expect(loadLibrary()).toEqual([]);
  });
});

describe('parseEntry', () => {
  it('accepts what the app writes and revives the clock', () => {
    const entry = parseEntry(valid());
    expect(entry).toMatchObject({
      id: 'g1',
      at: 1766000000000,
      mode: 'computer',
      level: 'medium',
      result: '1-0',
      white: 'Player',
      black: 'Computer (Medium)',
      termination: 'normal',
    });
    expect(entry.control).toEqual({ initial: 300000, increment: 3000 });
    expect(entry.sans).toEqual(['e4', 'e5', 'Qh5']);
  });

  it('copies the move list rather than adopting it', () => {
    const source = valid();
    const entry = parseEntry(source);
    entry.sans.push('Bc4');
    expect(source.sans).toHaveLength(3);
  });

  it('recognizes v1 provenance and a preserved marker in normalized v2 records', () => {
    expect(withPatch({ v: 1, legacy: false })).toMatchObject({ legacy: true, startFen: null });
    expect(withPatch({ legacy: true })).toMatchObject({ legacy: true });
    expect(withPatch({ legacy: false }).legacy).toBe(false);
    expect(withPatch({ legacy: undefined }).legacy).toBe(false);
    expect(withPatch({ legacy: 'true' })).toBe(null);
    expect(withPatch({ legacy: 1 })).toBe(null);
  });

  it('rejects another version and anything that is not an object', () => {
    expect(withPatch({ v: 3 })).toBe(null);
    expect(withPatch({ v: undefined })).toBe(null);
    for (const junk of [null, undefined, 0, 'x', [], true]) {
      expect(parseEntry(junk)).toBe(null);
    }
  });

  it('rejects an id that cannot identify a row', () => {
    expect(withPatch({ id: '' })).toBe(null);
    expect(withPatch({ id: 42 })).toBe(null);
    expect(withPatch({ id: 'x'.repeat(41) })).toBe(null);
  });

  it('rejects a moment that is not one', () => {
    expect(withPatch({ at: 0 })).toBe(null);
    expect(withPatch({ at: -1 })).toBe(null);
    expect(withPatch({ at: 'soon' })).toBe(null);
    expect(withPatch({ at: NaN })).toBe(null);
  });

  it('refuses modes and results that the board cannot produce', () => {
    expect(withPatch({ mode: 'nonsense' })).toBe(null);
    expect(withPatch({ mode: null })).toBe(null);
    expect(withPatch({ result: '10-0' })).toBe(null);
    expect(withPatch({ result: 'white' })).toBe(null);
    // The three that are never resumed are still games that happened.
    for (const mode of ['computer', 'local', 'online']) {
      expect(withPatch({ mode })).not.toBe(null);
    }
  });

  it('refuses names or a termination that could not be one', () => {
    expect(withPatch({ white: 'x'.repeat(121) })).toBe(null);
    expect(withPatch({ black: 42 })).toBe(null);
    expect(withPatch({ termination: 'x'.repeat(25) })).toBe(null);
  });

  it('refuses a move list that is not one', () => {
    expect(withPatch({ sans: [] })).toBe(null);
    expect(withPatch({ sans: 'e4' })).toBe(null);
    expect(withPatch({ sans: ['e4', 5] })).toBe(null);
    expect(withPatch({ sans: ['', 'e4'] })).toBe(null);
    expect(withPatch({ sans: ['x'.repeat(13)] })).toBe(null);
    expect(withPatch({ sans: Array.from({ length: 1001 }, () => 'e4') })).toBe(null);
  });

  it('keeps a game whose level or clock is missing or broken', () => {
    // The level only ever captions a row, and an untimed game is a normal
    // thing to have played — neither is a reason to lose the scoresheet.
    expect(withPatch({ level: null }).level).toBe(null);
    expect(withPatch({ level: undefined }).level).toBe(null);
    expect(withPatch({ level: 'x'.repeat(13) }).level).toBe(null);
    expect(withPatch({ control: null }).control).toBe(null);
    expect(withPatch({ control: [300000] }).control).toBe(null);
    expect(withPatch({ control: ['a', 'b'] }).control).toBe(null);
    expect(withPatch({ control: [-1, 0] }).control).toBe(null);
  });
});

describe('loadLibrary', () => {
  it('is empty when nothing is stored, or what is stored is not a list', () => {
    expect(loadLibrary()).toEqual([]);
    store.setItem(KEY, 'not json');
    expect(loadLibrary()).toEqual([]);
    store.setItem(KEY, JSON.stringify({ mode: 'computer' }));
    expect(loadLibrary()).toEqual([]);
  });

  it('opens legacy v1 rows but marks that their starting position is unknown', () => {
    store.setItem(KEY, JSON.stringify([{ ...valid(), v: 1, startFen: undefined }]));
    expect(loadLibrary()[0]).toMatchObject({ id: 'g1', startFen: null, legacy: true });
  });

  it('comes back newest first, whoever wrote them in what order', () => {
    store.setItem(
      KEY,
      JSON.stringify([
        { ...valid(), id: 'old', at: 1000 },
        { ...valid(), id: 'new', at: 3000 },
        { ...valid(), id: 'middle', at: 2000 },
      ]),
    );
    expect(loadLibrary().map((entry) => entry.id)).toEqual(['new', 'middle', 'old']);
  });

  it('caps the list at the documented length', () => {
    store.setItem(
      KEY,
      JSON.stringify(
        Array.from({ length: MAX_GAMES + 10 }, (_, i) => ({ ...valid(), id: `g${i}`, at: i })),
      ),
    );
    const loaded = loadLibrary();
    expect(loaded).toHaveLength(MAX_GAMES);
    // The ones that go are the oldest, not a slice of whatever order arrived.
    expect(loaded[0].id).toBe(`g${MAX_GAMES + 9}`);
    expect(loaded.at(-1).id).toBe('g10');
  });

  it('is empty where storage is denied', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadLibrary()).toEqual([]);
  });
});

describe('addEntry', () => {
  it('puts the new game first and writes it down', () => {
    addEntry({ ...valid(), id: 'old', at: 1000 });
    const list = addEntry({ ...valid(), id: 'new', at: 2000 });
    expect(list.map((entry) => entry.id)).toEqual(['new', 'old']);
    expect(store.written().map((entry) => entry.id)).toEqual(['new', 'old']);
  });

  it('replaces a game that ends a second time', () => {
    // A flag fall undone and played out to mate is one game, and the row must
    // end up holding the moves that were actually played.
    addEntry({ ...valid(), id: 'g1', sans: ['e4', 'e5'], result: '0-1' });
    const list = addEntry({ ...valid(), id: 'g1', sans: ['e4', 'e5', 'Qh5'], result: '1-0' });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ result: '1-0', sans: ['e4', 'e5', 'Qh5'] });
  });

  it('stamps the current format version, so what it writes reads back', () => {
    const list = addEntry(valid());
    expect(store.written()[0].v).toBe(2);
    expect(loadLibrary()).toEqual(list);
  });

  it('writes the clock back as the pair it was read from', () => {
    // parseEntry expands [300000, 3000] into the object the PGN writer wants;
    // storing that object again would read back as an untimed game.
    addEntry(valid());
    expect(store.written()[0].control).toEqual([300000, 3000]);
    expect(loadLibrary()[0].control).toEqual({ initial: 300000, increment: 3000 });
  });

  it('keeps legacy provenance when a v1 row is rewritten as v2', () => {
    addEntry(parseEntry({ ...valid(), v: 1 }));
    expect(store.written()[0]).toMatchObject({ v: 2, legacy: true, startFen: null });
    expect(JSON.parse(store.getItem('chess-library:pending:1')).g1).toMatchObject({ v: 2, legacy: true });
    expect(loadLibrary()[0].legacy).toBe(true);
  });

  it('refuses to store an entry that is not a game', () => {
    addEntry({ ...valid(), mode: 'nonsense' });
    expect(store.written()).toBe(null);
    expect(loadLibrary()).toEqual([]);
  });

  it('still returns the list when storage refuses to hold it', () => {
    const full = fakeStore();
    full.setItem = () => {
      throw new Error('quota');
    };
    vi.stubGlobal('localStorage', full);
    const list = addEntry(valid());
    expect(list.map((entry) => entry.id)).toEqual(['g1']);
    expect(full.written()).toBe(null);
  });

  it('trims to the cap as games pile up', () => {
    for (let i = 0; i < MAX_GAMES + 5; i++) {
      addEntry({ ...valid(), id: `g${i}`, at: i });
    }
    const loaded = loadLibrary();
    expect(loaded).toHaveLength(MAX_GAMES);
    expect(loaded[0].id).toBe(`g${MAX_GAMES + 4}`);
    expect(loaded.some((entry) => entry.id === 'g0')).toBe(false);
  });
});

describe('clearLibrary', () => {
  it('takes the whole list with it', () => {
    addEntry(valid());
    expect(loadLibrary()).toHaveLength(1);
    clearLibrary();
    expect(loadLibrary()).toEqual([]);
    expect(store.written()).toBe(null);
  });

  it('does nothing where there is no storage', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(() => clearLibrary()).not.toThrow();
  });
});

const review = () => ({
  sans: ['e4', 'e5', 'Qh5'],
  fens: Array.from({ length: 4 }, () => '8/8/8/8/8/8/8/8 w - - 0 1'),
  results: [
    { classification: 'best', ply: 0 },
    { classification: 'good', ply: 1 },
    { classification: 'mistake', ply: 2 },
  ],
});

const response = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

describe('lossless v2 records', () => {
  it('keeps the starting position, nested variations, review and revision', () => {
    const entry = addEntry({
      ...valid(),
      startFen: '8/8/8/8/8/8/8/8 w - - 0 1',
      variations: [{ branchIndex: 1, moves: ['e5'], children: [{ branchIndex: 2, moves: ['Qh5'], children: [] }] }],
      review: review(),
    })[0];
    expect(loadLibrary()[0]).toMatchObject({
      startFen: entry.startFen,
      variations: entry.variations,
      review: entry.review,
      revision: entry.revision,
    });
  });

  it('keeps the opening label through a write and a reload', () => {
    const entry = addEntry({ ...valid(), opening: { eco: 'c50', name: 'Italian Game' } })[0];
    expect(entry.opening).toEqual({ eco: 'C50', name: 'Italian Game' });
    expect(loadLibrary()[0].opening).toEqual({ eco: 'C50', name: 'Italian Game' });
  });

  it('drops an unrecognizable opening instead of losing the game', () => {
    expect(parseEntry({ ...valid(), opening: { eco: 'F00', name: 'x' } }).opening).toBe(null);
    expect(parseEntry({ ...valid(), opening: { eco: 'C50' } }).opening).toBe(null);
    expect(parseEntry({ ...valid(), opening: 'C50' }).opening).toBe(null);
    expect(parseEntry(valid()).opening).toBe(null);
  });

  it('keeps which side of the board this device played', () => {
    const entry = addEntry({ ...valid(), result: '0-1', color: 'b' })[0];
    expect(entry.color).toBe('b');
    expect(loadLibrary()[0].color).toBe('b');
    expect(parseEntry({ ...valid(), color: 'white' }).color).toBe(null);
    expect(parseEntry(valid()).color).toBe(null);
  });

  it('rejects reviews attached to a different main line and malformed branches', () => {
    expect(parseEntry({ ...valid(), review: { ...review(), sans: ['d4'] } })).toBe(null);
    expect(parseEntry({ ...valid(), variations: [{ branchIndex: -1, moves: ['e5'] }] })).toBe(null);
    expect(parseEntry({ ...valid(), review: { ...review(), fens: ['bad', ...review().fens.slice(1)] } })).not.toBe(null);
  });

  it('increases revisions when a saved game is edited', () => {
    const first = addEntry(valid())[0];
    const second = addEntry({ ...valid(), variations: [{ branchIndex: 1, moves: ['e5'], children: [] }] })[0];
    expect(second.revision).toBeGreaterThan(first.revision);
  });
});

describe('sync outbox and conflicts', () => {
  it('keeps legacy provenance through save and a fresh device sync', async () => {
    let normalized = null;
    const modern = { ...valid(), id: 'modern', at: 1766000001000, legacy: false };
    const fetch = vi.fn(async (_url, options) => {
      if (options?.method === 'GET') return response({ ok: true, games: [normalized, modern] });
      normalized = { ...JSON.parse(options.body), legacy: true };
      return response({ ok: true, game: normalized });
    });
    vi.stubGlobal('fetch', fetch);

    addEntry(parseEntry({ ...valid(), v: 1 }));
    expect(await pushToServer(loadLibrary()[0])).toBe(true);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ v: 2, legacy: true });
    expect(loadLibrary()[0].legacy).toBe(true);

    setLibraryPlayer(2);
    await syncFromServer();
    expect(loadLibrary().find((entry) => entry.id === 'g1')).toMatchObject({ legacy: true, startFen: null });
    expect(loadLibrary().find((entry) => entry.id === 'modern').legacy).toBe(false);
  });

  it('keeps an unsynced game beyond the 60-game cache and retries it', async () => {
    const latest = { ...valid(), id: 'latest', at: Date.now() + 10000 };
    addEntry(latest);
    const saved = loadLibrary()[0];
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({ ok: false, code: 'network' }, 503))
      .mockResolvedValueOnce(response({ ok: true, games: [] }))
      .mockResolvedValueOnce(response({ ok: true, game: saved }))
      .mockResolvedValueOnce(response({ ok: true, games: [] }));
    vi.stubGlobal('fetch', fetch);
    await syncFromServer();
    expect(loadLibrary().map((entry) => entry.id)).toEqual(['latest']);
    expect(pendingLibraryCount()).toBe(1);
    expect(getLibrarySyncState().code).toBe('network');
    await syncFromServer();
    expect(JSON.parse(fetch.mock.calls.at(-2)[1].body).id).toBe('latest');
    expect(pendingLibraryCount()).toBe(0);
  });

  it('adopts a newer server record instead of overwriting it with stale pending data', async () => {
    const fetch = vi.fn().mockResolvedValue(response({
      ok: false,
      code: 'conflict',
      game: { ...valid(), revision: Date.now() + 10000, result: '0-1' },
    }, 409));
    vi.stubGlobal('fetch', fetch);
    addEntry(valid());
    await syncFromServer();
    expect(loadLibrary()[0].result).toBe('0-1');
    expect(pendingLibraryCount()).toBe(0);
    expect(getLibrarySyncState().code).toBe('conflict');
  });

  it('keeps different local content when revisions collide', async () => {
    const local = addEntry(valid())[0];
    const remote = { ...valid(), revision: local.revision, result: '0-1' };
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({ ok: false, code: 'conflict', game: remote }, 409))
      .mockResolvedValueOnce(response({ ok: true, games: [remote] }));
    vi.stubGlobal('fetch', fetch);
    await syncFromServer();
    expect(loadLibrary()[0].result).toBe('1-0');
    expect(pendingLibraryCount()).toBe(1);
    expect(getLibrarySyncState()).toEqual({ code: 'conflict', conflicts: ['g1'] });
  });

  it('does not let an old tombstone delete a newer local revision', async () => {
    const local = addEntry(valid())[0];
    const fetch = vi.fn().mockResolvedValue(response({
      ok: true,
      games: [{ v: 2, id: 'g1', deleted: true, revision: local.revision - 1 }],
    }));
    vi.stubGlobal('fetch', fetch);
    await syncFromServer();
    expect(loadLibrary().map((entry) => entry.id)).toEqual(['g1']);
  });

  it('keeps a failed single deletion as a tombstone until it syncs', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ ok: false, code: 'network' }, 503)));
    addEntry(valid());
    expect(await removeEntry('g1')).toBe(false);
    expect(loadLibrary()).toEqual([]);
    expect(getLibrarySyncState().code).toBe('network');
    expect(store.getItem('chess-library:deleted:1')).toContain('g1');
  });

  it('stops pulling when a server clear fails, so old games do not reappear', async () => {
    const fetch = vi.fn().mockResolvedValue(response({ ok: false, code: 'network' }, 503));
    vi.stubGlobal('fetch', fetch);
    addEntry(valid());
    expect(await clearLibraryEverywhere()).toBe(false);
    await syncFromServer();
    expect(loadLibrary()).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.every(([url]) => url.includes('chess_library_delete.php'))).toBe(true);
  });
});
