<?php
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_progress_core.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    chess_err('method');
}
$playerId = chess_player_id();
if ($playerId === 0) {
    chess_json(['ok' => true, 'progress' => chess_progress_wire(chess_progress_empty())]);
}

$conn = chess_db();
chess_schema($conn);
$stmt = $conn->prepare('SELECT payload, revision FROM chess_progress WHERE player_id = ?');
if (!$stmt) {
    chess_err('service');
}
$stmt->bind_param('i', $playerId);
if (!$stmt->execute()) {
    $stmt->close();
    chess_err('service');
}
$row = $stmt->get_result()->fetch_assoc();
$stmt->close();
$progress = chess_progress_empty();
if ($row !== null) {
    $payload = json_decode($row['payload'] ?? 'null', true);
    $stored = is_array($payload) ? chess_progress_validate($payload) : null;
    if ($stored === null) {
        chess_err('service');
    }
    $stored['sync']['revision'] = max($stored['sync']['revision'], (int) $row['revision']);
    $progress = $stored;
}
chess_json(['ok' => true, 'progress' => chess_progress_wire($progress)]);
