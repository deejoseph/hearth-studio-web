import { call } from './auth.js';

/**
 * 战术资料库的四个接口（见 v1/chess_tactics_*.php）。
 *
 * 和棋谱库分开：那边存的是真打过的对局，喂给统计；这里收的是「想练成什么样」。
 * 全部要登录，存的条数上限在服务端判。
 */
const TIMEOUT_MS = 15000;

export function saveTactic(item, options = {}) {
  return call('chess_tactics_save.php', {
    body: item,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
  });
}

export function listTactics(options = {}) {
  return call('chess_tactics_list.php', {
    method: 'GET',
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
  });
}

export function getTactic(id, options = {}) {
  const query = new URLSearchParams({ id: String(id) });
  return call(`chess_tactics_get.php?${query}`, {
    method: 'GET',
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
  });
}

export function deleteTactic(id, options = {}) {
  return call('chess_tactics_delete.php', {
    body: { id },
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
  });
}
