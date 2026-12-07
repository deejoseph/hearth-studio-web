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
$itemId = $body['id'] ?? null;
if (!is_string($itemId) || $itemId === '' || strlen($itemId) > 40) {
    chess_err('bad_body');
}

$conn = chess_db();
chess_schema($conn);

$stmt = $conn->prepare('DELETE FROM chess_tactics WHERE player_id = ? AND item_id = ?');
if (!$stmt) {
    chess_err('service');
}
$stmt->bind_param('is', $playerId, $itemId);
if (!$stmt->execute()) {
    $stmt->close();
    chess_err('server');
}
$stmt->close();

// 删两次也是成功：另一台设备先删掉时，这边不该看到红字
chess_json(['ok' => true, 'id' => $itemId]);
