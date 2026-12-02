import { call } from './auth.js';

/**
 * 数据分析面板的只读接口（见 v1/chess_stats.php）。
 *
 * `tz` 由浏览器自己报：统计按「本地哪一天」分桶，服务器猜不出人在哪个时区。
 * `new Date().getTimezoneOffset()` 是 UTC 减本地的分钟数（东八区给 -480），
 * 后端要的是加回去的那个值。
 */
export function getStats(range, options = {}) {
  const query = new URLSearchParams({
    range: String(range),
    tz: String(-new Date().getTimezoneOffset()),
  });
  return call(`chess_stats.php?${query}`, {
    method: 'GET',
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs ?? 15000,
  });
}
