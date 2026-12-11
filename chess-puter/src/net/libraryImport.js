import { call } from './auth.js';

/**
 * 上传棋谱入库的三个动作（见 v1/chess_library_import.php）：
 *
 *   plan   —— 全批验收 + 算额度账，不写库；这一步就要重放几十局
 *   commit —— 再验收一遍并写库（事务里）
 *   undo   —— 按批次号整批撤销，纯按批次删，很快
 *
 * 三处都要登录且邮箱已验证 —— 门禁在服务端，客户端拦一次只是少跑一趟。
 */
const PLAN_TIMEOUT_MS = 45000;
const COMMIT_TIMEOUT_MS = 60000;
const UNDO_TIMEOUT_MS = 20000;

export function planImport(games, options = {}) {
  return call('chess_library_import.php', {
    body: { action: 'plan', games },
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs ?? PLAN_TIMEOUT_MS,
  });
}

/**
 * @param {{ games: object[], batch: string, evict?: string[], dropOld?: boolean, recordRatings?: boolean }} request
 *   evict 是用户确认过的挤掉名单（服务端要求一字不差）；dropOld=true 表示
 *   用户明知道且同意"放不下的那几局"这次不传。recordRatings=true 才是用户
 *   勾了"把等级分记进曲线" —— 不勾就一个点都不写，平台那条曲线不受影响。
 */
export function commitImport({ games, batch, evict = [], dropOld = false, recordRatings = false }, options = {}) {
  return call('chess_library_import.php', {
    body: {
      action: 'commit',
      batch,
      games,
      evict,
      dropOld,
      recordRatings: recordRatings === true,
    },
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs ?? COMMIT_TIMEOUT_MS,
  });
}

export function undoImport(batch, options = {}) {
  return call('chess_library_import.php', {
    body: { action: 'undo', batch },
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs ?? UNDO_TIMEOUT_MS,
  });
}
