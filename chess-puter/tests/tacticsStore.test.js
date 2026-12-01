import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applySharedProgress,
  clearAll,
  deleteProblemSet,
  getProblemSet,
  getProblemSetNames,
  getMistakeQueue,
  getProgress,
  getReviewProblems,
  getStats,
  getTacticsProgress,
  getTacticsSyncIdentity,
  getUserRating,
  isFavorite,
  loadProblemSet,
  markTopicRead,
  getReadTopics,
  recordAttempt,
  replaceTacticsProgress,
  saveProblemSet,
  saveReviewProblems,
  saveSharedProblemSet,
  setTacticsPlayer,
  setUserRating,
  toggleFavorite,
  updateRating,
} from '../src/game/tacticsStore.js';

beforeEach(() => {
  const data = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  });
  setTacticsPlayer(null);
});

describe('公开做题进度', () => {
  it('收藏与尝试次数写入本地，答错不会抹掉已解决状态', () => {
    expect(toggleFavorite('basic-setup-e2-e4')).toBe(true);
    expect(isFavorite('basic-setup-e2-e4')).toBe(true);
    recordAttempt('basic-setup-e2-e4', false);
    recordAttempt('basic-setup-e2-e4', true);
    recordAttempt('basic-setup-e2-e4', false);
    expect(getProgress('basic-setup-e2-e4')).toMatchObject({ attempts: 3, solved: true });
  });

  it('外部题目 ID 不污染对象原型，做题记录仍能保存和读回', () => {
    for (const id of ['__proto__', 'constructor', 'prototype']) recordAttempt(id, false);

    expect(getProgress('__proto__')).toMatchObject({ attempts: 1, solved: false });
    expect(getProgress('constructor')).toMatchObject({ attempts: 1, solved: false });
    expect(getProgress('prototype')).toMatchObject({ attempts: 1, solved: false });
    expect(Object.prototype).not.toHaveProperty('attempts');
    expect(Object.hasOwn(getTacticsProgress().progress, '__proto__')).toBe(true);
    expect(getTacticsProgress().progress.__proto__).toMatchObject({ attempts: 1, solved: false });
  });

  it('错题队列按答错次数降序，并排除已经解决的题', () => {
    const problems = [{ id: 'low' }, { id: 'high' }, { id: 'done' }];
    recordAttempt('low', false);
    recordAttempt('high', false);
    recordAttempt('high', false);
    recordAttempt('done', true);
    recordAttempt('done', false);

    expect(getMistakeQueue(problems).map((problem) => problem.id)).toEqual(['high', 'low']);
    expect(getProgress('done')).toMatchObject({ attempts: 2, solved: true });
  });

  it('评级按题目难度更新，并限制在有效范围', () => {
    setUserRating(1000);
    expect(updateRating(1400, true).newRating).toBeGreaterThan(1000);
    const before = getUserRating();
    expect(updateRating(600, false).newRating).toBeLessThan(before);
    setUserRating(1);
    expect(getUserRating()).toBe(100);
    setUserRating(9999);
    expect(getUserRating()).toBe(3000);
  });
});

describe('账号隔离', () => {
  it('收藏、错题、评级和教程进度各自留在账号桶里', () => {
    setTacticsPlayer(1);
    toggleFavorite('a');
    recordAttempt('a', false);
    setUserRating(1234);
    markTopicRead('topic-a');
    saveProblemSet('A 的题单', [{ id: 'a' }]);

    setTacticsPlayer(2);
    expect(getProgress('a')).toBeNull();
    expect(isFavorite('a')).toBe(false);
    expect(getUserRating()).toBe(1000);
    expect(getReadTopics()).toEqual([]);
    expect(getProblemSetNames()).toEqual([]);
    toggleFavorite('b');
    recordAttempt('b', true);
    markTopicRead('topic-b');

    setTacticsPlayer(1);
    expect(getProgress('a')).toMatchObject({ attempts: 1, solved: false });
    expect(isFavorite('a')).toBe(true);
    expect(isFavorite('b')).toBe(false);
    expect(getUserRating()).toBe(1234);
    expect(getReadTopics()).toEqual(['topic-a']);
    expect(loadProblemSet('A 的题单')).toEqual([{ id: 'a' }]);
  });

  it('游客的收藏跟第一次登录的账号走，账号之间仍不互看', () => {
    setTacticsPlayer(1);
    toggleFavorite('account');
    setTacticsPlayer(null);
    expect(isFavorite('account')).toBe(false);
    toggleFavorite('guest');
    expect(isFavorite('guest')).toBe(true);
    // 游客 → 账号：两边都在，且并好的那份标了脏，等下一次同步传上去。
    setTacticsPlayer(1);
    expect(isFavorite('account')).toBe(true);
    expect(isFavorite('guest')).toBe(true);
    expect(getTacticsProgress().sync.dirty).toBe(true);
    expect(localStorage.getItem('chess-tactics-store:guest')).toBe(null);
    // 一次性：搬走之后退出登录不再留下游客那一份。
    setTacticsPlayer(null);
    expect(isFavorite('guest')).toBe(false);
    setTacticsPlayer(2);
    expect(isFavorite('account')).toBe(false);
    expect(isFavorite('guest')).toBe(false);
  });

  it('清除旧共享数据，不把它送给任何账号', () => {
    const shared = { favorites: ['old'], progress: {}, problemSets: {}, userRating: 2000, readTopics: ['old'] };
    localStorage.setItem('chess-tactics-store', JSON.stringify(shared));
    setTacticsPlayer(1);
    expect(localStorage.getItem('chess-tactics-store')).toBe(null);
    expect(isFavorite('old')).toBe(false);
    expect(getUserRating()).toBe(1000);
    expect(getReadTopics()).toEqual([]);
  });

  it('首次以游客身份打开时也清除旧共享数据', async () => {
    vi.resetModules();
    localStorage.setItem('chess-tactics-store', JSON.stringify({ favorites: ['old'] }));
    const fresh = await import('../src/game/tacticsStore.js');
    fresh.setTacticsPlayer(null);
    expect(localStorage.getItem('chess-tactics-store')).toBe(null);
    expect(fresh.getFavorites()).toEqual([]);
  });

  it('清空只影响当前账号', () => {
    setTacticsPlayer(1);
    toggleFavorite('a');
    setTacticsPlayer(2);
    toggleFavorite('b');
    clearAll();
    expect(isFavorite('b')).toBe(false);
    setTacticsPlayer(1);
    expect(isFavorite('a')).toBe(true);
  });
});

describe('复盘题存储', () => {
  const problem = { id: 'review-a', source: 'review', fen: 'fen', solution: ['d2d4'] };

  it('按 ID 合并，重复保存不增生，统计包含复盘题', () => {
    saveReviewProblems([problem]);
    saveReviewProblems([{ ...problem, title: '更新后的标题' }]);
    saveReviewProblems([{ ...problem, id: 'review-b' }]);
    expect(getReviewProblems()).toEqual([
      { ...problem, title: '更新后的标题' },
      { ...problem, id: 'review-b' },
    ]);
    expect(getStats().total).toBe(2);
  });

  it('游客的复盘题并进账号，账号之间仍各自读取', () => {
    saveReviewProblems([{ ...problem, id: 'guest-review' }]);
    setTacticsPlayer(1);
    expect(getReviewProblems().map((item) => item.id)).toEqual(['guest-review']);
    saveReviewProblems([{ ...problem, id: 'account-review' }]);
    setTacticsPlayer(2);
    expect(getReviewProblems()).toEqual([]);
    setTacticsPlayer(null);
    expect(getReviewProblems()).toEqual([]);
    setTacticsPlayer(1);
    expect(getReviewProblems().map((item) => item.id).sort()).toEqual(['account-review', 'guest-review']);
  });

  it('补齐旧账号数据缺失的复盘题数组', () => {
    localStorage.setItem('chess-tactics-store:guest', JSON.stringify({
      favorites: [], progress: {}, problemSets: {}, userRating: 1000, readTopics: [],
    }));
    expect(getReviewProblems()).toEqual([]);
    saveReviewProblems([problem]);
    expect(getReviewProblems()).toEqual([problem]);
  });
});

describe('教练题目集存储', () => {
  it('保存、加载和删除题单不改动其他进度', () => {
    const problems = [{ id: 'p1', fen: 'fen', solution: ['e2e4'] }];
    recordAttempt('p1', true);
    saveProblemSet('基础训练', problems);
    expect(getProblemSetNames()).toEqual(['基础训练']);
    expect(loadProblemSet('基础训练')).toEqual(problems);
    deleteProblemSet('基础训练');
    expect(loadProblemSet('基础训练')).toBeNull();
    expect(getProgress('p1')?.solved).toBe(true);
    clearAll();
    expect(getProgress('p1')).toBeNull();
  });

  it('特殊题单名称存为自己的条目，不继承原型属性', () => {
    saveProblemSet('__proto__', [{ id: 'p1' }]);

    expect(getProblemSetNames()).toEqual(['__proto__']);
    expect(getProblemSet('__proto__')).toMatchObject({ name: '__proto__', count: 1 });
    expect(loadProblemSet('__proto__')).toEqual([{ id: 'p1' }]);
    expect(Object.getPrototypeOf(getTacticsProgress().problemSets)).toBe(Object.prototype);
    expect(Object.hasOwn(getTacticsProgress().sync.records.problemSets, '__proto__')).toBe(true);
  });

  it('更新已发布题单内容时保留原分享链接', () => {
    saveProblemSet('基础训练', [{ id: 'old' }]);
    const shared = getTacticsProgress();
    shared.problemSets.基础训练.shareToken = 'a'.repeat(43);
    expect(replaceTacticsProgress(shared, { dirty: true })).toBe(true);

    saveProblemSet('基础训练', [{ id: 'new' }]);
    expect(getProblemSet('基础训练')).toMatchObject({
      problems: [{ id: 'new' }],
      shareToken: 'a'.repeat(43),
    });
  });

  it('另存分享题单时避开同名题单，且不复制分享权限', () => {
    saveProblemSet('基础训练', [{ id: 'original' }]);
    const shared = getTacticsProgress();
    shared.problemSets.基础训练.shareToken = 'a'.repeat(43);
    replaceTacticsProgress(shared, { dirty: true });

    const name = saveSharedProblemSet('基础训练', [{ id: 'copy', solution: ['e2e4'] }]);
    expect(name).toBe('基础训练 2');
    expect(loadProblemSet('基础训练')).toEqual([{ id: 'original' }]);
    expect(loadProblemSet(name)).toEqual([{ id: 'copy', solution: ['e2e4'] }]);
    expect(getProblemSet(name)).not.toHaveProperty('shareToken');
  });

  it('账号切换后丢弃旧账号的分享响应，不写入新账号', () => {
    setTacticsPlayer(1);
    saveProblemSet('基础训练', []);
    const local = getTacticsProgress();
    local.problemSets.基础训练.shareToken = 'a'.repeat(43);
    replaceTacticsProgress(local, { dirty: true });
    const before = getTacticsSyncIdentity();
    const response = getTacticsProgress();
    response.problemSets.基础训练.shareToken = 'b'.repeat(43);

    setTacticsPlayer(2);
    saveProblemSet('另一账号', []);
    expect(applySharedProgress(response, before)).toBe(false);
    expect(getProblemSetNames()).toEqual(['另一账号']);
    setTacticsPlayer(1);
    expect(getProblemSet('基础训练').shareToken).toBe('a'.repeat(43));
  });

  it('请求期间的新修改保留，但分享链接以服务端响应为准', () => {
    setTacticsPlayer(1);
    saveProblemSet('基础训练', [{ id: 'old' }]);
    const local = getTacticsProgress();
    local.problemSets.基础训练.shareToken = 'a'.repeat(43);
    replaceTacticsProgress(local, { dirty: true });
    const before = getTacticsSyncIdentity();
    const response = getTacticsProgress();
    response.problemSets.基础训练.shareToken = 'b'.repeat(43);

    saveProblemSet('基础训练', [{ id: 'new' }]);
    expect(applySharedProgress(response, before)).toBe(true);
    expect(getProblemSet('基础训练')).toMatchObject({
      problems: [{ id: 'new' }],
      shareToken: 'b'.repeat(43),
    });
    expect(getTacticsProgress().sync.dirty).toBe(true);
  });

  it('较新的分享响应落地后，迟到的旧发布响应不能回退链接', () => {
    setTacticsPlayer(1);
    saveProblemSet('基础训练', []);
    const local = getTacticsProgress();
    local.problemSets.基础训练.shareToken = 'a'.repeat(43);
    replaceTacticsProgress(local, { dirty: true });
    const before = getTacticsSyncIdentity();
    const stale = getTacticsProgress();
    stale.problemSets.基础训练.shareToken = 'b'.repeat(43);
    stale.sync.revision = 20;
    stale.sync.records.problemSets.基础训练 = 20;
    const newer = getTacticsProgress();
    newer.problemSets.基础训练.shareToken = 'c'.repeat(43);
    newer.sync.revision = 30;
    newer.sync.records.problemSets.基础训练 = 30;

    expect(applySharedProgress(newer, before)).toBe(true);
    expect(applySharedProgress(stale, before)).toBe(false);
    expect(getProblemSet('基础训练').shareToken).toBe('c'.repeat(43));
  });
});
