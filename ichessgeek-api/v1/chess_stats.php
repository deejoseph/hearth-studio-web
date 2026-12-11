<?php
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_stats_core.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    chess_err('method');
}

// 只要求登录，不要求邮箱已验证：这里读的是自己的对局，没有新增数据面。
$playerId = chess_player_id();
$now = chess_now_ms();
// range= 空值会被 (int) 变成 0，那就是「全部时间」——不像数的参数一律按默认范围。
$range = isset($_GET['range']) && is_numeric($_GET['range']) ? (int) $_GET['range'] : CHESS_STATS_DEFAULT_RANGE;
$window = chess_stats_window_for($range, $now);
$tz = chess_stats_tz(isset($_GET['tz']) && is_numeric($_GET['tz']) ? (int) $_GET['tz'] : 0);

if ($playerId === 0) {
    // 未登录回同一副形状：界面照样能渲染，只是每块都是空态。
    chess_json(chess_stats_payload([], [], $window, $tz, false));
}

$conn = chess_db();
chess_schema($conn);

// 只取分析列，不取 payload：一盘存档的 JSON 能有几十 KB，而统计只要这几个数。
// origin 一定要带上：平台上下的棋和上传的棋谱是分开算的两本账。
$stmt = $conn->prepare('SELECT finished_at, mode, result, player_color, ply_count, opening_eco, opening_name,'
    . ' accuracy, blunders, mistakes, inaccuracies, control_initial, control_increment, origin, opponent_rating'
    . ' FROM chess_library WHERE player_id = ? AND finished_at > ?'
    . ' ORDER BY finished_at DESC LIMIT ' . (CHESS_STATS_GAME_LIMIT + 1));
if (!$stmt) {
    chess_err('service');
}
$from = $window['from'];
$stmt->bind_param('ii', $playerId, $from);
if (!$stmt->execute()) {
    $stmt->close();
    chess_err('service');
}
$games = [];
$result = $stmt->get_result();
while ($row = $result->fetch_assoc()) {
    $games[] = $row;
}
$stmt->close();

// 等级分曲线不受时间范围影响：范围只切对局类版块，曲线要连着看。
// origin 同理：上传带来的点只在「上传」那一栏出现，不混进平台那条线。
$stmt = $conn->prepare('SELECT recorded_at, rating, source, origin FROM chess_rating_history WHERE player_id = ? ORDER BY recorded_at ASC LIMIT 500');
if (!$stmt) {
    chess_err('service');
}
$stmt->bind_param('i', $playerId);
if (!$stmt->execute()) {
    $stmt->close();
    chess_err('service');
}
$points = [];
$result = $stmt->get_result();
while ($row = $result->fetch_assoc()) {
    $points[] = $row;
}
$stmt->close();

chess_json(chess_stats_payload($games, $points, $window, $tz, true));
