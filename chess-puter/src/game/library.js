import { call } from '../net/auth.js';

const KEY = 'chess-library';
const LEGACY_KEY = KEY;
const FORMAT = 2;
const MAX_PLIES = 1000;
const MAX_BRANCH_NODES = 500;
const MAX_BRANCH_MOVES = 10000;
const MAX_FEN_LENGTH = 100;
const MODES = ['computer', 'local', 'online'];
const RESULTS = ['1-0', '0-1', '1/2-1/2', '*'];
const CLASSIFICATIONS = ['best', 'good', 'inaccuracy', 'mistake', 'blunder'];

let playerId = null;
let identityVersion = 0;
let initialized = false;
let syncState = { code: null, conflicts: [] };

function keyFor(id) {
  return `${KEY}:${id ?? 'guest'}`;
}

function storageKey() {
  return keyFor(playerId);
}

function pendingKey() {
  return `${KEY}:pending:${playerId ?? 'guest'}`;
}

function tombstoneKey() {
  return `${KEY}:deleted:${playerId ?? 'guest'}`;
}

function clearKey() {
  return `${KEY}:clear:${playerId ?? 'guest'}`;
}

/**
 * 游客期间存档的对局并进账号桶，然后搬空游客桶 —— 一次性。
 * 同一个 id 两边都有时按 revision 取胜的那份，账号在这边删过的棋不借游客的壳回来。
 * 并进来的对局记进 pending，下一次同步把它们传上服务器，换设备也还在。
 */
function adoptGuestLibrary() {
  const guestKey = keyFor(null);
  let raw = null;
  try {
    raw = localStorage.getItem(guestKey);
    if (raw === null) return;
    raw = JSON.parse(raw);
  } catch {
    // 读不开 ≠ 没有：游客桶原样留着，下次登录再并。
    return;
  }
  try {
    if (Array.isArray(raw)) {
      const clearedAt = clearRevision();
      const tombstones = loadTombstones();
      const byId = new Map(loadLibrary().map((entry) => [entry.id, entry]));
      const fresh = [];
      for (const item of raw) {
        const guest = parseEntry(item);
        if (!guest || guest.revision <= clearedAt) continue;
        if ((tombstones[guest.id]?.revision ?? 0) >= guest.revision) continue;
        const mine = byId.get(guest.id);
        if (mine && mine.revision >= guest.revision) continue;
        byId.set(guest.id, guest);
        fresh.push(guest);
      }
      const merged = [...byId.values()]
        .sort((a, b) => b.at - a.at || b.revision - a.revision)
        .slice(0, MAX_GAMES);
      if (fresh.length) {
        writeEntries(merged);
        const pending = loadPending();
        for (const entry of fresh) {
          if ((pending[entry.id]?.revision ?? 0) < entry.revision) pending[entry.id] = entry;
        }
        savePending(pending);
      }
    }
    for (const key of [guestKey, `${KEY}:pending:guest`, `${KEY}:deleted:guest`, `${KEY}:clear:guest`]) {
      localStorage.removeItem(key);
    }
  } catch {
    // 存储被拦下：同上，留给下一次。
  }
}

export function setLibraryPlayer(id) {
  const next = Number.isSafeInteger(id) && id > 0 ? String(id) : null;
  if (initialized && next === playerId) return;
  const wasGuest = playerId === null;
  initialized = true;
  playerId = next;
  identityVersion += 1;
  syncState = { code: null, conflicts: [] };
  // 只认「游客 → 账号」这一个方向，账号之间、账号退成游客都不搬。
  if (wasGuest && next !== null) adoptGuestLibrary();
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(LEGACY_KEY);
  } catch {
    // Storage may be blocked.
  }
}

export const MAX_GAMES = 60;

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function readJson(key, fallback) {
  const store = storage();
  if (!store) return fallback;
  try {
    return JSON.parse(store.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  const store = storage();
  if (!store) return false;
  try {
    if (value === null) store.removeItem(key);
    else store.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function isMs(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isRevision(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function parseControl(value) {
  if (!Array.isArray(value) && value && typeof value === 'object') {
    value = [value.initial, value.increment];
  }
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [initial, increment] = value;
  if (!isMs(initial) || !isMs(increment)) return null;
  return { initial, increment };
}

function parseSanList(value, { allowEmpty = false, max = MAX_PLIES } = {}) {
  if (!Array.isArray(value) || value.length > max || (!allowEmpty && value.length === 0)) return null;
  const list = [];
  for (const san of value) {
    if (typeof san !== 'string' || san === '' || san.length > 12) return null;
    list.push(san);
  }
  return list;
}

function parseBranches(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  const budget = { nodes: 0, moves: 0 };
  const visit = (list, depth) => {
    if (!Array.isArray(list) || depth > 12) return null;
    const out = [];
    for (const branch of list) {
      if (!branch || typeof branch !== 'object') return null;
      if (!Number.isInteger(branch.branchIndex) || branch.branchIndex < 0 || branch.branchIndex > MAX_PLIES) return null;
      const moves = parseSanList(branch.moves);
      if (!moves) return null;
      budget.nodes += 1;
      budget.moves += moves.length;
      if (budget.nodes > MAX_BRANCH_NODES || budget.moves > MAX_BRANCH_MOVES) return null;
      const children = visit(branch.children === undefined ? [] : branch.children, depth + 1);
      if (!children) return null;
      out.push({ branchIndex: branch.branchIndex, moves, children });
    }
    return out;
  };
  return visit(value, 0);
}

function parseReview(value, sans) {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== 'object') return null;
  const reviewSans = parseSanList(value.sans, { allowEmpty: true });
  if (!Array.isArray(value.fens) || value.fens.length > MAX_PLIES + 1) return null;
  const fens = value.fens.map((fen) => typeof fen === 'string' && fen.length <= MAX_FEN_LENGTH ? fen : null);
  if (!reviewSans || fens.some((fen) => fen === null) || reviewSans.length !== sans.length) return null;
  if (reviewSans.some((san, index) => san !== sans[index])) return null;
  if (fens.length !== sans.length + 1) return null;
  if (!Array.isArray(value.results) || value.results.length !== sans.length) return null;
  const results = value.results.map((result, index) => {
    if (!result || typeof result !== 'object') return null;
    if (!CLASSIFICATIONS.includes(result.classification)) return null;
    const out = { classification: result.classification };
    for (const key of ['loss', 'evalBefore', 'evalAfter']) {
      if (result[key] !== undefined) {
        if (!Number.isFinite(result[key])) return null;
        out[key] = result[key];
      }
    }
    for (const key of ['fen', 'fenBefore']) {
      if (result[key] !== undefined) {
        if (typeof result[key] !== 'string' || result[key].length > MAX_FEN_LENGTH) return null;
        out[key] = result[key];
      }
    }
    for (const key of ['move', 'bestMove', 'topLine']) {
      if (result[key] !== undefined) {
        if (typeof result[key] !== 'string' || result[key].length > 12) return null;
        out[key] = result[key];
      }
    }
    if (result.ply !== undefined) {
      if (!Number.isInteger(result.ply) || result.ply !== index) return null;
      out.ply = result.ply;
    }
    return out;
  });
  return results.some((result) => result === null) ? null : { results, sans: reviewSans, fens };
}

// 开局标签：只认 [A-E]xx 的 ECO 码。认不出来就整个丢掉，不退回「未知开局」——
// 服务端同样按丢掉处理，两边口径要一致。
function parseOpening(value) {
  if (!value || typeof value !== 'object') return null;
  const eco = typeof value.eco === 'string' ? value.eco.toUpperCase() : '';
  const name = typeof value.name === 'string' ? value.name : '';
  if (!/^[A-E][0-9]{2}$/.test(eco) || !name || name.length > 120) return null;
  return { eco, name };
}

// 本设备执的那一方。讲解模式（local）两边是同一个人，没有「我方」，所以是 null。
// 认不出来也只丢这个字段：战绩要能算才算，算不了不能把整局存档丢掉。
function parseColor(value) {
  return value === 'w' || value === 'b' ? value : null;
}

export function parseEntry(data) {
  if (!data || typeof data !== 'object' || ![1, FORMAT].includes(data.v)) return null;
  if (data.legacy !== undefined && typeof data.legacy !== 'boolean') return null;
  if (typeof data.id !== 'string' || data.id === '' || data.id.length > 40) return null;
  if (!Number.isFinite(data.at) || data.at <= 0) return null;
  // 来源：v1 早于上传功能，一律 played，不采信 payload；v2 缺省也按 played
  // （上传上线前写下的本地存档没有这个字段）。上传的棋谱没有平台模式，
  // mode 必须是 null —— 和服务端同一个口径。
  const origin = data.v === 1 ? 'played' : (data.origin ?? 'played');
  if (origin !== 'played' && origin !== 'imported') return null;
  const mode = data.mode ?? null;
  if (origin === 'imported' ? mode !== null : !MODES.includes(mode)) return null;
  if (!RESULTS.includes(data.result)) return null;
  if (typeof data.white !== 'string' || data.white.length > 120) return null;
  if (typeof data.black !== 'string' || data.black.length > 120) return null;
  if (typeof data.termination !== 'string' || data.termination.length > 24) return null;
  const sans = parseSanList(data.sans);
  if (!sans) return null;

  let startFen = null;
  let variations = [];
  let review = null;
  let opening = null;
  if (data.v === FORMAT) {
    if (data.startFen !== undefined && data.startFen !== null) {
      if (typeof data.startFen !== 'string' || data.startFen.length > MAX_FEN_LENGTH || !data.startFen.trim()) return null;
      startFen = data.startFen;
    }
    variations = parseBranches(data.variations);
    if (!variations) return null;
    review = parseReview(data.review, sans);
    if (data.review !== undefined && data.review !== null && !review) return null;
    opening = parseOpening(data.opening);
  }

  const revision = isRevision(data.revision) ? data.revision : Math.round(data.at);
  return {
    id: data.id,
    at: Math.round(data.at),
    origin,
    mode,
    level: typeof data.level === 'string' && data.level.length <= 12 ? data.level : null,
    sans,
    result: data.result,
    white: data.white,
    black: data.black,
    control: parseControl(data.control),
    termination: data.termination,
    startFen,
    variations,
    review,
    opening,
    color: parseColor(data.color),
    revision,
    legacy: data.v === 1 || data.legacy === true,
  };
}

function storedForm(entry) {
  const { control, ...rest } = entry;
  return {
    v: FORMAT,
    ...rest,
    control: control ? [control.initial, control.increment] : null,
  };
}

function nextRevision(entry) {
  return Math.max(Date.now(), (entry?.revision ?? 0) + 1);
}

function sameContent(a, b) {
  if (!a || !b) return false;
  const keys = ['at', 'origin', 'mode', 'level', 'sans', 'result', 'white', 'black', 'control', 'termination', 'startFen', 'variations', 'review', 'opening', 'color'];
  return keys.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

export function getLibrarySyncState() {
  return { code: syncState.code, conflicts: [...syncState.conflicts] };
}

export function pendingLibraryCount() {
  return Object.keys(loadPending()).length + (readJson(clearKey(), null)?.pending ? 1 : 0);
}

function loadPending() {
  const data = readJson(pendingKey(), {});
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out = {};
  for (const [id, value] of Object.entries(data)) {
    const parsed = parseEntry(value);
    if (parsed && parsed.id === id) out[id] = parsed;
  }
  return out;
}

function savePending(pending) {
  writeJson(pendingKey(), Object.keys(pending).length ? Object.fromEntries(Object.entries(pending).map(([id, entry]) => [id, storedForm(entry)])) : null);
}

function loadTombstones() {
  const data = readJson(tombstoneKey(), {});
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out = {};
  for (const [id, value] of Object.entries(data)) {
    if (isRevision(value?.revision)) out[id] = { id, revision: value.revision };
  }
  return out;
}

function saveTombstones(tombstones) {
  writeJson(tombstoneKey(), Object.keys(tombstones).length ? tombstones : null);
}

function clearRevision() {
  const value = readJson(clearKey(), 0);
  return isRevision(value) ? value : 0;
}

function writeEntries(entries) {
  return writeJson(storageKey(), entries.length ? entries.map(storedForm) : null);
}

function removeLocal(id) {
  const store = storage();
  if (!store) return;
  const raw = readJson(storageKey(), []);
  if (!Array.isArray(raw)) return;
  const next = raw.filter((entry) => entry?.id !== id);
  writeEntries(next.map(parseEntry).filter(Boolean));
}

export function loadLibrary() {
  const data = readJson(storageKey(), []);
  if (!Array.isArray(data)) return [];
  const tombstones = loadTombstones();
  const clearedAt = clearRevision();
  const entries = [];
  for (const item of data) {
    const parsed = parseEntry(item);
    if (!parsed || tombstones[parsed.id] || parsed.revision <= clearedAt) continue;
    entries.push(parsed);
  }
  entries.sort((a, b) => b.at - a.at || b.revision - a.revision);
  return entries.slice(0, MAX_GAMES);
}

export function addEntry(entry) {
  const parsed = parseEntry({ ...entry, v: FORMAT });
  if (!parsed) return loadLibrary();
  const previous = loadLibrary().find((item) => item.id === parsed.id) ?? loadPending()[parsed.id];
  parsed.revision = nextRevision(previous ?? parsed);
  const next = [parsed, ...loadLibrary().filter((item) => item.id !== parsed.id)].slice(0, MAX_GAMES);
  writeEntries(next);
  if (playerId) {
    const pending = loadPending();
    pending[parsed.id] = parsed;
    savePending(pending);
  }
  return next;
}

export function clearLibrary() {
  writeEntries([]);
  const pending = loadPending();
  for (const id of Object.keys(pending)) delete pending[id];
  savePending(pending);
  saveTombstones({});
  if (playerId) writeJson(clearKey(), { pending: true });
}

async function pushParsed(entry) {
  if (!playerId) return null;
  const parsed = parseEntry({ ...entry, v: FORMAT });
  if (!parsed) return null;
  const version = identityVersion;
  const reply = await call('chess_library_save.php', { body: storedForm(parsed) });
  if (version !== identityVersion) return null;
  if (reply?.ok !== true) {
    syncState = {
      code: reply?.code ?? 'network',
      conflicts: reply?.code === 'conflict' ? [parsed.id] : syncState.conflicts,
    };
    const remote = parseEntry(reply?.game);
    if (remote && remote.revision > parsed.revision) {
      const pending = loadPending();
      if ((pending[remote.id]?.revision ?? 0) <= remote.revision) delete pending[remote.id];
      savePending(pending);
      writeEntries([remote, ...loadLibrary().filter((item) => item.id !== remote.id)].slice(0, MAX_GAMES));
      syncState = { code: 'conflict', conflicts: [] };
      return remote;
    }
    return null;
  }
  const saved = parseEntry(reply.game) ?? parsed;
  syncState = { code: null, conflicts: syncState.conflicts.filter((id) => id !== saved.id) };
  const pending = loadPending();
  if ((pending[saved.id]?.revision ?? 0) <= saved.revision) {
    delete pending[saved.id];
    savePending(pending);
  }
  const raw = readJson(storageKey(), []);
  if (Array.isArray(raw)) {
    const rows = raw.map(parseEntry).filter(Boolean);
    const current = rows.find((item) => item.id === saved.id);
    if (!current || current.revision <= saved.revision) {
      writeEntries([saved, ...rows.filter((item) => item.id !== saved.id)].sort((a, b) => b.at - a.at).slice(0, MAX_GAMES));
    }
  }
  return saved;
}

export async function pushToServer(entry) {
  return (await pushParsed(entry)) !== null;
}

export async function deleteFromServer(gameId, revision = nextRevision()) {
  if (!playerId || typeof gameId !== 'string' || gameId === '') return false;
  const version = identityVersion;
  const reply = await call('chess_library_delete.php', { body: { id: gameId, revision } });
  return version === identityVersion && reply?.ok === true;
}

export async function removeEntry(gameId) {
  if (typeof gameId !== 'string' || gameId === '') return false;
  const tombstones = loadTombstones();
  const revision = nextRevision(tombstones[gameId]);
  removeLocal(gameId);
  const pending = loadPending();
  delete pending[gameId];
  savePending(pending);
  if (!playerId) return true;
  tombstones[gameId] = { id: gameId, revision };
  saveTombstones(tombstones);
  const ok = await deleteFromServer(gameId, revision);
  if (ok) {
    const current = loadTombstones();
    if (current[gameId]?.revision === revision) delete current[gameId];
    saveTombstones(current);
  } else {
    syncState = { code: 'network', conflicts: syncState.conflicts };
  }
  return ok;
}

async function clearServer() {
  if (!playerId) return true;
  const version = identityVersion;
  const reply = await call('chess_library_delete.php', { body: { all: true, revision: nextRevision() } });
  if (version !== identityVersion || reply?.ok !== true) return false;
  writeJson(clearKey(), null);
  saveTombstones({});
  return true;
}

export async function clearLibraryEverywhere() {
  clearLibrary();
  if (!playerId) return true;
  const ok = await clearServer();
  if (ok) {
    writeJson(clearKey(), null);
    saveTombstones({});
  }
  return ok;
}

async function flushPending() {
  if (!playerId) return true;
  if (readJson(clearKey(), null)?.pending) {
    const cleared = await clearServer();
    if (!cleared) syncState = { code: 'network', conflicts: syncState.conflicts };
    return cleared;
  }
  const pending = Object.values(loadPending()).sort((a, b) => a.revision - b.revision);
  for (const entry of pending) {
    const version = identityVersion;
    await pushParsed(entry);
    if (version !== identityVersion) return false;
  }
  return true;
}

export async function syncFromServer() {
  if (!playerId) return loadLibrary();
  syncState = { code: null, conflicts: [] };
  const flushed = await flushPending();
  if (!flushed || !playerId) return loadLibrary();
  const version = identityVersion;
  const reply = await call('chess_library_list.php', { method: 'GET' });
  if (version !== identityVersion) return loadLibrary();
  if (!reply?.ok || !Array.isArray(reply.games)) {
    syncState = { code: reply?.code ?? 'network', conflicts: [] };
    return loadLibrary();
  }

  const tombstones = loadTombstones();
  const pending = loadPending();
  const clearedAt = Math.max(clearRevision(), Number.isSafeInteger(reply.clearRevision) ? reply.clearRevision : 0);
  writeJson(clearKey(), clearedAt || null);
  const byId = new Map();
  for (const entry of loadLibrary()) byId.set(entry.id, entry);
  for (const entry of Object.values(pending)) {
    if (entry.revision > clearedAt && (!tombstones[entry.id] || entry.revision > tombstones[entry.id].revision)) {
      byId.set(entry.id, entry);
    }
  }

  for (const row of reply.games) {
    if (row?.deleted === true && typeof row.id === 'string' && isRevision(row.revision)) {
      const local = byId.get(row.id);
      const queued = pending[row.id];
      const newest = Math.max(local?.revision ?? 0, queued?.revision ?? 0, tombstones[row.id]?.revision ?? 0);
      if (row.revision >= newest) {
        tombstones[row.id] = { id: row.id, revision: row.revision };
        byId.delete(row.id);
        delete pending[row.id];
      }
      continue;
    }
    const game = parseEntry(row);
    if (!game || game.revision <= clearedAt) continue;
    const local = byId.get(game.id);
    const queued = pending[game.id];
    if (tombstones[game.id] && tombstones[game.id].revision >= game.revision) continue;
    if (!local || game.revision > local.revision) byId.set(game.id, game);
    else if (game.revision === local.revision && !sameContent(game, local)) {
      syncState = { code: 'conflict', conflicts: [...new Set([...syncState.conflicts, game.id])] };
    }
    if (queued && (game.revision > queued.revision || (game.revision === queued.revision && sameContent(game, queued)))) {
      delete pending[game.id];
    }
  }
  for (const id of Object.keys(tombstones)) {
    if ((byId.get(id)?.revision ?? 0) > tombstones[id].revision) delete tombstones[id];
    else {
      byId.delete(id);
      delete pending[id];
    }
  }
  for (const [id, entry] of Object.entries(pending)) {
    if (entry.revision <= clearedAt) delete pending[id];
  }

  savePending(pending);
  saveTombstones(tombstones);
  const merged = [...byId.values()].sort((a, b) => b.at - a.at || b.revision - a.revision).slice(0, MAX_GAMES);
  writeEntries(merged);
  return merged;
}
