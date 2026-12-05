<?php
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_library_core.php';
require_once __DIR__ . '/chess_library_backfill_core.php';

// 只补自己账号下的行，且要登录才动得着；跟 chess_stats.php 一样不额外要求邮箱已验证 ——
// 这里没有新的数据面，改的是这个账号自己的派生列。
$playerId = chess_require_player();
$body = chess_read_body();

$cursor = $body['cursor'] ?? 0;
if (!is_int($cursor) || $cursor < 0) {
    $cursor = 0;
}
$batch = $body['batch'] ?? 50;
$batch = is_int($batch) && $batch > 0 ? min($batch, 200) : 50;

$conn = chess_db();
// 建表那段里的 ALTER 循环负责把分析列补上，回填必须跑在它之后
chess_schema($conn);

$stmt = $conn->prepare('SELECT nickname FROM chess_players WHERE id = ?');
if (!$stmt) {
    chess_err('service');
}
$stmt->bind_param('i', $playerId);
if (!$stmt->execute()) {
    $stmt->close();
    chess_err('service');
}
$player = $stmt->get_result()->fetch_assoc();
$stmt->close();
// 昵称只用来认在线对局里「我」那一方，认不出来就留 null，不影响别的列
$nickname = (string) ($player['nickname'] ?? '');

$stmt = $conn->prepare('SELECT id, game_id, finished_at, mode, level, sans, result, white_name, black_name,'
    . ' control_initial, control_increment, termination, payload, revision,'
    . ' ply_count, opening_eco, opening_name, accuracy, blunders, mistakes, inaccuracies, player_color'
    . ' FROM chess_library WHERE player_id = ? AND id > ? ORDER BY id ASC LIMIT ' . $batch);
if (!$stmt) {
    chess_err('service');
}
$stmt->bind_param('ii', $playerId, $cursor);
if (!$stmt->execute()) {
    $stmt->close();
    chess_err('service');
}
$result = $stmt->get_result();

$conn->begin_transaction();
$scanned = 0;
$updated = 0;
$unreadable = 0;
$columns = [];
$lastId = $cursor;
while ($row = $result->fetch_assoc()) {
    $scanned++;
    $lastId = (int) $row['id'];
    $patch = chess_backfill_patch($row, $nickname);
    if ($patch === null) {
        $unreadable++;
        continue;
    }
    if (!$patch) {
        continue;
    }
    $set = [];
    $types = 'i';
    foreach ($patch as $column => $value) {
        $set[] = $column . ' = ?';
        $types .= CHESS_BACKFILL_COLUMNS[$column];
    }
    // 开头的 i 是 player_id，结尾这个 i 是 WHERE 里的 id
    $types .= 'i';
    $update = $conn->prepare('UPDATE chess_library SET ' . implode(', ', $set) . ' WHERE player_id = ? AND id = ?');
    if (!$update) {
        $conn->rollback();
        chess_err('service');
    }
    $params = [$playerId];
    foreach ($patch as $value) {
        $params[] = $value;
    }
    $params[] = $lastId;
    $update->bind_param($types, ...$params);
    if (!$update->execute()) {
        $update->close();
        $conn->rollback();
        chess_err('server');
    }
    $update->close();
    $updated++;
    foreach ($patch as $column => $value) {
        $columns[$column] = ($columns[$column] ?? 0) + 1;
    }
}
$stmt->close();
$conn->commit();

chess_json([
    'ok' => true,
    'scanned' => $scanned,
    'updated' => $updated,
    'unreadable' => $unreadable,
    'columns' => $columns,
    'nextCursor' => $lastId,
    'done' => $scanned < $batch,
]);
