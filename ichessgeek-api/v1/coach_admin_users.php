<?php
/**
 * 管理员-only 的真实用户、教练与课堂学员概览。GET，只认 gbadmin 会话。
 */
header('Content-Type: application/json; charset=utf-8');

require_once __DIR__ . '/db_config.php';
require_once __DIR__ . '/admin_guard.php';
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/coach_admin_users_core.php';

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    gb_json(['error' => '不支持的请求方法', 'message' => '不支持的请求方法'], 405);
}
$conn = chess_db();
if (!gb_start_admin_session($conn)) {
    gb_json(['error' => '请先登录管理员账号', 'message' => '请先登录管理员账号'], 401);
}
try {
    $role = coach_admin_user_role($_GET['role'] ?? 'all');
    $query = coach_admin_user_query($_GET['q'] ?? '');
    [$page, $perPage] = coach_admin_user_paging($_GET['page'] ?? 1, $_GET['per_page'] ?? 20);

    chess_schema($conn);
    chess_class_schema($conn);
    chess_coach_standing_schema($conn);
    chess_profile_schema($conn);

    $total = coach_admin_user_total($conn, $role, $query);
    $users = coach_admin_user_rows($conn, $role, $query, $page, $perPage);
    gb_json([
        'success' => true,
        'counts' => coach_admin_user_stats($conn),
        'role' => $role,
        'users' => $users,
        'pagination' => [
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
            'pages' => $total === 0 ? 0 : (int) ceil($total / $perPage),
        ],
    ]);
} catch (InvalidArgumentException $e) {
    gb_json(['error' => $e->getMessage(), 'message' => $e->getMessage()], 400);
} catch (Throwable $e) {
    error_log('coach admin users: ' . $e->getMessage());
    gb_json(['error' => '读取失败，请稍后再试', 'message' => '读取失败，请稍后再试'], 500);
}
