import { describe, it, expect } from 'vitest';
import {
  BATCH_MOVETIME,
  batchCandidates,
  buildReview,
  estimateBatchMinutes,
  estimateBatchMs,
  replayEntry,
  runBatch,
} from '../src/game/reviewBatch.js';

const entry = (over = {}) => ({
  id: 'g1',
  at: 1700000000000,
  origin: 'imported',
  mode: null,
  sans: ['e4', 'e5', 'Nf3'],
  result: '*',
  white: 'A',
  black: 'B',
  termination: 'unknown',
  ...over,
});

const reviewed = (over = {}) => {
  const base = entry(over);
  return {
    ...base,
    review: {
      sans: base.sans,
      fens: Array.from({ length: base.sans.length + 1 }, (_, i) => `f${i} w`),
      results: base.sans.map((_, ply) => ({ ply, classification: 'good' })),
    },
  };
};

/** 每个局面都给同一个分，只关心流程对不对。 */
function stubController() {
  return {
    calls: [],
    async analyze({ fen, movetime }) {
      this.calls.push({ fen, movetime });
      return {
        bestmove: 'e2e4',
        lines: [{ depth: 10, score: { type: 'cp', value: 10 }, pv: ['e2e4'] }],
      };
    },
  };
}

describe('batchCandidates', () => {
  it('只挑上传的、还没带复盘表、走法非空的对局', () => {
    const candidates = batchCandidates([
      entry({ id: 'a' }),
      entry({ id: 'b', origin: 'played' }),
      reviewed({ id: 'c' }),
      entry({ id: 'd', review: null }),
      entry({ id: 'e', sans: [] }),
      null,
    ]);
    expect(candidates.map((item) => item.id)).toEqual(['a', 'd']);
  });

  it('复盘表和主线对不上数的行要重算', () => {
    const broken = reviewed({ id: 'x' });
    broken.review.results = broken.review.results.slice(0, 1);
    expect(batchCandidates([broken]).map((item) => item.id)).toEqual(['x']);
  });

  it('算完一局之后它就从候选里消失 —— 续跑靠的就是这一点', () => {
    const first = entry({ id: 'a' });
    const second = entry({ id: 'b' });
    const before = batchCandidates([first, second]);
    expect(before.map((item) => item.id)).toEqual(['a', 'b']);
    const done = { ...first, review: reviewed().review };
    expect(batchCandidates([done, second]).map((item) => item.id)).toEqual(['b']);
  });
});

describe('estimateBatch', () => {
  it('每局按手数 × movetime，加一次终局收尾', () => {
    expect(estimateBatchMs([entry({ sans: ['e4'] }), entry({ sans: ['e4', 'e5'] })], 400))
      .toBe((1 * 400 + 200) + (2 * 400 + 200));
  });

  it('分钟数向上取整，不足一分钟按一分钟说', () => {
    expect(estimateBatchMinutes([entry({ sans: ['e4'] })])).toBe(1);
    // 150 手 × 400ms = 60s + 收尾，正好一分钟出头
    const long = Array.from({ length: 150 }, () => entry({ sans: ['e4'] }));
    expect(estimateBatchMinutes(long)).toBe(2);
  });

  it('空批次不用等', () => {
    expect(estimateBatchMs([])).toBe(0);
    expect(estimateBatchMinutes([])).toBe(1);
  });
});

describe('replayEntry', () => {
  it('从标准开局重放出 FEN 与 UCI', () => {
    const { fens, moves, error } = replayEntry(entry({ sans: ['e4', 'e5'] }));
    expect(error).toBeUndefined();
    expect(fens).toHaveLength(3);
    expect(moves).toEqual(['e2e4', 'e7e5']);
    expect(fens[0]).toContain(' w ');
  });

  it('带升变的走法写成 UCI 的小写棋子字母', () => {
    const { moves, error } = replayEntry(entry({
      startFen: '4k3/P7/8/8/8/8/8/4K3 w - - 0 1',
      sans: ['a8=Q+'],
    }));
    expect(error).toBeUndefined();
    expect(moves).toEqual(['a7a8q']);
  });

  it('从残局 FEN 开局时按它自己重放，不按标准局', () => {
    const { fens, error } = replayEntry(entry({
      startFen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1',
      sans: ['e4'],
    }));
    expect(error).toBeUndefined();
    expect(fens).toHaveLength(2);
    expect(fens[0]).not.toContain('pppppppp');
  });

  it('走不通的手要说清是哪一手', () => {
    const { error, fens } = replayEntry(entry({ sans: ['e4', 'e4'] }));
    expect(fens).toBeUndefined();
    expect(error).toContain('第 2 手');
  });

  it('开局 FEN 非法就整局拒绝', () => {
    expect(replayEntry(entry({ startFen: 'not a fen', sans: ['e4'] })).error)
      .toContain('开局位置');
  });
});

describe('buildReview', () => {
  it('产出和单局复盘同形状的 review，movetime 默认 400', async () => {
    const controller = stubController();
    const review = await buildReview(entry(), controller);
    expect(review.sans).toEqual(['e4', 'e5', 'Nf3']);
    expect(review.fens).toHaveLength(4);
    expect(review.results).toHaveLength(3);
    expect(review.results.every((result) => typeof result.classification === 'string')).toBe(true);
    expect(controller.calls[0].movetime).toBe(BATCH_MOVETIME);
    expect(BATCH_MOVETIME).toBe(400);
  });

  it('重放不了就抛，交给批量流程记失败', async () => {
    await expect(buildReview(entry({ sans: ['e4', 'e4'] }), stubController()))
      .rejects.toThrow('第 2 手');
  });

  it('逐手进度回调带着手数', async () => {
    const seen = [];
    await buildReview(entry(), stubController(), {
      onProgress: ({ current, total }) => seen.push([current, total]),
    });
    expect(seen[0]).toEqual([0, 3]);
    expect(seen[seen.length - 1]).toEqual([3, 3]);
  });
});

describe('runBatch', () => {
  const three = [entry({ id: 'a' }), entry({ id: 'b' }), entry({ id: 'c' })];

  it('顺序算、每局落盘、计数对得上', async () => {
    const order = [];
    const saved = [];
    const result = await runBatch({
      entries: three,
      analyzeOne: async (item) => {
        order.push(`analyze:${item.id}`);
        return { id: item.id };
      },
      save: async (item, review) => {
        order.push(`save:${item.id}`);
        saved.push(review.id);
      },
    });
    expect(result).toEqual({ total: 3, done: 3, failed: 0, stopped: false });
    expect(order).toEqual(['analyze:a', 'save:a', 'analyze:b', 'save:b', 'analyze:c', 'save:c']);
    expect(saved).toEqual(['a', 'b', 'c']);
  });

  it('一局失败只记账，下一局照算', async () => {
    const failures = [];
    const result = await runBatch({
      entries: three,
      analyzeOne: async (item) => {
        if (item.id === 'b') throw new Error('引擎中途出错');
        return {};
      },
      save: () => {},
      onProgress: (event) => {
        if (event.type === 'fail') failures.push([event.entry.id, event.message]);
      },
    });
    expect(result).toMatchObject({ done: 2, failed: 1 });
    expect(failures).toEqual([['b', '引擎中途出错']]);
  });

  it('停在两局之间：正在算的那局算完，剩下的留给下次', async () => {
    let stop = false;
    const analyzed = [];
    const result = await runBatch({
      entries: three,
      analyzeOne: async (item) => {
        analyzed.push(item.id);
        if (item.id === 'a') stop = true;
        return {};
      },
      save: () => {},
      shouldStop: () => stop,
    });
    expect(result).toEqual({ total: 3, done: 1, failed: 0, stopped: true });
    expect(analyzed).toEqual(['a']);
  });

  it('逐手进度带局号与手数', async () => {
    const plies = [];
    await runBatch({
      entries: [entry({ id: 'a' })],
      analyzeOne: async (item, onPly) => {
        onPly(0, 3);
        onPly(1, 3);
        return {};
      },
      save: () => {},
      onProgress: (event) => {
        if (event.type === 'ply') plies.push([event.ply, event.plies, event.total]);
      },
    });
    expect(plies).toEqual([[0, 3, 1], [1, 3, 1]]);
  });

  it('空批次直接收尾', async () => {
    const events = [];
    const result = await runBatch({
      entries: [],
      analyzeOne: async () => {},
      save: () => {},
      onProgress: (event) => events.push(event.type),
    });
    expect(result).toEqual({ total: 0, done: 0, failed: 0, stopped: false });
    expect(events).toEqual(['end']);
  });
});
