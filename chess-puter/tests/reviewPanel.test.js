import { describe, expect, it, vi } from 'vitest';
import { mountReviewPanel } from '../src/ui/reviewPanel.js';

vi.mock('../src/ui/evalGraph.js', () => ({
  mountEvalGraph: () => ({ setCurrentPly() {}, destroy() {} }),
}));

function fakeNode(name = '', text = '') {
  const listeners = new Map();
  const node = {
    name,
    children: [],
    className: '',
    dataset: {},
    style: {},
    title: '',
    _text: text,
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {},
    addEventListener(type, fn) { listeners.set(type, fn); },
    emit(type) { listeners.get(type)?.(); },
    append(...children) { node.children.push(...children); },
    appendChild(child) { node.children.push(child); return child; },
    replaceChildren(...children) { node.children = children; },
    querySelectorAll() { return []; },
  };
  Object.defineProperty(node, 'textContent', {
    get: () => node._text,
    set: (value) => { node._text = String(value); },
  });
  Object.defineProperty(node, 'innerHTML', {
    get: () => '',
    set: (value) => { if (value === '') node.children = []; },
  });
  return node;
}

function findAll(node, predicate) {
  return [node, ...node.children.flatMap((child) => findAll(child, predicate))]
    .filter(predicate);
}

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const mistake = {
  ply: 0,
  fen: FEN,
  fenBefore: FEN,
  move: 'e2e4',
  bestMove: 'd2d4',
  classification: 'blunder',
  loss: 250,
  evalBefore: 0,
  evalAfter: -250,
};

function mount(results, onPractice = vi.fn()) {
  const container = fakeNode('div');
  vi.stubGlobal('document', { createElement: (name) => fakeNode(name) });
  const panel = mountReviewPanel(container, {
    results,
    sans: results.map((_, index) => index === 0 ? 'e4' : 'Nf3'),
    gameOrigin: FEN,
    onPractice,
  });
  return { container, panel, onPractice };
}

describe('复盘报告练习入口', () => {
  it('有有效错着时显示按钮，点击后交出转换后的题', () => {
    const { container, panel, onPractice } = mount([mistake]);
    const button = findAll(container, (node) => node.className.includes('review-practice-button'))[0];
    expect(button.textContent).toBe('练习这些错着 (1)');
    button.emit('click');
    expect(onPractice).toHaveBeenCalledTimes(1);
    expect(onPractice.mock.calls[0][0][0]).toMatchObject({
      source: 'review',
      fen: FEN,
      solution: ['d2d4'],
      review: { playedSan: 'e4', classification: 'blunder', loss: 250 },
    });
    panel.destroy();
  });

  it('没有有效错着时不显示练习按钮', () => {
    const { container, panel, onPractice } = mount([
      { ...mistake, classification: 'best', bestMove: 'e2e4', loss: 0 },
      { ...mistake, ply: 1, bestMove: '(none)' },
    ]);
    expect(findAll(container, (node) => node.className.includes('review-practice-button'))).toEqual([]);
    expect(onPractice).not.toHaveBeenCalled();
    panel.destroy();
  });

  it('阈值说明使用统一的错着与漏着标签', () => {
    const { container, panel } = mount([]);
    const rows = findAll(container, (node) => node.className === 'review-threshold-row');
    expect(rows.map((row) => row.children[1].textContent))
      .toEqual(['最佳', '好棋', '不精确', '漏着', '错着']);
    panel.destroy();
  });
});
