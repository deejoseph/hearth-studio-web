<?php
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_library_core.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    chess_err('method');
}

$playerId = chess_player_id();
if ($playerId === 0) {
    chess_err('sign_in_required');
}

$body = chess_read_body();
$game = chess_library_validate($body);
if ($game === null) {
    chess_err('bad_body');
}

$conn = chess_db();
chess_schema($conn);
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
$stmt = $conn->prepare('INSERT INTO chess_library (player_id, game_id, finished_at, mode, level, sans, result, white_name, black_name, control_initial, control_increment, termination, payload, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE finished_at=VALUES(finished_at), mode=VALUES(mode), level=VALUES(level), sans=VALUES(sans), result=VALUES(result), white_name=VALUES(white_name), black_name=VALUES(black_name), control_initial=VALUES(control_initial), control_increment=VALUES(control_increment), termination=VALUES(termination), payload=VALUES(payload), revision=VALUES(revision)');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param(
    'isisissssiissi',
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
    $game['revision']
);
if (!$stmt->execute()) {
    $stmt->close();
    $conn->rollback();
    chess_err('server');
}
$stmt->close();
$conn->commit();
chess_json(['ok' => true, 'game' => $game]);
