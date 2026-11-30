<?php
/**
 * 读取课堂最新一次课后作业。GET ?code=1234
 * 学生只读自己的逐题进度；教师额外看到每名学生的完成题数。
 */
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_class_core.php';
require_once __DIR__ . '/chess_class_homework_core.php';

header('Cache-Control: no-store, max-age=0');
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    chess_err('method');
}
$playerId = chess_require_verified();
$conn = chess_db();

try {
    $code = chess_class_norm_code($_GET['code'] ?? '');
    if ($code === '') {
        chess_err('bad_class_code');
    }
    $class = chess_find_class($conn, $code);
    if (!$class) {
        chess_err('no_such_class');
    }
    $member = chess_class_member($conn, (int) $class['id'], $playerId);
    if (!$member) {
        chess_err('not_class_member');
    }
    $isTeacher = $member['role'] === CHESS_CLASS_TEACHER
        && (int) $class['teacher_id'] === $playerId;
    $homework = chess_class_homework_latest($conn, (int) $class['id']);
    chess_json([
        'ok' => true,
        'homework' => $homework === null
            ? null
            : chess_class_homework_view($conn, $homework, $playerId, $isTeacher),
    ]);
} catch (Throwable $e) {
    chess_fail($e, 'class_homework_get');
}
