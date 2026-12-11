/**
 * 上传棋谱的批量复盘（#494）。
 *
 * 上传进来的棋谱入库时只有走法，没有分析列 —— 统计里的对局质量只能空着
 * （见 chess_stats_core.php 的 imported_not_analyzed）。这里把「还没算过的
 * 上传对局」挨个喂给现成的 analyzeGame，算完的结果按 library.js 的 review
 * 字段存回去，服务端再从 review 推出准确率/错着数。
 *
 * 续跑不另立账：候选每一轮都从棋谱库现算 —— 已经带上可复盘表的行不在候选里。
 * 中途关掉再点一次，就是接着算剩下的。
 */

import { Chess, START_FEN } from '../engine/chess.js';
import { analyzeGame } from './review.js';

/** 和棋盘上单局复盘同一个 movetime（main.js 的 startReview），两边准确率才可比。 */
export const BATCH_MOVETIME = 400;

/** 终局那一步 analyzeGame 固定用 200ms 收尾，估时也算上。 */
const FINAL_SEARCH_MS = 200;

function hasReview(entry) {
  const review = entry?.review;
  return Boolean(
    review
    && Array.isArray(review.results)
    && Array.isArray(entry.sans)
    && review.results.length === entry.sans.length,
  );
}

/** 棋谱库里还没跑过分析的上传对局。续跑 = 再调一次它：算过的行自带 review。 */
export function batchCandidates(entries) {
  return (entries ?? []).filter((entry) => entry?.origin === 'imported'
    && Array.isArray(entry.sans)
    && entry.sans.length > 0
    && !hasReview(entry));
}

/**
 * 整批大约要多少毫秒：每局按手数 × movetime，加一次终局收尾。
 * 只用来跟用户说「大约几分钟」，引擎启动和落盘的那些零头不算。
 */
export function estimateBatchMs(entries, movetime = BATCH_MOVETIME) {
  return (entries ?? []).reduce(
    (sum, entry) => sum + (entry?.sans?.length ?? 0) * movetime + FINAL_SEARCH_MS,
    0,
  );
}

/** 给界面报的分钟数：不足一分钟按一分钟说，别让人以为点了就完。 */
export function estimateBatchMinutes(entries, movetime = BATCH_MOVETIME) {
  return Math.max(1, Math.ceil(estimateBatchMs(entries, movetime) / 60000));
}

/**
 * 把存档的 SAN 主线从它自己的开局位置重放一遍，凑出引擎要的 FEN 序列和 UCI 走法。
 * 走不通就停 —— 错误的局面喂给引擎只会得出看起来很专业的错误结论。
 *
 * @returns {{ fens?: string[], moves?: string[], error?: string }}
 */
export function replayEntry(entry) {
  let replay;
  try {
    replay = new Chess(entry.startFen || START_FEN);
  } catch {
    return { error: '记录的开局位置不是合法 FEN' };
  }
  const fens = [replay.fen()];
  const moves = [];
  for (const san of entry.sans) {
    const move = replay.move(san);
    if (!move) return { error: `第 ${moves.length + 1} 手「${san}」在这盘棋里走不通` };
    moves.push(move.from + move.to + (move.promotion || ''));
    fens.push(replay.fen());
  }
  return { fens, moves };
}

/**
 * 一局棋的复盘结果，形状与单局复盘的 reviewData 相同（library.js 的 parseReview 认它）。
 * 重放不了或引擎中途出错都直接抛，由 runBatch 记成这一局失败、接着算下一局。
 */
export async function buildReview(entry, controller, { movetime = BATCH_MOVETIME, onProgress } = {}) {
  const { fens, moves, error } = replayEntry(entry);
  if (error) throw new Error(error);
  const results = await analyzeGame(controller, fens, moves, { movetime, onProgress });
  return { results, sans: [...entry.sans], fens };
}

/**
 * 顺序跑一批：一局算完落盘了才开下一局；某局失败只记账不中断。
 *
 * @param {object[]} options.entries - batchCandidates 的返回值
 * @param {(entry, onPly) => Promise<object>} options.analyzeOne - 返回该局的 review
 * @param {(entry, review) => Promise<void>|void} options.save - 落盘（本地 + 服务端）
 * @param {(event: object) => void} [options.onProgress]
 * @param {() => boolean} [options.shouldStop] - 每局之间查一次；正在算的那局算完为止
 * @returns {Promise<{ total: number, done: number, failed: number, stopped: boolean }>}
 */
export async function runBatch({ entries, analyzeOne, save, onProgress, shouldStop }) {
  const total = entries?.length ?? 0;
  let done = 0;
  let failed = 0;
  let stopped = false;

  for (const entry of entries ?? []) {
    if (shouldStop?.()) {
      stopped = true;
      break;
    }
    onProgress?.({ type: 'start', entry, done, failed, total });
    try {
      const review = await analyzeOne(entry, (ply, plies) => {
        onProgress?.({ type: 'ply', entry, done, failed, total, ply, plies });
      });
      await save(entry, review);
      done += 1;
    } catch (error) {
      failed += 1;
      onProgress?.({ type: 'fail', entry, done, failed, total, message: error?.message ?? '' });
    }
  }

  onProgress?.({ type: 'end', done, failed, total, stopped });
  return { total, done, failed, stopped };
}
