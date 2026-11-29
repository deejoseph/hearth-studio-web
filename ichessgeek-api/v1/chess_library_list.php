<?php
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_library_core.php';

$playerId = chess_player_id();
if ($playerId === 0) {
    chess_json(['ok' => true, 'games' => [], 'clearRevision' => 0]);
}

$conn = chess_db();
chess_schema($conn);

$stmt = $conn->prepare('SELECT game_id, finished_at, mode, level, sans, result, white_name, black_name, control_initial, control_increment, termination, payload, revision FROM chess_library WHERE player_id = ? ORDER BY finished_at DESC, revision DESC');
if (!$stmt) {
    chess_err('service');
}
$stmt->bind_param('i', $playerId);
if (!$stmt->execute()) {
    $stmt->close();
    chess_err('service');
}
$result = $stmt->get_result();
$games = [];
while ($row = $result->fetch_assoc()) {
    $game = chess_library_game($row);
    if ($game !== null) {
        $games[] = $game;
    }
}
$stmt->close();

$stmt = $conn->prepare('SELECT game_id, revision FROM chess_library_tombstones WHERE player_id = ?');
if (!$stmt) {
    chess_err('service');
}
$stmt->bind_param('i', $playerId);
$stmt->execute();
$result = $stmt->get_result();
while ($row = $result->fetch_assoc()) {
    $games[] = ['v' => 2, 'id' => $row['game_id'], 'deleted' => true, 'revision' => (int) $row['revision']];
}
$stmt->close();

$stmt = $conn->prepare('SELECT clear_revision FROM chess_library_state WHERE player_id = ?');
if (!$stmt) {
    chess_err('service');
}
$stmt->bind_param('i', $playerId);
$stmt->execute();
$state = $stmt->get_result()->fetch_assoc();
$stmt->close();

chess_json([
    'ok' => true,
    'games' => $games,
    'clearRevision' => (int) ($state['clear_revision'] ?? 0),
]);
