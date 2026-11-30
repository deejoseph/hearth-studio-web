import { describe, expect, it } from 'vitest';
import {
  ClassSession,
  classAdoptions,
  classAskState,
  classBranchLabel,
} from '../src/net/classroom.js';

// 提问与采纳的口径服务端各有一份（chess_class_ask_state / chess_class_branch_label），
// 两边都从同一条事件表里现读，服务端不再单发状态。这里锁住客户端那一份。

const FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
const askAt = (seq, ply, fen = FEN) => ({ seq, type: 'ask', data: { ply, fen } });
const promote = (seq, data) => ({ seq, type: 'promote', data });

describe('现在生效的提问', () => {
  it('老师最后一次的提问生效', () => {
    expect(classAskState([askAt(1, 1), askAt(2, 2)])).toEqual({ ply: 2, fen: FEN });
  });

  it('走子、悔棋、采纳、新局让问题作废', () => {
    for (const type of ['move', 'undo', 'reset', 'promote']) {
      expect(classAskState([askAt(1, 1), { seq: 2, type, data: { san: 'e5' } }])).toBeNull();
    }
  });

  it('学生的答案、老师的拆解、举手和标注都不作废', () => {
    const events = [
      askAt(1, 1),
      { seq: 2, type: 'branch', data: { path: [], ply: 1, san: 'c5', named: true } },
      { seq: 3, type: 'branch', data: { path: [0], ply: 1, san: 'd4' } },
      { seq: 4, type: 'annotation', data: { annotations: [] } },
      { seq: 5, type: 'hand', data: { action: 'raise' } },
      { seq: 6, type: 'approve', data: { playerId: 7, approve: true } },
    ];
    expect(classAskState(events)).toEqual({ ply: 1, fen: FEN });
  });

  it('没有局面号或没有局面的提问不算生效', () => {
    expect(classAskState([{ seq: 1, type: 'ask', data: { ply: 1 } }])).toBeNull();
    expect(classAskState([{ seq: 1, type: 'ask', data: { ply: 1, fen: '' } }])).toBeNull();
    expect(classAskState([{ seq: 1, type: 'ask', data: { ply: '1', fen: FEN } }])).toBeNull();
    expect(classAskState([{ seq: 1, type: 'ask', data: { ply: -1, fen: FEN } }])).toBeNull();
    expect(classAskState([{ seq: 1, type: 'ask' }])).toBeNull();
  });

  it('空事件表读得出，问在第 0 手也算', () => {
    expect(classAskState([])).toBeNull();
    expect(classAskState(null)).toBeNull();
    expect(classAskState([askAt(1, 0, FEN)])).toEqual({ ply: 0, fen: FEN });
  });
});

describe('谁的答案被采纳成了正解', () => {
  it('按位置记下手法和名字', () => {
    const byPly = classAdoptions([
      promote(1, { ply: 1, san: 'c5', label: 'Anna' }),
      promote(2, { ply: 3, san: 'Nf6', label: 'Bea' }),
    ]);
    expect([...byPly]).toEqual([[1, { san: 'c5', label: 'Anna' }], [3, { san: 'Nf6', label: 'Bea' }]]);
  });

  it('同一位置以最后一次采纳为准，点错了能换回来', () => {
    const byPly = classAdoptions([
      promote(1, { ply: 1, san: 'c5', label: 'Anna' }),
      promote(2, { ply: 1, san: 'd5', label: 'Bea' }),
    ]);
    expect(byPly.get(1)).toEqual({ san: 'd5', label: 'Bea' });
  });

  it('采纳匿名支线等于把这个位置的名字撤掉', () => {
    const byPly = classAdoptions([
      promote(1, { ply: 1, san: 'c5', label: 'Anna' }),
      promote(2, { ply: 1, san: 'd5', label: '  ' }),
    ]);
    expect(byPly.has(1)).toBe(false);
  });

  it('缺手法或位置号的事件略过，名字两边空格去掉', () => {
    const byPly = classAdoptions([
      promote(1, { ply: 1, san: '', label: 'Anna' }),
      promote(2, { ply: null, san: 'c5', label: 'Bea' }),
      promote(3, { ply: -1, san: 'c5', label: 'Cai' }),
      promote(4, { ply: 2, san: 'Nf6', label: '  Dan  ' }),
      { seq: 5, type: 'promote' },
      { seq: 6, type: 'move', data: { san: 'e5' } },
    ]);
    expect([...byPly]).toEqual([[2, { san: 'Nf6', label: 'Dan' }]]);
  });

  it('空事件表给一张空表', () => {
    expect([...classAdoptions([])]).toEqual([]);
    expect([...classAdoptions(null)]).toEqual([]);
  });
});

describe('支线上署的名字', () => {
  it('并掉多余空白与控制字符', () => {
    expect(classBranchLabel('  Anna\n  Bo ')).toBe('Anna Bo');
    expect(classBranchLabel('An\tta')).toBe('An ta');
  });

  it('超过 24 字算没名字，按字数不按字节', () => {
    expect(classBranchLabel('a'.repeat(24))).toBe('a'.repeat(24));
    expect(classBranchLabel('a'.repeat(25))).toBe('');
    const cn = '青'.repeat(24);
    expect(classBranchLabel(cn)).toBe(cn);
    expect(classBranchLabel('青'.repeat(25))).toBe('');
  });

  it('没登录、只有 emoji 的昵称也留得下', () => {
    expect(classBranchLabel('小象🐘')).toBe('小象🐘');
    expect(classBranchLabel(null)).toBe('');
    expect(classBranchLabel(undefined)).toBe('');
  });
});

describe('会话从事件表里现读这两样', () => {
  const session = (events) => Object.assign(new ClassSession({ api: {} }), { events });

  it('提问和署名都跟着事件表变，不是另存的一份状态', () => {
    const s = session([]);
    expect(s.ask).toBeNull();
    expect([...s.adoptions]).toEqual([]);

    s.events.push(askAt(1, 2));
    expect(s.ask).toEqual({ ply: 2, fen: FEN });

    s.events.push(promote(2, { ply: 2, san: 'c5', label: 'Anna' }));
    // 采纳让那次提问作废，署名却留在主线的那个位置上。
    expect(s.ask).toBeNull();
    expect(s.adoptions.get(2)).toEqual({ san: 'c5', label: 'Anna' });
  });
});
