export const PROGRESS_KINDS = ['favorites', 'progress', 'problemSets', 'reviewProblems', 'readTopics'];
const LIST_KINDS = new Set(['favorites', 'reviewProblems', 'readTopics']);
const MAX_REVISION = Number.MAX_SAFE_INTEGER;

function emptyMaps() {
  return Object.fromEntries(PROGRESS_KINDS.map((kind) => [kind, {}]));
}

export function emptyProgress() {
  return {
    v: 1,
    favorites: [],
    progress: {},
    problemSets: {},
    reviewProblems: [],
    userRating: 1000,
    readTopics: [],
    sync: {
      revision: 0,
      clearRevision: 0,
      ratingRevision: 0,
      dirty: false,
      records: emptyMaps(),
      deleted: emptyMaps(),
    },
  };
}

export function cloneProgress(value) {
  return JSON.parse(JSON.stringify(value));
}

function isMap(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isRevision(value, allowZero = false) {
  return Number.isSafeInteger(value) && value >= (allowZero ? 0 : 1);
}

function collectionMap(snapshot, kind) {
  if (LIST_KINDS.has(kind)) {
    if (kind === 'reviewProblems') {
      return new Map(snapshot.reviewProblems.map((problem) => [problem.id, problem]));
    }
    return new Map(snapshot[kind].map((id) => [id, id]));
  }
  return new Map(Object.entries(snapshot[kind]));
}

function setEntry(target, id, value) {
  Object.defineProperty(target, id, { value, writable: true, enumerable: true, configurable: true });
}

function putValue(snapshot, kind, id, value) {
  if (kind === 'favorites' || kind === 'readTopics') snapshot[kind].push(id);
  else if (kind === 'reviewProblems') snapshot[kind].push(value);
  else setEntry(snapshot[kind], id, value);
}

export function isProgressSnapshot(value) {
  if (!isMap(value) || value.v !== 1 || !Array.isArray(value.favorites)
    || !Array.isArray(value.readTopics) || !Array.isArray(value.reviewProblems)
    || !isMap(value.progress) || !isMap(value.problemSets)
    || !Number.isInteger(value.userRating) || value.userRating < 100 || value.userRating > 3000
    || !isMap(value.sync) || !isRevision(value.sync.revision, true)
    || !isRevision(value.sync.clearRevision, true) || !isRevision(value.sync.ratingRevision, true)
    || typeof value.sync.dirty !== 'boolean' || !isMap(value.sync.records) || !isMap(value.sync.deleted)) {
    return false;
  }
  for (const kind of PROGRESS_KINDS) {
    if (!isMap(value.sync.records[kind]) || !isMap(value.sync.deleted[kind])) return false;
    const records = collectionMap(value, kind);
    if (records.size !== Object.keys(value.sync.records[kind]).length) return false;
    for (const [id, revision] of Object.entries(value.sync.records[kind])) {
      if (!records.has(id) || !isRevision(revision)) return false;
    }
    for (const [id, revision] of Object.entries(value.sync.deleted[kind])) {
      const liveRevision = Object.hasOwn(value.sync.records[kind], id)
        ? value.sync.records[kind][id]
        : MAX_REVISION;
      if (!isRevision(revision) || revision >= liveRevision) return false;
    }
  }
  return value.reviewProblems.every((problem) => isMap(problem) && typeof problem.id === 'string');
}

function revisionHint(kind, id, value) {
  if (kind === 'progress') return value?.lastAttempt || 1;
  if (kind === 'problemSets') return value?.savedAt || 1;
  return 1;
}

/** 这份快照里有没有真东西 —— 只有空快照才不必为它跑一次同步。 */
export function hasProgressData(snapshot) {
  return snapshot.favorites.length > 0 || snapshot.readTopics.length > 0
    || snapshot.reviewProblems.length > 0 || Object.keys(snapshot.progress).length > 0
    || Object.keys(snapshot.problemSets).length > 0 || snapshot.userRating !== 1000;
}

export function prepareProgress(data, { dirty = false } = {}) {
  const source = isMap(data) ? data : {};
  if (isProgressSnapshot(source)) {
    const snapshot = cloneProgress(source);
    snapshot.sync.dirty = Boolean(dirty || snapshot.sync.dirty);
    return snapshot;
  }
  const snapshot = emptyProgress();
  if (Array.isArray(source.favorites)) snapshot.favorites = [...source.favorites];
  if (Array.isArray(source.readTopics)) snapshot.readTopics = [...source.readTopics];
  if (Array.isArray(source.reviewProblems)) snapshot.reviewProblems = cloneProgress(source.reviewProblems);
  if (isMap(source.progress)) snapshot.progress = cloneProgress(source.progress);
  if (isMap(source.problemSets)) snapshot.problemSets = cloneProgress(source.problemSets);
  if (Number.isInteger(source.userRating) && source.userRating >= 100 && source.userRating <= 3000) {
    snapshot.userRating = source.userRating;
  }
  let latest = 1;
  for (const kind of PROGRESS_KINDS) {
    for (const [id, value] of collectionMap(snapshot, kind)) {
      const revision = revisionHint(kind, id, value);
      setEntry(snapshot.sync.records[kind], id, revision);
      latest = Math.max(latest, revision);
    }
  }
  if (snapshot.userRating !== 1000) {
    snapshot.sync.ratingRevision = latest;
  }
  snapshot.sync.dirty = Boolean(dirty || hasProgressData(snapshot));
  return snapshot;
}

export function nextProgressRevision(snapshot) {
  let latest = snapshot.sync.revision;
  latest = Math.max(latest, snapshot.sync.clearRevision, snapshot.sync.ratingRevision);
  for (const group of [snapshot.sync.records, snapshot.sync.deleted]) {
    for (const kind of PROGRESS_KINDS) {
      for (const revision of Object.values(group[kind])) latest = Math.max(latest, revision);
    }
  }
  return Math.min(MAX_REVISION, Math.max(Date.now(), latest + 1));
}

export function markProgressRecord(snapshot, kind, id) {
  const revision = nextProgressRevision(snapshot);
  setEntry(snapshot.sync.records[kind], id, revision);
  delete snapshot.sync.deleted[kind][id];
  snapshot.sync.dirty = true;
  return revision;
}

export function markProgressDeleted(snapshot, kind, id) {
  const revision = nextProgressRevision(snapshot);
  delete snapshot.sync.records[kind][id];
  setEntry(snapshot.sync.deleted[kind], id, revision);
  snapshot.sync.dirty = true;
  return revision;
}

function mergeAttempts(left, right) {
  return {
    attempts: Math.max(left.attempts, right.attempts),
    solved: Boolean(left.solved || right.solved),
    lastAttempt: Math.max(left.lastAttempt || 0, right.lastAttempt || 0) || null,
  };
}

export function mergeProgress(current, incoming, { now = Date.now() } = {}) {
  if (!isProgressSnapshot(current) || !isProgressSnapshot(incoming)) {
    return { snapshot: cloneProgress(current), conflicts: [] };
  }
  const out = emptyProgress();
  const conflicts = [];
  out.sync.clearRevision = Math.max(current.sync.clearRevision, incoming.sync.clearRevision);
  out.sync.revision = Math.max(current.sync.revision, incoming.sync.revision);

  for (const kind of PROGRESS_KINDS) {
    const left = collectionMap(current, kind);
    const right = collectionMap(incoming, kind);
    const ids = [...left.keys()];
    for (const id of right.keys()) if (!left.has(id)) ids.push(id);
    for (const id of Object.keys(current.sync.deleted[kind])) if (!ids.includes(id)) ids.push(id);
    for (const id of Object.keys(incoming.sync.deleted[kind])) if (!ids.includes(id)) ids.push(id);

    for (const id of ids) {
      const leftLive = left.has(id);
      const rightLive = right.has(id);
      const leftRevision = leftLive
        ? current.sync.records[kind][id]
        : (Object.hasOwn(current.sync.deleted[kind], id) ? current.sync.deleted[kind][id] : 0);
      const rightRevision = rightLive
        ? incoming.sync.records[kind][id]
        : (Object.hasOwn(incoming.sync.deleted[kind], id) ? incoming.sync.deleted[kind][id] : 0);
      if (!leftRevision && !rightRevision) continue;
      const takeRight = rightRevision > leftRevision;
      let revision = Math.max(leftRevision, rightRevision);
      let deleted = takeRight ? !rightLive : !leftLive;
      let value = takeRight ? right.get(id) : left.get(id);

      if (leftRevision === rightRevision) {
        const same = deleted || JSON.stringify(left.get(id)) === JSON.stringify(right.get(id));
        if (!same) {
          conflicts.push({ kind, id });
          revision = leftRevision;
          deleted = !leftLive;
          value = left.get(id);
        }
      } else if (kind === 'progress' && leftLive && rightLive) {
        value = mergeAttempts(left.get(id), right.get(id));
        if (JSON.stringify(value) !== JSON.stringify(takeRight ? right.get(id) : left.get(id))) {
          revision = Math.max(revision, now);
        }
      }

      if (!deleted && revision <= out.sync.clearRevision) deleted = true;
      if (deleted) {
        if (revision > out.sync.clearRevision) setEntry(out.sync.deleted[kind], id, revision);
      } else {
        putValue(out, kind, id, value);
        setEntry(out.sync.records[kind], id, revision);
      }
    }
  }

  const leftRatingRevision = current.sync.ratingRevision;
  const rightRatingRevision = incoming.sync.ratingRevision;
  if (leftRatingRevision === rightRatingRevision && current.userRating !== incoming.userRating) {
    conflicts.push({ kind: 'rating', id: 'userRating' });
  }
  if (rightRatingRevision > leftRatingRevision) {
    out.userRating = incoming.userRating;
    out.sync.ratingRevision = rightRatingRevision;
  } else {
    out.userRating = current.userRating;
    out.sync.ratingRevision = leftRatingRevision;
  }
  if (out.sync.ratingRevision > 0 && out.sync.ratingRevision <= out.sync.clearRevision) {
    out.userRating = 1000;
    out.sync.ratingRevision = 0;
  }
  return { snapshot: out, conflicts };
}

export function mergeServerProgress(current, incoming, options) {
  if (!isProgressSnapshot(current) || !isProgressSnapshot(incoming)) {
    return mergeProgress(current, incoming, options);
  }
  const local = cloneProgress(current);
  const server = cloneProgress(incoming);
  if (options?.preserveShares) {
    for (const set of Object.values(server.problemSets)) delete set.shareToken;
    return mergeProgress(local, server, options);
  }
  for (const set of Object.values(local.problemSets)) {
    const serverSet = Object.hasOwn(server.problemSets, set.name) ? server.problemSets[set.name] : null;
    const token = serverSet?.shareToken;
    if (token) set.shareToken = token;
    else delete set.shareToken;
  }
  return mergeProgress(local, server, options);
}
