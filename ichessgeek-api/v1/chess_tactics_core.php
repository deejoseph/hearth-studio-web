<?php
/**
 * 战术资料库的规则层。
 *
 * 和棋谱库（chess_library_core.php）是两回事：棋谱库存的是真打过的对局，
 * 会被统计端点拿去算战绩；这里存的是「想在棋盘上练成什么样」——从任意局面
 * 摆出来的主线加分析支线，是目标，不是成绩。所以这张表没有任何统计列，
 * 也不进 chess_stats.php。
 */

require_once __DIR__ . '/chess_library_core.php';

const CHESS_TACTICS_TITLE_MAX = 80;
const CHESS_TACTICS_NOTE_MAX = 1000;
const CHESS_TACTICS_MAX_ITEMS = 200;

/** 标题和说明按「字」量：VARCHAR 列按字符算，接口和数据库要同一把尺子。 */
function chess_tactics_len($s) {
    return count(preg_split('//u', $s, -1, PREG_SPLIT_NO_EMPTY) ?: []);
}

function chess_tactics_branch_count($branches) {
    $count = 0;
    foreach ($branches as $branch) {
        $count += 1 + chess_tactics_branch_count($branch['children']);
    }
    return $count;
}

/**
 * 一条战术资料。两种：
 * - game：有主线（可以带起始 FEN、支线），就是「整局 + 分析支线」；
 * - position：只存一个局面，还没来得及走出主线。
 *
 * 手数和支线条数从走法里自己数，不接客户端报的数 —— 和棋谱库的统计一个规矩。
 */
function chess_tactics_validate($body) {
    if (!is_array($body)) {
        return null;
    }
    $itemId = $body['id'] ?? null;
    if (!is_string($itemId) || $itemId === '' || strlen($itemId) > 40) {
        return null;
    }
    $title = $body['title'] ?? null;
    if (!is_string($title)) {
        return null;
    }
    $title = trim($title);
    if ($title === '' || chess_tactics_len($title) > CHESS_TACTICS_TITLE_MAX) {
        return null;
    }
    $note = $body['note'] ?? null;
    if ($note !== null) {
        if (!is_string($note)) {
            return null;
        }
        $note = trim($note);
        if (chess_tactics_len($note) > CHESS_TACTICS_NOTE_MAX) {
            return null;
        }
        if ($note === '') {
            $note = null;
        }
    }
    $kind = $body['kind'] ?? null;
    if (!in_array($kind, ['game', 'position'], true)) {
        return null;
    }
    $addedAt = $body['addedAt'] ?? null;
    if (!is_int($addedAt) || $addedAt <= 0) {
        return null;
    }
    $startFen = $body['startFen'] ?? null;
    if ($startFen !== null && (!is_string($startFen) || $startFen === '' || strlen($startFen) > 100)) {
        return null;
    }
    if ($kind === 'position' && $startFen === null) {
        return null;
    }
    $sans = chess_library_sans($body['sans'] ?? [], true);
    if ($sans === null) {
        return null;
    }
    if ($kind === 'game' && count($sans) === 0) {
        return null;
    }
    if ($kind === 'position' && count($sans) > 0) {
        return null;
    }
    $budget = ['nodes' => 0, 'moves' => 0];
    $variations = chess_library_branches($body['variations'] ?? [], $budget);
    if ($variations === null) {
        return null;
    }
    if ($kind === 'position' && count($variations) > 0) {
        return null;
    }
    $item = [
        'id' => $itemId,
        'title' => $title,
        'note' => $note,
        'kind' => $kind,
        'startFen' => $startFen,
        'sans' => $sans,
        'variations' => $variations,
        'opening' => chess_library_opening($body['opening'] ?? null),
        'plyCount' => count($sans),
        'branchCount' => chess_tactics_branch_count($variations),
        'addedAt' => $addedAt,
    ];
    $json = json_encode($item, JSON_UNESCAPED_UNICODE);
    if ($json === false || strlen($json) > 1048576) {
        return null;
    }
    return $item;
}

/** 列表行：够画一行，不带走法正文。点「打开」时再走 get 取全文。 */
function chess_tactics_summary($row) {
    return [
        'id' => (string) $row['item_id'],
        'title' => (string) $row['title'],
        'note' => ($row['note'] ?? null) === null ? null : (string) $row['note'],
        'kind' => (string) $row['kind'],
        'opening' => chess_library_opening([
            'eco' => $row['opening_eco'] ?? '',
            'name' => $row['opening_name'] ?? '',
        ]),
        'plyCount' => (int) $row['ply_count'],
        'branchCount' => (int) $row['branch_count'],
        'addedAt' => (int) $row['added_at'],
    ];
}

/** 数据库行还原成一条完整资料；走法坏了就返回 null，端点当服务端错误处理。 */
function chess_tactics_item($row) {
    $opening = null;
    if (($row['opening_eco'] ?? null) !== null && ($row['opening_name'] ?? null) !== null) {
        $opening = ['eco' => $row['opening_eco'], 'name' => $row['opening_name']];
    }
    return chess_tactics_validate([
        'id' => $row['item_id'],
        'title' => $row['title'],
        'note' => $row['note'] ?? null,
        'kind' => $row['kind'],
        'startFen' => $row['start_fen'] ?? null,
        'sans' => json_decode($row['sans'] ?? '[]', true),
        'variations' => json_decode($row['variations'] ?? '[]', true),
        'opening' => $opening,
        'addedAt' => (int) $row['added_at'],
    ]);
}
