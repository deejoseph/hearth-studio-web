<?php
require_once __DIR__ . '/chess_guard.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    chess_err('method');
}

$playerId = chess_player_id();
if ($playerId === 0) {
    // signedIn 让 AI军师那一块自己收起来，交给上面那行「先登录」——
    // 空列表不能被当成「这个人还没存过东西」。
    chess_json(['ok' => true, 'signedIn' => false, 'items' => []]);
}

$conn = chess_db();
chess_schema($conn);

$stmt = $conn->prepare('SELECT item_id, title, note, kind, opening_eco, opening_name, ply_count, branch_count, added_at FROM chess_tactics WHERE player_id = ? ORDER BY added_at DESC, id DESC LIMIT ' . CHESS_TACTICS_MAX_ITEMS);
if (!$stmt) {
    chess_err('service');
}
$stmt->bind_param('i', $playerId);
if (!$stmt->execute()) {
    $stmt->close();
    chess_err('service');
}
$result = $stmt->get_result();
$items = [];
while ($row = $result->fetch_assoc()) {
    $items[] = chess_tactics_summary($row);
}
$stmt->close();

chess_json(['ok' => true, 'signedIn' => true, 'items' => $items]);
