/**
 * 上传棋谱的第二半：#491 把文件切成逐局记录，这里把记录拼成
 * chess_library_import.php 认的请求（见 v1/chess_library_import_core.php）。
 *
 * 这里只管形状和登记信息，走法是否真合法由服务端重放判定 —— 客户端
 * 不替服务端下"这盘棋能收"的结论。批次号把一批棋绑在一起，传错了
 * 能整批撤回；游戏 id 由批次号 + 文件内序号拼成，重试同一批时 id 不变，
 * 服务端认得出"这几局已经在了"，不会存成两份。
 */
import { RESULTS } from './pgnParser.js';

/** 服务端 CHESS_LIBRARY_BATCH_PATTERN 的同一张表：小写字母数字，8–24 位。 */
export const BATCH_PATTERN = /^[a-z0-9]{8,24}$/;

const ID_LIMIT = 40; // 服务端 game_id 上限
const NAME_LIMIT = 120;

/** 这个批次号：时间戳 base36（8 位上下）+ 4 位随机后缀。 */
export function newImportBatch(now = Date.now(), random = Math.random) {
  const salt = Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0');
  const batch = `${now.toString(36)}${salt}`;
  return BATCH_PATTERN.test(batch) ? batch : null;
}

/**
 * 上传前把关：一局都不能缺。
 *   - rejected 非空：有读不懂的 token，这局会缺走法；
 *   - moves 为空：一步都没有的"对局"没有可存的东西。
 * 只要有一条就整份文件都不传，由界面把哪一局、哪个 token 说清楚。
 */
export function importBlockers(games) {
  const blockers = [];
  for (const game of games) {
    if (Array.isArray(game.rejected) && game.rejected.length > 0) {
      const first = game.rejected[0];
      blockers.push({ index: game.index, kind: 'rejected', token: first.token, ply: first.ply, count: game.rejected.length });
    }
    if (!Array.isArray(game.moves) || game.moves.length === 0) {
      blockers.push({ index: game.index, kind: 'empty' });
    }
  }
  return blockers;
}

/** PGN 日期/时间 → 毫秒时间戳；没有可读日期返回 null。 */
function playedAt(game) {
  if (!game.date) return null;
  const stamp = Date.parse(`${game.date}T${game.time ?? '00:00:00'}Z`);
  return Number.isFinite(stamp) && stamp > 0 ? stamp : null;
}

/**
 * 逐局记录（parseUploadGames 的输出）→ 端点请求里的 games 数组。
 *
 * @param {object[]} games
 * @param {{ batch?: string, now?: number }} [options]
 * @returns {{ batch: string, games: object[] } | null} 拼不出来给 null
 */
export function buildImportGames(games, options = {}) {
  const now = options.now ?? Date.now();
  const batch = options.batch ?? newImportBatch(now);
  if (!batch || !BATCH_PATTERN.test(batch)) return null;
  if (!Array.isArray(games) || games.length === 0) return null;

  const out = [];
  const total = games.length;
  for (let i = 0; i < total; i++) {
    const game = games[i];
    const index = Number.isInteger(game.index) && game.index > 0 ? game.index : i + 1;
    const id = `imp-${batch}-${index}`;
    if (id.length > ID_LIMIT) return null;

    // 走法文本末尾的标记是棋谱自己的结果；文本没写才退回 Result 标签。
    // headerResult 只交"读得懂的"标签值，服务端拿它和 result 对账。
    const movesResult = RESULTS.includes(game.movesResult) ? game.movesResult : '*';
    const headerResult = RESULTS.includes(game.tags?.Result) ? game.tags.Result : null;
    const result = movesResult !== '*' ? movesResult : (headerResult ?? '*');

    const baseSeconds = game.timeControl?.baseSeconds;
    const incrementSeconds = game.timeControl?.incrementSeconds;
    const control = Number.isFinite(baseSeconds) && Number.isFinite(incrementSeconds)
      ? [Math.round(baseSeconds * 1000), Math.round(incrementSeconds * 1000)]
      : null;

    const white = typeof game.white === 'string' && game.white ? game.white : '?';
    const black = typeof game.black === 'string' && game.black ? game.black : '?';
    if (white.length > NAME_LIMIT || black.length > NAME_LIMIT) return null;

    // 表头里的等级分只原样带过去：服务端按它推断出的我方颜色再决定哪个是我的、
    // 哪个是对手的，客户端不替它分边。认不出的值一律给 null，不补 0。
    const whiteElo = Number.isInteger(game.whiteElo) && game.whiteElo > 0 ? game.whiteElo : null;
    const blackElo = Number.isInteger(game.blackElo) && game.blackElo > 0 ? game.blackElo : null;

    out.push({
      v: 2,
      origin: 'imported',
      mode: null,
      level: null,
      importBatch: batch,
      id,
      at: Math.round(playedAt(game) ?? now - (total - 1 - i) * 1000),
      sans: game.moves,
      result,
      headerResult,
      white,
      black,
      whiteElo,
      blackElo,
      control,
      termination: result === '*' ? 'unterminated' : 'normal',
      startFen: game.startFen ?? null,
      opening: game.eco && game.opening ? { eco: game.eco, name: game.opening } : null,
    });
  }
  return { batch, games: out };
}
