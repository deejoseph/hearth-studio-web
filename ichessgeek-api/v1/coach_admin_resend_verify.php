<?php
header('Content-Type: application/json; charset=utf-8');

require_once __DIR__ . '/admin_guard.php';
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_mail.php';

const ADMIN_VERIFY_WINDOW = 3600;
const ADMIN_VERIFY_LIMIT = 20;
const ADMIN_VERIFY_PLAYER_WINDOW = 60;
const ADMIN_VERIFY_PLAYER_LIMIT = 1;

gb_require_post();
$type = $_SERVER['CONTENT_TYPE'] ?? '';
if (stripos($type, 'application/json') === false) {
    gb_json(['error' => '请提交 JSON', 'message' => '请提交 JSON'], 415);
}
$body = gb_read_json_body();
$playerId = (int) ($body['player_id'] ?? 0);
if ($playerId <= 0) {
    gb_json(['error' => '请选择一位待验证用户', 'message' => '请选择一位待验证用户'], 400);
}

$conn = chess_db();
if (!gb_start_admin_session($conn)) {
    gb_json(['error' => '请先登录管理员账号', 'message' => '请先登录管理员账号'], 401);
}

try {
    chess_schema($conn);
    $ip = chess_client_ip();
    if (chess_attempt_count($conn, 'admin_verify', $ip, ADMIN_VERIFY_WINDOW) >= ADMIN_VERIFY_LIMIT
        || chess_attempt_count($conn, 'verify_one:' . $playerId, $ip, ADMIN_VERIFY_PLAYER_WINDOW) >= ADMIN_VERIFY_PLAYER_LIMIT) {
        gb_json(['error' => '代发次数太多，请稍后再试', 'message' => '代发次数太多，请稍后再试'], 429);
    }

    $stmt = $conn->prepare("SELECT id, email, nickname, verified_at FROM chess_players WHERE id = ? LIMIT 1");
    $stmt->bind_param('i', $playerId);
    $stmt->execute();
    $player = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$player) {
        gb_json(['error' => '没找到这个账号，请刷新列表', 'message' => '没找到这个账号，请刷新列表'], 404);
    }
    if ($player['verified_at'] !== null) {
        gb_json(['error' => '这个邮箱已经验证过了', 'message' => '这个邮箱已经验证过了'], 409);
    }

    [$token, $tokenHash] = chess_new_token();
    $expires = date('Y-m-d H:i:s', time() + CHESS_VERIFY_TTL);
    $up = $conn->prepare("UPDATE chess_players SET verify_token_hash = ?, verify_expires = ? WHERE id = ?");
    $up->bind_param('ssi', $tokenHash, $expires, $playerId);
    $up->execute();
    $up->close();
    chess_record_attempt($conn, 'admin_verify', $ip);
    chess_record_attempt($conn, 'verify_one:' . $playerId, $ip);

    if (!chess_send_verification($player['email'], $player['nickname'], $token)) {
        gb_json(['error' => '邮件发送失败，请稍后重试或检查服务器邮件配置', 'message' => '邮件发送失败，请稍后重试或检查服务器邮件配置'], 502);
    }
    gb_json([
        'success' => true,
        'player_id' => $playerId,
        'verify_expires' => $expires,
        'message' => '验证邮件已代发，请提醒对方查收（含垃圾箱）',
    ]);
} catch (Throwable $e) {
    error_log('coach admin resend verify: ' . $e->getMessage());
    gb_json(['error' => '代发失败，请稍后再试', 'message' => '代发失败，请稍后再试'], 500);
}
