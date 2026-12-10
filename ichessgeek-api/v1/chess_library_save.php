<?php
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_library_core.php';
require_once __DIR__ . '/chess_library_import_core.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    chess_err('method');
}

$body = chess_read_body();
// 单条上传的棋谱也走这个端点（批量走 chess_library_import.php）。上传是
// 「往自己库里添东西」，跟开房同一条门禁：邮箱验证过才准写。
$imported = ($body['origin'] ?? 'played') === 'imported';
$playerId = $imported ? chess_require_verified() : chess_player_id();
if ($playerId === 0) {
    chess_err('sign_in_required');
}

$conn = chess_db();
chess_schema($conn);

$importBatch = null;
if ($imported) {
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
    $checked = chess_library_import_game($body, (string) ($player['nickname'] ?? ''));
    if ($checked === null) {
        chess_err('bad_body');
    }
    if (isset($checked['error'])) {
        $error = $checked['error'];
        chess_err($error['code'], [
            'ply' => $error['ply'] ?? null,
            'san' => $error['san'] ?? null,
            'detail' => $error['detail'] ?? null,
        ]);
    }
    $game = $checked['game'];
    $importBatch = $checked['batch'];
} else {
    $game = chess_library_validate($body);
    if ($game === null) {
        chess_err('bad_body');
    }
}

$conn->begin_transaction();

$stmt = $conn->prepare('SELECT clear_revision FROM chess_library_state WHERE player_id = ? FOR UPDATE');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param('i', $playerId);
$stmt->execute();
$state = $stmt->get_result()->fetch_assoc();
$stmt->close();
$clearRevision = (int) ($state['clear_revision'] ?? 0);

$stmt = $conn->prepare('SELECT revision FROM chess_library_tombstones WHERE player_id = ? AND game_id = ? FOR UPDATE');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param('is', $playerId, $game['id']);
$stmt->execute();
$deleted = $stmt->get_result()->fetch_assoc();
$stmt->close();
if ($game['revision'] <= $clearRevision || (int) ($deleted['revision'] ?? 0) >= $game['revision']) {
    $conn->commit();
    chess_json(['ok' => false, 'code' => 'conflict', 'revision' => max($clearRevision, (int) ($deleted['revision'] ?? 0))], 409);
}

$stmt = $conn->prepare('SELECT game_id, finished_at, mode, level, sans, result, white_name, black_name, control_initial, control_increment, termination, payload, revision FROM chess_library WHERE player_id = ? AND game_id = ? FOR UPDATE');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param('is', $playerId, $game['id']);
$stmt->execute();
$current = $stmt->get_result()->fetch_assoc();
$stmt->close();
if ($current !== null) {
    $currentGame = chess_library_game($current);
    $currentRevision = (int) $current['revision'];
    if ($currentRevision > $game['revision'] || ($currentRevision === $game['revision'] && $currentGame != $game)) {
        $conn->commit();
        chess_json(['ok' => false, 'code' => 'conflict', 'game' => $currentGame, 'revision' => $currentRevision], 409);
    }
    if ($currentRevision === $game['revision']) {
        $conn->commit();
        chess_json(['ok' => true, 'game' => $currentGame]);
    }
}

if ($deleted !== null) {
    $stmt = $conn->prepare('DELETE FROM chess_library_tombstones WHERE player_id = ? AND game_id = ?');
    if (!$stmt) {
        $conn->rollback();
        chess_err('service');
    }
    $stmt->bind_param('is', $playerId, $game['id']);
    $stmt->execute();
    $stmt->close();
}

$sansJson = json_encode($game['sans'], JSON_UNESCAPED_UNICODE);
$payloadJson = json_encode($game, JSON_UNESCAPED_UNICODE);
$controlInitial = $game['control'][0] ?? null;
$controlIncrement = $game['control'][1] ?? null;
// 分析列是从校验过的存档里算出来的，不接客户端报的数（见 chess_library_stats）
$stats = chess_library_stats($game);
$stmt = $conn->prepare('INSERT INTO chess_library (player_id, game_id, finished_at, mode, level, sans, result, white_name, black_name, control_initial, control_increment, termination, payload, revision, ply_count, opening_eco, opening_name, accuracy, blunders, mistakes, inaccuracies, player_color, origin, import_batch) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE finished_at=VALUES(finished_at), mode=VALUES(mode), level=VALUES(level), sans=VALUES(sans), result=VALUES(result), white_name=VALUES(white_name), black_name=VALUES(black_name), control_initial=VALUES(control_initial), control_increment=VALUES(control_increment), termination=VALUES(termination), payload=VALUES(payload), revision=VALUES(revision), ply_count=VALUES(ply_count), opening_eco=VALUES(opening_eco), opening_name=VALUES(opening_name), accuracy=VALUES(accuracy), blunders=VALUES(blunders), mistakes=VALUES(mistakes), inaccuracies=VALUES(inaccuracies), player_color=VALUES(player_color), origin=VALUES(origin), import_batch=VALUES(import_batch)');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param(
    // 第 5 位原本是 i：level 是难度名（'medium'），按整型绑会被压成 0
    'isissssssiissiissiiiisss',
    $playerId,
    $game['id'],
    $game['at'],
    $game['mode'],
    $game['level'],
    $sansJson,
    $game['result'],
    $game['white'],
    $game['black'],
    $controlInitial,
    $controlIncrement,
    $game['termination'],
    $payloadJson,
    $game['revision'],
    $stats['plyCount'],
    $stats['openingEco'],
    $stats['openingName'],
    $stats['accuracy'],
    $stats['blunders'],
    $stats['mistakes'],
    $stats['inaccuracies'],
    $game['color'],
    $game['origin'],
    $importBatch
);
if (!$stmt->execute()) {
    $stmt->close();
    $conn->rollback();
    chess_err('server');
}
$stmt->close();
$conn->commit();
chess_json(['ok' => true, 'game' => $game]);
