import { call } from '../net/auth.js';
import {
  getTacticsProgress,
  getTacticsSyncIdentity,
  replaceTacticsProgress,
  subscribeTacticsStore,
} from './tacticsStore.js';
import { isProgressSnapshot, mergeServerProgress, PROGRESS_KINDS } from './progressMerge.js';

let state = { status: 'local', code: null, conflicts: [] };
let stateIdentity = null;
let running = null;
const listeners = new Set();

function ensureStateIdentity() {
  const identity = getTacticsSyncIdentity();
  if (stateIdentity?.playerId !== identity.playerId || stateIdentity.identityVersion !== identity.identityVersion) {
    stateIdentity = identity;
    state = { status: identity.playerId === null ? 'local' : 'pending', code: null, conflicts: [] };
  }
  return identity;
}

function currentState() {
  const identity = ensureStateIdentity();
  if (identity.playerId === null) return { status: 'local', code: null, conflicts: [] };
  const snapshot = getTacticsProgress();
  if (snapshot.sync.dirty && state.status === 'synced') {
    return { ...state, status: 'pending' };
  }
  return state;
}

function publish(next) {
  ensureStateIdentity();
  state = {
    status: next.status,
    code: next.code ?? null,
    conflicts: Array.isArray(next.conflicts) ? [...next.conflicts] : [],
  };
  for (const listener of listeners) listener(currentState());
}

export function getProgressSyncState() {
  return { ...currentState(), conflicts: [...currentState().conflicts] };
}

export function subscribeProgressSync(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function validConflicts(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.filter((item) => {
    if (!item || typeof item.id !== 'string') return false;
    if (item.kind !== 'rating' && !PROGRESS_KINDS.includes(item.kind)) return false;
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sameIdentity(before) {
  const now = getTacticsSyncIdentity();
  return now.playerId === before.playerId && now.identityVersion === before.identityVersion;
}

async function performSync(before, fetchImpl) {
  const request = getTacticsProgress();
  const requestMutation = before.mutationVersion;
  publish({ status: 'syncing', conflicts: [] });

  const reply = request.sync.dirty
    ? await call('chess_progress_save.php', { method: 'POST', body: request, fetchImpl, timeoutMs: 15000 })
    : await call('chess_progress_get.php', { method: 'GET', fetchImpl, timeoutMs: 15000 });

  if (!sameIdentity(before)) return getProgressSyncState();
  if ((!reply.ok && reply.code !== 'conflict') || !isProgressSnapshot(reply.progress)) {
    publish({ status: 'failed', code: reply.code ?? 'server', conflicts: [] });
    return getProgressSyncState();
  }

  const latest = getTacticsProgress();
  const latestIdentity = getTacticsSyncIdentity();
  const merged = mergeServerProgress(latest, reply.progress, {
    preserveShares: latestIdentity.shareVersion !== before.shareVersion,
  });
  const conflicts = validConflicts([...(reply.conflicts ?? []), ...merged.conflicts]);
  const changedDuringRequest = latestIdentity.mutationVersion !== requestMutation;
  const dirty = changedDuringRequest || conflicts.length > 0;
  merged.snapshot.sync.dirty = dirty;
  const saved = replaceTacticsProgress(merged.snapshot, {
    dirty,
    identityVersion: before.identityVersion,
  });
  if (!saved) {
    publish({ status: 'failed', code: 'storage', conflicts });
    return getProgressSyncState();
  }

  if (!sameIdentity(before)) return getProgressSyncState();
  publish({
    status: conflicts.length > 0 ? 'conflict' : dirty ? 'pending' : 'synced',
    code: conflicts.length > 0 ? 'conflict' : null,
    conflicts,
  });
  return getProgressSyncState();
}

export function syncProgress({ fetchImpl } = {}) {
  const before = getTacticsSyncIdentity();
  if (before.playerId === null) {
    publish({ status: 'local', conflicts: [] });
    return Promise.resolve(getProgressSyncState());
  }
  if (running?.identityVersion === before.identityVersion) return running.promise;

  const token = Symbol('progress-sync');
  const promise = performSync(before, fetchImpl).finally(() => {
    if (running?.token === token) running = null;
  });
  running = { token, identityVersion: before.identityVersion, promise };
  return promise;
}

subscribeTacticsStore(() => {
  const identity = ensureStateIdentity();
  if (identity.playerId === null) {
    publish({ status: 'local', conflicts: [] });
    return;
  }
  if (state.status === 'syncing') return;
  const dirty = getTacticsProgress().sync.dirty;
  publish({
    status: dirty ? (state.conflicts.length > 0 ? 'conflict' : 'pending') : 'synced',
    code: dirty && state.conflicts.length > 0 ? 'conflict' : null,
    conflicts: state.conflicts,
  });
});
