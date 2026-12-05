/**
 * 棋谱库回填的前端触发（见 src/net/backfill.js、v1/chess_library_backfill.php）。
 *
 * 这一层没有界面，所以测试盯的是它该不该发、发几次、什么时候收手：
 * 旧行没补分析列时面板会报假空态（见 chess_stats.php），补一次就够；
 * 反过来，一个坏掉的端点不能被每次开面板都撞一遍。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backfillDue, ensureBackfilled } from '../src/net/backfill.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = 1_750_000_000_000;

function fakeStore() {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

let store;
let posts;

/** 按脚本依次回包；脚本用完就重复最后一包。 */
function server(script) {
  posts = [];
  let index = 0;
  return async (url, init) => {
    posts.push({ url, init, body: JSON.parse(init.body ?? '{}') });
    const reply = script[Math.min(index, script.length - 1)];
    index += 1;
    return typeof reply === 'function' ? reply() : { ok: true, status: 200, json: async () => reply };
  }
}

const settled = async () => {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
};

beforeEach(() => {
  store = fakeStore();
  posts = [];
  vi.stubGlobal('localStorage', store);
});

describe('该不该跑这一轮', () => {
  it('没登录就不发请求，也不留时间戳', async () => {
    const fetchImpl = server([{ ok: true, done: true }]);
    const result = await ensureBackfilled({ playerId: null, fetchImpl, now: T0 });
    expect(result.reason).toBe('guest');
    expect(posts.length).toBe(0);
    expect(backfillDue(0, T0)).toBe(true);
    expect(store.map.size).toBe(0);
  });

  it('跑完一轮之后一天内不再跑，隔天再来', async () => {
    const fetchImpl = server([{ ok: true, scanned: 3, updated: 3, unreadable: 0, nextCursor: 3, done: true }]);
    const first = await ensureBackfilled({ playerId: 7, fetchImpl, now: T0 });
    expect([first.ok, first.scanned, first.updated]).toEqual([true, 3, 3]);
    expect(backfillDue(7, T0 + DAY - 1000)).toBe(false);
    const second = await ensureBackfilled({ playerId: 7, fetchImpl, now: T0 + HOUR });
    expect([second.ok, second.reason, posts.length]).toEqual([false, 'recent', 1]);
    expect(backfillDue(7, T0 + DAY + 1000)).toBe(true);
  });

  it('没跑完只隔一小时，坏掉的端点不会被反复撞', async () => {
    const fetchImpl = server([{ ok: false, code: 'service', message: '服务器暂时没响应' }]);
    const result = await ensureBackfilled({ playerId: 7, fetchImpl, now: T0 });
    expect([result.ok, result.reason]).toEqual([false, 'service']);
    expect(backfillDue(7, T0 + HOUR - 1000)).toBe(false);
    expect(backfillDue(7, T0 + HOUR + 1000)).toBe(true);
  });

  it('时间戳按账号存，同设备换人不跟着休息', async () => {
    const fetchImpl = server([{ ok: true, scanned: 1, updated: 1, unreadable: 0, nextCursor: 1, done: true }]);
    await ensureBackfilled({ playerId: 7, fetchImpl, now: T0 });
    expect(backfillDue(7, T0)).toBe(false);
    expect(backfillDue(8, T0)).toBe(true);
    expect([...store.map.keys()]).toEqual(['chess-library-backfill:7']);
  });
});

describe('一轮里发几趟', () => {
  it('只发 POST + JSON，走的是棋谱库那批端点', async () => {
    const fetchImpl = server([{ ok: true, scanned: 0, updated: 0, unreadable: 0, nextCursor: 0, done: true }]);
    await ensureBackfilled({ playerId: 7, fetchImpl, now: T0 });
    expect(posts.length).toBe(1);
    expect(posts[0].url).toBe('/api/v1/chess_library_backfill.php');
    expect(posts[0].init.method).toBe('POST');
    expect(posts[0].init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(posts[0].init.credentials).toBe('same-origin');
    expect(posts[0].body).toEqual({ cursor: 0, batch: 50 });
  });

  it('照 nextCursor 往前推，把每批的数累起来', async () => {
    const fetchImpl = server([
      { ok: true, scanned: 50, updated: 12, unreadable: 1, nextCursor: 50, done: false },
      { ok: true, scanned: 9, updated: 4, unreadable: 0, nextCursor: 59, done: false },
      { ok: true, scanned: 0, updated: 0, unreadable: 0, nextCursor: 59, done: true },
    ]);
    const result = await ensureBackfilled({ playerId: 7, fetchImpl, now: T0 });
    expect(posts.map((post) => post.body.cursor)).toEqual([0, 50, 59]);
    expect([result.scanned, result.updated, result.unreadable]).toEqual([59, 16, 1]);
    expect(result.ok).toBe(true);
  });

  it('游标不往前走就收手，不在同一批上打转', async () => {
    const fetchImpl = server([{ ok: true, scanned: 50, updated: 0, unreadable: 0, nextCursor: 0, done: false }]);
    const result = await ensureBackfilled({ playerId: 7, fetchImpl, now: T0 });
    expect(posts.length).toBe(1);
    expect([result.ok, result.reason]).toEqual([false, 'stalled']);
  });

  it('一直不 done 也有天花板，不会转个不停', async () => {
    const fetchImpl = server(Array.from({ length: 40 }, (_, index) => ({
      ok: true, scanned: 50, updated: 1, unreadable: 0, nextCursor: (index + 1) * 50, done: false,
    })));
    const result = await ensureBackfilled({ playerId: 7, fetchImpl, now: T0 });
    expect(posts.length).toBe(20);
    expect([result.ok, result.reason]).toEqual([false, 'capped']);
  });

  it('同一账号同时问两次只跑一轮，两拿同一个结果', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const fetchImpl = async (url, init) => {
      posts.push({ url, init, body: JSON.parse(init.body ?? '{}') });
      await gate;
      return { ok: true, status: 200, json: async () => ({ ok: true, scanned: 2, updated: 2, unreadable: 0, nextCursor: 2, done: true }) };
    };
    const one = ensureBackfilled({ playerId: 7, fetchImpl, now: T0 });
    const two = ensureBackfilled({ playerId: 7, fetchImpl, now: T0 });
    release();
    const [a, b] = await Promise.all([one, two]);
    expect(posts.length).toBe(1);
    expect(a).toEqual(b);
    await settled();
  });

  it('存储被拦下也不发第二遍：这一趟页面里记住', async () => {
    vi.stubGlobal('localStorage', undefined);
    const fetchImpl = server([{ ok: true, scanned: 1, updated: 1, unreadable: 0, nextCursor: 1, done: true }]);
    await ensureBackfilled({ playerId: 9, fetchImpl, now: T0 });
    const again = await ensureBackfilled({ playerId: 9, fetchImpl, now: T0 + 1000 });
    expect(again.reason).toBe('recent');
    expect(posts.length).toBe(1);
    expect(backfillDue(9, T0 + HOUR)).toBe(false);
    expect(backfillDue(9, T0 + DAY + 1)).toBe(true);
  });
});
