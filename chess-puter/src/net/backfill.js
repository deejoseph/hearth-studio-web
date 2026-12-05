/**
 * 棋谱库回填的触发（见 v1/chess_library_backfill.php）。
 *
 * 存档字段是在 #449 那一批才加上的，之前的行没有 ply 数、颜色、复盘数字。
 * 统计端点只读那几列，所以旧行没补过时，面板看到的是「没有对局」这种假空态。
 * 这一步就是把补数的动作挂在登录之后自己跑一次，不摆按钮、不报进度。
 *
 * 三条约束：
 * - 只走 POST + JSON。读取路径（chess_stats.php / chess_library_list.php）不许写库。
 * - 每账号最多一天一轮；失败退到一小时后再试，免得一个坏掉的端点被每次开面板撞一遍。
 * - 任何失败都静默：这里只回结构化结果，界面不为它出半句话。
 */

import { call } from './auth.js';

const STAMP_KEY = 'chess-library-backfill';
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;
const BATCH = 50;
/** 本地库上限 60 局，两批就够；剩下的只是防死循环的天花板。 */
const MAX_BATCHES = 20;
const TIMEOUT_MS = 15000;

/** 没有 localStorage（无痕、被拦、跑在无 DOM 的测试里）时的兜底：这一趟页面内记住。 */
const memoryStamps = new Map();

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function readStamp(playerId) {
  const store = storage();
  if (!store) return memoryStamps.get(playerId) ?? null;
  try {
    const parsed = JSON.parse(store.getItem(stampKey(playerId)));
    return parsed && typeof parsed.at === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

function writeStamp(playerId, stamp) {
  const store = storage();
  if (!store) {
    memoryStamps.set(playerId, stamp);
    return;
  }
  try {
    store.setItem(stampKey(playerId), JSON.stringify(stamp));
  } catch {
    memoryStamps.set(playerId, stamp);
  }
}

// 时间戳按账号存：共用一台设备的人不该被上一个人的那轮挡住。
function stampKey(playerId) {
  return `${STAMP_KEY}:${playerId}`;
}

/**
 * 现在该不该跑一轮。上一轮跑完给一天，没跑完给一小时。
 */
export function backfillDue(playerId, now = Date.now()) {
  const stamp = readStamp(playerId);
  if (!stamp) return true;
  const waited = now - stamp.at;
  return stamp.ok ? waited > DAY_MS : waited > RETRY_MS;
}

async function runRounds(playerId, { fetchImpl, timeoutMs }) {
  let cursor = 0;
  const totals = { scanned: 0, updated: 0, unreadable: 0 };
  for (let round = 0; round < MAX_BATCHES; round += 1) {
    const reply = await call('chess_library_backfill.php', {
      method: 'POST',
      body: { cursor, batch: BATCH },
      fetchImpl,
      timeoutMs,
    });
    if (!reply?.ok) {
      return { ok: false, reason: reply?.code ?? 'network', ...totals };
    }
    totals.scanned += reply.scanned ?? 0;
    totals.updated += reply.updated ?? 0;
    totals.unreadable += reply.unreadable ?? 0;
    if (reply.done === true) return { ok: true, ...totals };
    const next = Number.isSafeInteger(reply.nextCursor) ? reply.nextCursor : null;
    // 游标不往前走就是端点出问题，立刻收手，别在同一批上打转。
    if (next === null || next <= cursor) return { ok: false, reason: 'stalled', ...totals };
    cursor = next;
  }
  return { ok: false, reason: 'capped', ...totals };
}

let running = null;

/**
 * 跑一轮回填；不该跑就什么都不做。返回的 reason 只给测试和排查看，不进界面。
 *
 * 同一账号并发调用共享这一轮：面板打开时正好登录链路也在跑，不会发两遍。
 */
export function ensureBackfilled({ playerId, fetchImpl, now = Date.now(), timeoutMs = TIMEOUT_MS } = {}) {
  if (!Number.isSafeInteger(playerId) || playerId <= 0) {
    return Promise.resolve({ ok: false, reason: 'guest', scanned: 0, updated: 0, unreadable: 0 });
  }
  if (running?.playerId === playerId) return running.promise;
  if (!backfillDue(playerId, now)) {
    return Promise.resolve({ ok: false, reason: 'recent', scanned: 0, updated: 0, unreadable: 0 });
  }
  // 先落时间戳再发请求：这一轮哪怕中途崩了，也不该在同一分钟里再来一次。
  writeStamp(playerId, { at: now, ok: false });
  const promise = runRounds(playerId, { fetchImpl, timeoutMs })
    .then((result) => {
      writeStamp(playerId, { at: now, ok: result.ok });
      return result;
    });
  running = { playerId, promise };
  promise.finally(() => {
    if (running?.promise === promise) running = null;
  });
  return promise;
}
