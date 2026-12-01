import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnnotationOverlay, setAnnotationPlayer } from '../src/ui/annotations.js';

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const drawing = (square, color) => [{ type: 'square', square, color }];

let storage;

function overlay() {
  const node = Object.create(AnnotationOverlay.prototype);
  node.ctx = { getFen: () => FEN, getOrientation: () => 'w' };
  node.annotations = new Map();
  node._render = vi.fn();
  node.onEdit = vi.fn();
  return node;
}

beforeEach(() => {
  storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  });
  setAnnotationPlayer(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('account-specific annotations', () => {
  it('loads only the current account drawings and redraws after a switch', () => {
    const node = overlay();
    node.annotations.set(FEN, drawing('e4', '#ffeb3b'));
    node._save();

    // 游客 → 账号：登出期间画的那一笔跟人走进账号桶，游客桶当场清空。
    setAnnotationPlayer(101);
    node.refresh();
    expect(node.annotations.get(FEN)).toEqual(drawing('e4', '#ffeb3b'));
    expect(node._render).toHaveBeenCalledOnce();
    expect(node.onEdit).not.toHaveBeenCalled();
    expect(storage.has('chess-annotations:guest')).toBe(false);

    node.annotations.set(FEN, drawing('d4', '#2196f3'));
    node._save();
    setAnnotationPlayer(202);
    node.refresh();
    expect(node.annotations.size).toBe(0);

    // 搬走之后退出登录不再看得见 —— 那是上一个身份的数据，不是这台设备的。
    setAnnotationPlayer(null);
    node.refresh();
    expect(node.annotations.size).toBe(0);

    setAnnotationPlayer(101);
    node.refresh();
    expect(node.annotations.get(FEN)).toEqual(drawing('d4', '#2196f3'));
    expect([...storage.keys()]).toEqual(['chess-annotations:101']);
  });

  it('clears only the current account drawings', () => {
    const node = overlay();
    node.annotations.set(FEN, drawing('e4', '#ffeb3b'));
    node._save();

    setAnnotationPlayer(101);
    node.refresh();
    node.annotations.set(FEN, drawing('d4', '#2196f3'));
    node._save();

    node.clearAll();

    expect(node.annotations.size).toBe(0);
    expect(storage.has('chess-annotations:101')).toBe(true);
    expect(JSON.parse(storage.get('chess-annotations:101'))).toEqual({});
    expect(storage.has('chess-annotations:guest')).toBe(false);
  });

  it('drops the old shared drawings on first identity setup without touching guest data', async () => {
    const shared = { [FEN]: drawing('e4', '#ffeb3b') };
    storage.set('chess-annotations', JSON.stringify(shared));
    storage.set('chess-annotations:guest', JSON.stringify(shared));
    vi.resetModules();
    const fresh = await import('../src/ui/annotations.js');

    fresh.setAnnotationPlayer(null);

    expect(storage.has('chess-annotations')).toBe(false);
    expect(JSON.parse(storage.get('chess-annotations:guest'))).toEqual(shared);
  });
});
