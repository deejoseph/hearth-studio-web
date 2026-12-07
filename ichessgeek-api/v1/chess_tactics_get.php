<?php
require_once __DIR__ . '/chess_guard.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    chess_err('method');
}

$playerId = chess_player_id();
if ($playerId === 0) {
    chess_err('sign_in_required');
}

$itemId = $_GET['id'] ?? null;
if (!is_string($itemId) || $itemId === '' || strlen($itemId) > 40) {
    chess_err('bad_body');
}

$conn = chess_db();
chess_schema($conn);

$stmt = $conn->prepare('SELECT item_id, title, note, kind, start_fen, sans, variations, opening_eco, opening_name, ply_count, branch_count, added_at FROM chess_tactics WHERE player_id = ? AND item_id = ?');
if (!$stmt) {
    chess_err('service');
}
$stmt->bind_param('is', $playerId, $itemId);
if (!$stmt->execute()) {
    $stmt->close();
    chess_err('service');
}
$row = $stmt->get_result()->fetch_assoc();
$stmt->close();
if ($row === null) {
    chess_err('no_such_tactic');
}
$item = chess_tactics_item($row);
if ($item === null) {
    chess_err('server');
}
chess_json(['ok' => true, 'item' => $item]);
