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
$item = chess_tactics_validate($body);
if ($item === null) {
    chess_err('bad_body');
}

$conn = chess_db();
chess_schema($conn);
$conn->begin_transaction();

// 一个人几台设备整理同一份资料：按玩家行串行，条数上限才数得准
$stmt = $conn->prepare('SELECT id FROM chess_players WHERE id = ? FOR UPDATE');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param('i', $playerId);
if (!$stmt->execute()) {
    $stmt->close();
    $conn->rollback();
    chess_err('service');
}
$stmt->close();

$stmt = $conn->prepare('SELECT COUNT(*) AS total FROM chess_tactics WHERE player_id = ?');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param('i', $playerId);
$stmt->execute();
$total = (int) ($stmt->get_result()->fetch_assoc()['total'] ?? 0);
$stmt->close();

$stmt = $conn->prepare('SELECT 1 AS found FROM chess_tactics WHERE player_id = ? AND item_id = ? LIMIT 1');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param('is', $playerId, $item['id']);
$stmt->execute();
$existing = $stmt->get_result()->fetch_assoc();
$stmt->close();

if ($existing === null && $total >= CHESS_TACTICS_MAX_ITEMS) {
    $conn->commit();
    chess_err('too_many_tactics');
}

$sansJson = json_encode($item['sans'], JSON_UNESCAPED_UNICODE);
$variationsJson = json_encode($item['variations'], JSON_UNESCAPED_UNICODE);
$openingEco = $item['opening']['eco'] ?? null;
$openingName = $item['opening']['name'] ?? null;
$now = (int) round(microtime(true) * 1000);
$stmt = $conn->prepare('INSERT INTO chess_tactics (player_id, item_id, title, note, kind, start_fen, sans, variations, opening_eco, opening_name, ply_count, branch_count, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE title=VALUES(title), note=VALUES(note), kind=VALUES(kind), start_fen=VALUES(start_fen), sans=VALUES(sans), variations=VALUES(variations), opening_eco=VALUES(opening_eco), opening_name=VALUES(opening_name), ply_count=VALUES(ply_count), branch_count=VALUES(branch_count), added_at=VALUES(added_at), updated_at=VALUES(updated_at)');
if (!$stmt) {
    $conn->rollback();
    chess_err('service');
}
$stmt->bind_param(
    'isssssssssiiii',
    $playerId,
    $item['id'],
    $item['title'],
    $item['note'],
    $item['kind'],
    $item['startFen'],
    $sansJson,
    $variationsJson,
    $openingEco,
    $openingName,
    $item['plyCount'],
    $item['branchCount'],
    $item['addedAt'],
    $now
);
if (!$stmt->execute()) {
    $stmt->close();
    $conn->rollback();
    chess_err('server');
}
$stmt->close();
$conn->commit();
chess_json(['ok' => true, 'item' => $item]);
