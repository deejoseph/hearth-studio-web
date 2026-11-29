<?php
require_once __DIR__ . '/chess_guard.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    chess_err('method');
}

$playerId = chess_player_id();
if ($playerId === 0) {
    chess_err('sign_in_required');
}

$body = chess_read_body();
$all = ($body['all'] ?? false) === true;
$gameId = $body['id'] ?? null;
if (!$all && (!is_string($gameId) || $gameId === '' || strlen($gameId) > 40)) {
    chess_err('bad_body');
}
$revision = $body['revision'] ?? (int) round(microtime(true) * 1000);
if (!is_int($revision) || $revision <= 0) {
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

if ($all) {
    $revision = max($revision, $clearRevision + 1, (int) round(microtime(true) * 1000));
    $stmt = $conn->prepare('INSERT INTO chess_library_state (player_id, clear_revision) VALUES (?, ?) ON DUPLICATE KEY UPDATE clear_revision=VALUES(clear_revision)');
    if (!$stmt) {
        $conn->rollback();
        chess_err('service');
    }
    $stmt->bind_param('ii', $playerId, $revision);
    if (!$stmt->execute()) {
        $stmt->close();
        $conn->rollback();
        chess_err('server');
    }
    $stmt->close();
    $stmt = $conn->prepare('DELETE FROM chess_library WHERE player_id = ?');
    if (!$stmt) {
        $conn->rollback();
        chess_err('service');
    }
    $stmt->bind_param('i', $playerId);
    if (!$stmt->execute()) {
        $stmt->close();
        $conn->rollback();
        chess_err('server');
    }
    $stmt->close();
    $conn->commit();
    chess_json(['ok' => true, 'revision' => $revision, 'clearRevision' => $revision]);
}

$stmt = $conn->prepare('SELECT COALESCE((SELECT revision FROM chess_library WHERE player_id = ? AND game_id = ?), 0) AS game_revision, COALESCE((SELECT revision FROM chess_library_tombstones WHERE player_id = ? AND game_id = ?), 0) AS deleted_revision');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param('isis', $playerId, $gameId, $playerId, $gameId);
$stmt->execute();
$current = $stmt->get_result()->fetch_assoc();
$stmt->close();
$revision = max(
    $revision,
    $clearRevision + 1,
    (int) $current['game_revision'] + 1,
    (int) $current['deleted_revision'] + 1,
    (int) round(microtime(true) * 1000)
);

$stmt = $conn->prepare('INSERT INTO chess_library_tombstones (player_id, game_id, revision) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE revision=VALUES(revision)');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param('isi', $playerId, $gameId, $revision);
if (!$stmt->execute()) {
    $stmt->close();
    $conn->rollback();
    chess_err('server');
}
$stmt->close();

$stmt = $conn->prepare('DELETE FROM chess_library WHERE player_id = ? AND game_id = ?');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param('is', $playerId, $gameId);
if (!$stmt->execute()) {
    $stmt->close();
    $conn->rollback();
    chess_err('server');
}
$stmt->close();
$conn->commit();
chess_json(['ok' => true, 'revision' => $revision]);
