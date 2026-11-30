<?php
/**
 * 课堂出勤。GET ?code=3847
 * 老师看全体学生，学生只能看自己；历史不随棋盘 reset 截断。
 */
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_class_core.php';

header('Cache-Control: no-store, max-age=0');
$id = chess_require_player();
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
    $member = chess_class_member($conn, (int) $class['id'], $id);
    if (!$member) {
        chess_err('not_class_member');
    }
    $isTeacher = $member['role'] === CHESS_CLASS_TEACHER && (int) $class['teacher_id'] === $id;
    if (!$isTeacher && $member['role'] !== CHESS_CLASS_STUDENT) {
        chess_err('no_permission');
    }
    $rows = chess_class_attendance($conn, (int) $class['id'], $isTeacher ? null : $id);
    chess_json([
        'ok' => true,
        'attendance' => chess_class_attendance_summarize($rows, time()),
    ]);
} catch (Throwable $e) {
    chess_fail($e, 'class_attendance');
}
