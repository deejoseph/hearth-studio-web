/**
 * 题库存储：收藏、进度、本地持久化。
 *
 * 用 localStorage 保存：
 *   - favorites: Set<problemId> 收藏的题目
 *   - progress: Map<problemId, { attempts, solved, lastAttempt }> 做题记录
 *   - problemSets: 已导入的题目集（可按名称管理）
 *   - userRating: number 用户难度评级（类似 ELO）
 */

import {
  emptyProgress,
  hasProgressData,
  isProgressSnapshot,
  markProgressDeleted,
  markProgressRecord,
  mergeProgress,
  mergeServerProgress,
  nextProgressRevision,
  prepareProgress,
} from './progressMerge.js';

const STORAGE_KEY = 'chess-tactics-store';
const DEFAULT_RATING = 1000;
const K_FACTOR = 32;
let playerId = null;
let initialized = false;
let identityVersion = 0;
let mutationVersion = 0;
let shareVersion = 0;
const listeners = new Set();

function notifyStore() {
  for (const listener of listeners) listener();
}

export function subscribeTacticsStore(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function keyFor(id) {
  return `${STORAGE_KEY}:${id ?? 'guest'}`;
}

function storageKey() {
  return keyFor(playerId);
}

/**
 * 游客期间做的题并进账号桶：走的是服务端那套按 revision 合并的规则，
 * 所以两边都答过的题只留多的一次，谁也不会把对方抹掉。
 * 搬完游客桶就空了；saveStore 会标脏并通知同步，练习记录下一轮就传上服务器。
 */
function adoptGuestProgress() {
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
    const guest = prepareProgress(raw);
    if (hasProgressData(guest) || guest.sync.dirty) {
      const merged = mergeProgress(getTacticsProgress(), guest);
      saveStore(merged.snapshot);
    }
    localStorage.removeItem(guestKey);
  } catch {
    // 存储被拦下：同上，留给下一次。
  }
}

export function setTacticsPlayer(id) {
  const next = Number.isSafeInteger(id) && id > 0 ? String(id) : null;
  if (initialized && next === playerId) return;
  const wasGuest = playerId === null;
  initialized = true;
  playerId = next;
  identityVersion += 1;
  // 只认「游客 → 账号」这一个方向，账号之间、账号退成游客都不搬。
  if (wasGuest && next !== null) adoptGuestProgress();
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 存储不可用时仍以空数据运行。
  }
}

function loadStore() {
  let data = null;
  try {
    const raw = localStorage.getItem(storageKey());
    if (raw) data = JSON.parse(raw);
  } catch (error) {
    console.warn('Failed to load tactics store:', error);
  }
  const prepared = prepareProgress(data);
  if (data !== null && JSON.stringify(data) !== JSON.stringify(prepared)) writeStore(prepared);
  return prepared;
}

function writeStore(data) {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(data));
    return true;
  } catch (error) {
    console.warn('Failed to save tactics store:', error);
    return false;
  }
}

function saveStore(data) {
  if (playerId !== null) data.sync.dirty = true;
  mutationVersion += 1;
  if (writeStore(data)) notifyStore();
}

export function getTacticsProgress() {
  return loadStore();
}

export function getTacticsSyncIdentity() {
  return { playerId, identityVersion, mutationVersion, shareVersion };
}

function sameShareState(left, right) {
  const names = new Set([...Object.keys(left.problemSets), ...Object.keys(right.problemSets)]);
  for (const name of names) {
    const leftToken = Object.hasOwn(left.problemSets, name) ? left.problemSets[name]?.shareToken ?? null : null;
    const rightToken = Object.hasOwn(right.problemSets, name) ? right.problemSets[name]?.shareToken ?? null : null;
    if (leftToken !== rightToken) return false;
  }
  return true;
}

export function replaceTacticsProgress(snapshot, { dirty = false, identityVersion: expected } = {}) {
  if (!isProgressSnapshot(snapshot) || (expected !== undefined && expected !== identityVersion)) return false;
  const sharesChanged = !sameShareState(getTacticsProgress(), snapshot);
  const saved = writeStore(prepareProgress(snapshot, { dirty }));
  if (saved) {
    if (sharesChanged) shareVersion += 1;
    notifyStore();
  }
  return saved;
}

/**
 * 切换收藏状态。
 * @param {string} problemId
 * @returns {boolean} 新的收藏状态
 */
export function toggleFavorite(problemId) {
  const store = loadStore();
  const idx = store.favorites.indexOf(problemId);
  if (idx >= 0) {
    store.favorites.splice(idx, 1);
    markProgressDeleted(store, 'favorites', problemId);
    saveStore(store);
    return false;
  }
  store.favorites.push(problemId);
  markProgressRecord(store, 'favorites', problemId);
  saveStore(store);
  return true;
}

/**
 * 检查是否已收藏。
 * @param {string} problemId
 * @returns {boolean}
 */
export function isFavorite(problemId) {
  const store = loadStore();
  return store.favorites.includes(problemId);
}

/**
 * 获取所有收藏的题目 ID。
 * @returns {string[]}
 */
export function getFavorites() {
  const store = loadStore();
  return [...store.favorites];
}

/**
 * 记录一次做题尝试。
 * @param {string} problemId
 * @param {boolean} solved - 是否答对
 */
export function recordAttempt(problemId, solved) {
  const store = loadStore();
  if (!Object.hasOwn(store.progress, problemId)) {
    Object.defineProperty(store.progress, problemId, {
      value: { attempts: 0, solved: false, lastAttempt: null },
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  const prog = store.progress[problemId];
  prog.attempts++;
  prog.lastAttempt = Date.now();
  if (solved) {
    prog.solved = true;
  }
  markProgressRecord(store, 'progress', problemId);
  saveStore(store);
}

/**
 * 获取题目的做题进度。
 * @param {string} problemId
 * @returns {{ attempts: number, solved: boolean, lastAttempt: number|null }|null}
 */
export function getProgress(problemId) {
  const store = loadStore();
  return Object.hasOwn(store.progress, problemId) ? store.progress[problemId] : null;
}

/**
 * 获取所有做题进度。
 * @returns {object}
 */
export function getAllProgress() {
  const store = loadStore();
  return { ...store.progress };
}

export function getMistakeQueue(problems) {
  const store = loadStore();
  return problems
    .map((problem, index) => ({
      problem,
      index,
      progress: Object.hasOwn(store.progress, problem.id) ? store.progress[problem.id] : null,
    }))
    .filter(({ progress }) => progress && progress.attempts > 0 && !progress.solved)
    .sort((a, b) =>
      b.progress.attempts - a.progress.attempts ||
      (b.progress.lastAttempt || 0) - (a.progress.lastAttempt || 0) ||
      a.index - b.index)
    .map(({ problem }) => problem);
}

export function getReadTopics() {
  return [...loadStore().readTopics];
}

export function markTopicRead(topicId) {
  const store = loadStore();
  if (!store.readTopics.includes(topicId)) {
    store.readTopics.push(topicId);
    markProgressRecord(store, 'readTopics', topicId);
    saveStore(store);
  }
}

/**
 * 重置题目的做题进度。
 * @param {string} problemId
 */
export function resetProgress(problemId) {
  const store = loadStore();
  delete store.progress[problemId];
  markProgressDeleted(store, 'progress', problemId);
  saveStore(store);
}

/**
 * 保存一个题目集。
 * @param {string} name - 题目集名称
 * @param {object[]} problems - 题目列表
 */
export function saveProblemSet(name, problems) {
  const store = loadStore();
  const previous = Object.hasOwn(store.problemSets, name) ? store.problemSets[name] : null;
  const shareToken = previous?.shareToken;
  Object.defineProperty(store.problemSets, name, {
    value: {
      name,
      count: problems.length,
      savedAt: Date.now(),
      problems,
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });
  if (shareToken) store.problemSets[name].shareToken = shareToken;
  markProgressRecord(store, 'problemSets', name);
  saveStore(store);
}

export function getProblemSet(name) {
  const store = loadStore();
  return Object.hasOwn(store.problemSets, name) ? store.problemSets[name] : null;
}

export function saveSharedProblemSet(name, problems) {
  const store = loadStore();
  let target = name;
  let suffix = 2;
  while (Object.hasOwn(store.problemSets, target)) target = `${name} ${suffix++}`;
  saveProblemSet(target, problems.map((problem) => ({ ...problem })));
  return target;
}

export function applySharedProgress(snapshot, before) {
  if (!isProgressSnapshot(snapshot)) return false;
  const identity = getTacticsSyncIdentity();
  if (identity.playerId !== before.playerId || identity.identityVersion !== before.identityVersion
    || identity.shareVersion !== before.shareVersion) return false;
  const current = getTacticsProgress();
  const changed = identity.mutationVersion !== before.mutationVersion;
  const { snapshot: merged, conflicts } = mergeServerProgress(current, snapshot);
  merged.sync.dirty = changed || conflicts.length > 0;
  return replaceTacticsProgress(merged, {
    dirty: merged.sync.dirty,
    identityVersion: before.identityVersion,
  });
}

export function getReviewProblems() {
  return [...loadStore().reviewProblems];
}

export function saveReviewProblems(problems) {
  const store = loadStore();
  const merged = new Map(store.reviewProblems.map((problem) => [problem.id, problem]));
  for (const problem of problems) {
    merged.set(problem.id, problem);
    markProgressRecord(store, 'reviewProblems', problem.id);
  }
  store.reviewProblems = [...merged.values()];
  if (problems.length > 0) saveStore(store);
}

/**
 * 获取所有题目集名称。
 * @returns {string[]}
 */
export function getProblemSetNames() {
  const store = loadStore();
  return Object.keys(store.problemSets);
}

/**
 * 加载一个题目集。
 * @param {string} name
 * @returns {object[]|null}
 */
export function loadProblemSet(name) {
  const store = loadStore();
  const set = Object.hasOwn(store.problemSets, name) ? store.problemSets[name] : null;
  return set ? set.problems : null;
}

/**
 * 删除一个题目集。
 * @param {string} name
 */
export function deleteProblemSet(name) {
  const store = loadStore();
  delete store.problemSets[name];
  markProgressDeleted(store, 'problemSets', name);
  saveStore(store);
}

/**
 * 获取统计信息。
 * @returns {{ total: number, favorites: number, solved: number, attempts: number }}
 */
export function getStats() {
  const store = loadStore();
  const allProblems = new Set();
  let solved = 0;
  let attempts = 0;

  for (const setName of Object.keys(store.problemSets)) {
    const set = store.problemSets[setName];
    for (const p of set.problems) {
      allProblems.add(p.id);
    }
  }
  for (const problem of store.reviewProblems) {
    allProblems.add(problem.id);
  }

  for (const prog of Object.values(store.progress)) {
    if (prog.solved) solved++;
    attempts += prog.attempts;
  }

  return {
    total: allProblems.size,
    favorites: store.favorites.length,
    solved,
    attempts,
  };
}

/**
 * 获取用户当前评级。
 * @returns {number}
 */
export function getUserRating() {
  const store = loadStore();
  return store.userRating || DEFAULT_RATING;
}

/**
 * 设置用户评级。
 * @param {number} rating
 */
export function setUserRating(rating) {
  const store = loadStore();
  store.userRating = Math.max(100, Math.min(3000, rating));
  store.sync.ratingRevision = nextProgressRevision(store);
  saveStore(store);
}

/**
 * 根据做题结果更新用户评级。
 * 使用简化版 ELO 算法：
 * - 如果题目难度 > 用户评级，答对加分多，答错减分少
 * - 如果题目难度 < 用户评级，答对加分少，答错减分多
 *
 * @param {number} problemDifficulty - 题目难度（如果没有，默认为 1000）
 * @param {boolean} solved - 是否答对
 * @returns {{ oldRating: number, newRating: number, change: number }}
 */
export function updateRating(problemDifficulty, solved) {
  const store = loadStore();
  const oldRating = store.userRating || DEFAULT_RATING;
  const difficulty = problemDifficulty || DEFAULT_RATING;

  // 计算期望得分（ELO 公式）
  const expectedScore = 1 / (1 + Math.pow(10, (difficulty - oldRating) / 400));

  // 实际得分：答对 = 1，答错 = 0
  const actualScore = solved ? 1 : 0;

  // 计算新评级
  const change = Math.round(K_FACTOR * (actualScore - expectedScore));
  const newRating = oldRating + change;

  store.userRating = Math.max(100, Math.min(3000, newRating));
  store.sync.ratingRevision = nextProgressRevision(store);
  saveStore(store);

  return { oldRating, newRating: store.userRating, change };
}

/**
 * 根据用户评级推荐合适的题目难度范围。
 * @param {number} userRating
 * @returns {{ min: number, max: number }}
 */
export function getRecommendedDifficultyRange(userRating) {
  const rating = userRating || getUserRating();
  return {
    min: Math.max(100, rating - 200),
    max: Math.min(3000, rating + 200),
  };
}

/**
 * 清空所有存储数据。
 */
export function clearAll() {
  const previous = loadStore();
  const store = emptyProgress();
  store.sync.revision = nextProgressRevision(previous);
  store.sync.clearRevision = store.sync.revision;
  saveStore(store);
}
