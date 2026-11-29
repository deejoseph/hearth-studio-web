import { describe, expect, it } from 'vitest';
import {
  cloneProgress,
  emptyProgress,
  isProgressSnapshot,
  markProgressDeleted,
  markProgressRecord,
  mergeProgress,
  mergeServerProgress,
  prepareProgress,
} from '../src/game/progressMerge.js';

function snapshot() {
  return emptyProgress();
}

function attempt(value, revision) {
  const out = snapshot();
  out.progress.a = value;
  out.sync.records.progress.a = revision;
  return out;
}

describe('学习进度快照', () => {
  it('旧数据迁移为带版本号的快照，不把旧记录放大成当前时间', () => {
    const now = Date.now;
    Date.now = () => 9000000000000000;
    try {
      const out = prepareProgress({
        favorites: ['a'],
        progress: { a: { attempts: 2, solved: true, lastAttempt: 100 } },
        problemSets: { 入门: { name: '入门', savedAt: 200, count: 0, problems: [] } },
        readTopics: ['setup'],
        userRating: 1200,
      });
      expect(out.sync.records.progress.a).toBe(100);
      expect(out.sync.records.problemSets['入门']).toBe(200);
      expect(out.sync.records.favorites.a).toBe(1);
      expect(out.sync.ratingRevision).toBe(200);
      expect(out.sync.dirty).toBe(true);
      expect(isProgressSnapshot(out)).toBe(true);
    } finally {
      Date.now = now;
    }
  });

  it('迁移和合并外部 ID 时保留为普通键，不改变对象原型', () => {
    const legacy = {
      progress: { ['__proto__']: { attempts: 1, solved: false, lastAttempt: 10 } },
    };
    const prepared = prepareProgress(legacy);
    expect(Object.hasOwn(prepared.progress, '__proto__')).toBe(true);
    expect(Object.hasOwn(prepared.sync.records.progress, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(prepared.progress)).toBe(Object.prototype);

    const incoming = snapshot();
    Object.defineProperty(incoming.progress, '__proto__', {
      value: { attempts: 2, solved: true, lastAttempt: 20 }, enumerable: true,
    });
    Object.defineProperty(incoming.sync.records.progress, '__proto__', {
      value: 20, enumerable: true,
    });
    incoming.sync.revision = 20;
    const out = mergeProgress(snapshot(), incoming, { now: 1000 });
    expect(out.conflicts).toEqual([]);
    expect(Object.hasOwn(out.snapshot.progress, '__proto__')).toBe(true);
    expect(Object.hasOwn(out.snapshot.sync.records.progress, '__proto__')).toBe(true);
    expect(out.snapshot.progress.__proto__).toEqual({ attempts: 2, solved: true, lastAttempt: 20 });
    expect(Object.getPrototypeOf(out.snapshot.progress)).toBe(Object.prototype);
    expect(isProgressSnapshot(out.snapshot)).toBe(true);
  });

  it('删除写墓碑，再次收藏会生成更新的复活版本', () => {
    const out = snapshot();
    out.favorites = ['a'];
    markProgressRecord(out, 'favorites', 'a');
    const deleted = markProgressDeleted(out, 'favorites', 'a');
    out.favorites = [];
    expect(out.favorites).toEqual([]);
    expect(out.sync.deleted.favorites.a).toBe(deleted);
    const restored = markProgressRecord(out, 'favorites', 'a');
    out.favorites.push('a');
    expect(restored).toBeGreaterThan(deleted);
    expect(out.sync.deleted.favorites.a).toBeUndefined();
  });
});

describe('多设备合并', () => {
  it('做题次数取最大值、 solved 保持为真，重试同一快照不再产生冲突', () => {
    const left = attempt({ attempts: 3, solved: false, lastAttempt: 100 }, 10);
    const right = attempt({ attempts: 1, solved: true, lastAttempt: 200 }, 20);
    const first = mergeProgress(left, right, { now: 1000 });
    expect(first.conflicts).toEqual([]);
    expect(first.snapshot.progress.a).toEqual({ attempts: 3, solved: true, lastAttempt: 200 });
    expect(first.snapshot.sync.records.progress.a).toBe(1000);
    const retry = mergeProgress(first.snapshot, right, { now: 1001 });
    expect(retry.conflicts).toEqual([]);
    expect(retry.snapshot).toEqual(first.snapshot);
  });

  it('同版本但内容分叉时保留当前设备数据并报告冲突', () => {
    const left = snapshot();
    left.problemSets.A = { name: 'A', count: 1, savedAt: 1, problems: [{ id: 'local' }] };
    left.sync.records.problemSets.A = 50;
    const right = cloneProgress(left);
    right.problemSets.A.problems = [{ id: 'remote' }];
    const out = mergeProgress(left, right, { now: 1000 });
    expect(out.conflicts).toEqual([{ kind: 'problemSets', id: 'A' }]);
    expect(out.snapshot.problemSets.A.problems).toEqual([{ id: 'local' }]);
  });

  it('新墓碑阻止旧设备复活已删除数据', () => {
    const left = attempt({ attempts: 1, solved: false, lastAttempt: 10 }, 10);
    const right = snapshot();
    right.sync.deleted.progress.a = 20;
    const out = mergeProgress(left, right, { now: 1000 });
    expect(out.snapshot.progress.a).toBeUndefined();
    expect(out.snapshot.sync.deleted.progress.a).toBe(20);
  });

  it('清空标记移除更早记录，但保留清空后新建的记录', () => {
    const current = attempt({ attempts: 1, solved: false, lastAttempt: 10 }, 10);
    current.favorites = ['old'];
    current.sync.records.favorites.old = 11;
    const incoming = cloneProgress(current);
    incoming.sync.clearRevision = 100;
    incoming.sync.revision = 100;
    incoming.progress.a.attempts = 2;
    incoming.progress.a.lastAttempt = 101;
    incoming.sync.records.progress.a = 101;
    incoming.favorites.push('new');
    incoming.sync.records.favorites.new = 102;
    const out = mergeProgress(current, incoming, { now: 103 });
    expect(out.snapshot.progress.a.attempts).toBe(2);
    expect(out.snapshot.favorites).toEqual(['new']);
    expect(out.snapshot.sync.deleted.favorites.old).toBeUndefined();
  });

  it('评级按独立版本号合并', () => {
    const left = snapshot();
    left.userRating = 1100;
    left.sync.ratingRevision = 10;
    const right = snapshot();
    right.userRating = 1300;
    right.sync.ratingRevision = 20;
    expect(mergeProgress(left, right).snapshot.userRating).toBe(1300);
    right.sync.ratingRevision = 10;
    expect(mergeProgress(left, right).conflicts).toEqual([{ kind: 'rating', id: 'userRating' }]);
  });
});

describe('服务端分享状态合并', () => {
  function shared(token, revision = 20) {
    const out = snapshot();
    out.problemSets.基础 = { name: '基础', count: 0, savedAt: revision, problems: [] };
    if (token) out.problemSets.基础.shareToken = token;
    out.sync.records.problemSets.基础 = revision;
    out.sync.revision = revision;
    return out;
  }

  it('同版本响应以服务端新链接为准，不把旧设备带回旧链接', () => {
    const local = shared('a'.repeat(43));
    const server = shared('b'.repeat(43));
    const out = mergeServerProgress(local, server, { now: 1000 });
    expect(out.conflicts).toEqual([]);
    expect(out.snapshot.problemSets.基础.shareToken).toBe('b'.repeat(43));
    expect(local.problemSets.基础.shareToken).toBe('a'.repeat(43));
    expect(server.problemSets.基础.shareToken).toBe('b'.repeat(43));
  });

  it('服务端没有链接时删除本地注入或已撤销的链接', () => {
    const local = shared('c'.repeat(43));
    const server = shared(null);
    const out = mergeServerProgress(local, server, { now: 1000 });
    expect(out.conflicts).toEqual([]);
    expect(out.snapshot.problemSets.基础).not.toHaveProperty('shareToken');
  });

  it('保留请求期间较新的本地内容，但链接仍以服务端为准', () => {
    const local = shared('a'.repeat(43), 30);
    local.problemSets.基础.problems = [{ id: 'local-new' }];
    local.problemSets.基础.count = 1;
    const server = shared('b'.repeat(43), 20);
    const out = mergeServerProgress(local, server, { now: 1000 });
    expect(out.conflicts).toEqual([]);
    expect(out.snapshot.problemSets.基础.problems).toEqual([{ id: 'local-new' }]);
    expect(out.snapshot.problemSets.基础.count).toBe(1);
    expect(out.snapshot.problemSets.基础.shareToken).toBe('b'.repeat(43));
  });
});
