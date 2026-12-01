import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applySharedProgress,
  getTacticsProgress,
  getTacticsSyncIdentity,
  recordAttempt,
  replaceTacticsProgress,
  saveProblemSet,
  setTacticsPlayer,
  toggleFavorite,
} from '../src/game/tacticsStore.js';
import { cloneProgress, emptyProgress } from '../src/game/progressMerge.js';
import { getProgressSyncState, syncProgress } from '../src/game/progressSync.js';

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  const data = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  });
  setTacticsPlayer(null);
  void syncProgress();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function browserTimers() {
  vi.useFakeTimers();
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  });
}

describe('跨设备进度同步', () => {
  it('游客只留本地、不发请求，但会跟第一次登录的账号一起并进去', async () => {
    toggleFavorite('guest');
    const fetchImpl = vi.fn();
    expect((await syncProgress({ fetchImpl })).status).toBe('local');
    expect(fetchImpl).not.toHaveBeenCalled();
    setTacticsPlayer(1);
    // 迁移只写本地并标脏：上传要等下一次同步，切换身份本身不发请求。
    expect(getTacticsProgress().favorites).toEqual(['guest']);
    expect(getTacticsProgress().sync.dirty).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('游客进度修改不会自动发请求', async () => {
    browserTimers();
    const fetchImpl = vi.fn();
    vi.stubGlobal('fetch', fetchImpl);
    toggleFavorite('guest');

    await vi.advanceTimersByTimeAsync(800);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(getTacticsProgress().favorites).toEqual(['guest']);
  });

  it('登录后的进度修改会自动同步，不必等页面重新显示', async () => {
    browserTimers();
    setTacticsPlayer(1);
    const fetchImpl = vi.fn(async (url, init) => {
      expect(url).toBe('/api/v1/chess_progress_save.php');
      const sent = JSON.parse(init.body);
      sent.sync.dirty = false;
      return response({ ok: true, progress: sent });
    });
    vi.stubGlobal('fetch', fetchImpl);

    toggleFavorite('auto-sync');
    expect(fetchImpl).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(800);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(getTacticsProgress().favorites).toEqual(['auto-sync']);
    expect(getProgressSyncState().status).toBe('synced');
  });

  it('自动同步失败后保留本机改动，不会无限重试', async () => {
    browserTimers();
    setTacticsPlayer(1);
    const fetchImpl = vi.fn(async () => { throw new Error('offline'); });
    vi.stubGlobal('fetch', fetchImpl);

    toggleFavorite('offline');
    await vi.advanceTimersByTimeAsync(800);
    expect(getProgressSyncState()).toMatchObject({ status: 'failed', code: 'network' });
    expect(getTacticsProgress().favorites).toEqual(['offline']);
    expect(getTacticsProgress().sync.dirty).toBe(true);

    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('持续冲突只提示，不无限自动重试', async () => {
    browserTimers();
    setTacticsPlayer(1);
    const fetchImpl = vi.fn(async (url, init) => {
      const sent = JSON.parse(init.body);
      return response({
        ok: false,
        code: 'conflict',
        conflicts: [{ kind: 'favorites', id: 'conflict-loop' }],
        progress: sent,
      }, 409);
    });
    vi.stubGlobal('fetch', fetchImpl);

    toggleFavorite('conflict-loop');
    await vi.advanceTimersByTimeAsync(800);
    expect(getProgressSyncState()).toMatchObject({ status: 'conflict', code: 'conflict' });
    expect(getTacticsProgress().sync.dirty).toBe(true);

    await vi.advanceTimersByTimeAsync(10000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(getTacticsProgress().favorites).toEqual(['conflict-loop']);
  });

  it('有未同步改动时先 POST，成功后标记为已同步', async () => {
    setTacticsPlayer(1);
    toggleFavorite('a');
    const fetchImpl = vi.fn(async (url, init) => {
      expect(url).toBe('/api/v1/chess_progress_save.php');
      expect(init.method).toBe('POST');
      expect(init.credentials).toBe('same-origin');
      expect(init.headers['Content-Type']).toBe('application/json');
      const sent = JSON.parse(init.body);
      sent.sync.dirty = false;
      return response({ ok: true, progress: sent });
    });
    expect((await syncProgress({ fetchImpl })).status).toBe('synced');
    expect(getTacticsProgress().favorites).toEqual(['a']);
    expect(getTacticsProgress().sync.dirty).toBe(false);
  });

  it('本地干净时用 GET 拉取另一台设备的进度', async () => {
    setTacticsPlayer(1);
    replaceTacticsProgress(emptyProgress());
    const remote = emptyProgress();
    remote.favorites = ['remote'];
    remote.sync.records.favorites.remote = 50;
    const fetchImpl = vi.fn(async (url, init) => {
      expect(url).toBe('/api/v1/chess_progress_get.php');
      expect(init.method).toBe('GET');
      return response({ ok: true, progress: remote });
    });
    expect((await syncProgress({ fetchImpl })).status).toBe('synced');
    expect(getTacticsProgress().favorites).toEqual(['remote']);
  });

  it('请求期间的新操作会与旧响应重新合并，并保持待同步', async () => {
    setTacticsPlayer(1);
    toggleFavorite('a');
    const wait = deferred();
    const fetchImpl = vi.fn(async (url, init) => {
      const sent = JSON.parse(init.body);
      sent.sync.dirty = false;
      await wait.promise;
      return response({ ok: true, progress: sent });
    });
    const syncing = syncProgress({ fetchImpl });
    recordAttempt('a', true);
    wait.resolve();
    expect((await syncing).status).toBe('pending');
    expect(getTacticsProgress().favorites).toEqual(['a']);
    expect(getTacticsProgress().progress.a).toMatchObject({ attempts: 1, solved: true });
    expect(getTacticsProgress().sync.dirty).toBe(true);
  });

  it('重叠同步不会吞掉请求期间新修改的后续上传', async () => {
    browserTimers();
    setTacticsPlayer(1);
    toggleFavorite('before-request');
    const wait = deferred();
    let calls = 0;
    const fetchImpl = vi.fn(async (url, init) => {
      calls += 1;
      if (calls === 1) {
        await wait.promise;
        throw new Error('offline');
      }
      const sent = JSON.parse(init.body);
      sent.sync.dirty = false;
      return response({ ok: true, progress: sent });
    });
    vi.stubGlobal('fetch', fetchImpl);

    const syncing = syncProgress({ fetchImpl });
    recordAttempt('during-request', true);
    expect(syncProgress({ fetchImpl })).toBe(syncing);
    wait.reject(new Error('offline'));
    expect((await syncing).status).toBe('failed');
    expect(getTacticsProgress().sync.dirty).toBe(true);

    await vi.advanceTimersByTimeAsync(800);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(getProgressSyncState().status).toBe('synced');
    expect(getTacticsProgress().progress['during-request']).toMatchObject({ attempts: 1, solved: true });
  });

  it('分享链接更换后，迟到的旧 GET 不能把旧链接合并回来', async () => {
    setTacticsPlayer(1);
    saveProblemSet('基础训练', []);
    const old = getTacticsProgress();
    old.problemSets.基础训练.shareToken = 'a'.repeat(43);
    old.sync.revision = 10;
    old.sync.records.problemSets.基础训练 = 10;
    replaceTacticsProgress(old, { dirty: false });
    const wait = deferred();
    const fetchImpl = vi.fn(async () => {
      await wait.promise;
      return response({ ok: true, progress: old });
    });
    const syncing = syncProgress({ fetchImpl });
    const beforeShare = getTacticsSyncIdentity();
    const rotated = cloneProgress(old);
    rotated.problemSets.基础训练.shareToken = 'b'.repeat(43);
    rotated.sync.revision = 20;
    rotated.sync.records.problemSets.基础训练 = 20;
    expect(applySharedProgress(rotated, beforeShare)).toBe(true);

    wait.resolve();
    expect((await syncing).status).toBe('synced');
    expect(getTacticsProgress().problemSets.基础训练.shareToken).toBe('b'.repeat(43));
    expect(getTacticsProgress().sync.dirty).toBe(false);
  });

  it('切换账号后，旧账号的迟到响应不能写进新账号', async () => {
    setTacticsPlayer(1);
    toggleFavorite('account-one');
    const wait = deferred();
    const fetchImpl = vi.fn(async () => {
      await wait.promise;
      const remote = emptyProgress();
      remote.favorites = ['stale-response'];
      remote.sync.records.favorites['stale-response'] = 9999999999999;
      return response({ ok: true, progress: remote });
    });
    const syncing = syncProgress({ fetchImpl });
    setTacticsPlayer(2);
    toggleFavorite('account-two');
    wait.resolve();
    await syncing;
    expect(getTacticsProgress().favorites).toEqual(['account-two']);
    expect(getProgressSyncState().status).toBe('pending');
    setTacticsPlayer(1);
    expect(getTacticsProgress().favorites).toEqual(['account-one']);
  });

  it('同版本冲突保留当前设备数据，并明确显示冲突', async () => {
    setTacticsPlayer(1);
    const local = emptyProgress();
    local.problemSets.A = { name: 'A', count: 1, savedAt: 1, problems: [{ id: 'local' }] };
    local.sync.records.problemSets.A = 50;
    replaceTacticsProgress(local, { dirty: true });
    const remote = cloneProgress(local);
    remote.problemSets.A.problems = [{ id: 'remote' }];
    const fetchImpl = vi.fn(async () => response({
      ok: false,
      code: 'conflict',
      conflicts: [{ kind: 'problemSets', id: 'A' }],
      progress: remote,
    }, 409));
    const result = await syncProgress({ fetchImpl });
    expect(result.status).toBe('conflict');
    expect(result.conflicts).toEqual([{ kind: 'problemSets', id: 'A' }]);
    expect(getTacticsProgress().problemSets.A.problems).toEqual([{ id: 'local' }]);
    expect(getTacticsProgress().sync.dirty).toBe(true);
  });

  it('网络失败不丢待同步数据，恢复联网后可重试', async () => {
    setTacticsPlayer(1);
    toggleFavorite('a');
    const failed = await syncProgress({ fetchImpl: vi.fn(async () => { throw new Error('offline'); }) });
    expect(failed.status).toBe('failed');
    expect(getTacticsProgress().favorites).toEqual(['a']);
    expect(getTacticsProgress().sync.dirty).toBe(true);
    const retry = await syncProgress({
      fetchImpl: vi.fn(async (url, init) => {
        const sent = JSON.parse(init.body);
        sent.sync.dirty = false;
        return response({ ok: true, progress: sent });
      }),
    });
    expect(retry.status).toBe('synced');
  });
});
