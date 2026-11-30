<?php
/**
 * 布置课堂课后作业。POST JSON: {code,title,problems}
 * 只有课堂教师且当前仍具备授课资格才能新增一次布置；旧记录保留最近二十次。
 */
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_class_core.php';
require_once __DIR__ . '/chess_class_homework_core.php';

header('Cache-Control: no-store, max-age=0');
$body = chess_read_body();
$playerId = chess_require_verified();
$code = chess_class_norm_code($body['code'] ?? '');
if ($code === '') {
    chess_err('bad_class_code');
}
$title = chess_class_homework_title($body['title'] ?? null);
if ($title['err'] !== null) {
    chess_err('bad_homework');
}
$checked = chess_class_homework_problems($body['problems'] ?? null);
if ($checked['err'] !== null) {
    chess_err('bad_homework');
}
$problemsJson = json_encode($checked['problems'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
if ($problemsJson === false) {
    chess_err('bad_homework');
}

$conn = chess_db();
try {
    $class = chess_find_class($conn, $code);
    if (!$class) {
        chess_err('no_such_class');
    }
    chess_coach_standing_schema($conn);
    $result = chess_transaction_retry($conn, static function () use ($conn, $class, $playerId, $title, $problemsJson) {
        $locked = chess_class_for_update($conn, (int) $class['id']);
        if (!$locked) {
            return ['ok' => false, 'code' => 'no_such_class'];
        }
        $class = chess_class_from_row($locked);
        $member = chess_class_member_for_update($conn, $class['id'], $playerId);
        if (!$member) {
            return ['ok' => false, 'code' => 'not_class_member'];
        }
        if ($member['role'] !== CHESS_CLASS_TEACHER || (int) $class['teacher_id'] !== $playerId) {
            return ['ok' => false, 'code' => 'not_teacher'];
        }
        $problem = chess_class_teacher_problem($conn, $class, $playerId);
        if ($problem !== null) {
            return ['ok' => false, 'code' => $problem];
        }

        chess_class_homework_insert($conn, $class['id'], $title['title'], $problemsJson, $playerId);
        $homework = chess_class_homework_latest($conn, $class['id'], true);
        if ($homework === null) {
            throw new RuntimeException('class homework insert read failed');
        }
        return ['ok' => true, 'homework' => chess_class_homework_view($conn, $homework, $playerId, true)];
    });
    if (!$result['ok']) {
        chess_err($result['code']);
    }
    chess_json(['ok' => true, 'homework' => $result['homework']]);
} catch (Throwable $e) {
    chess_fail($e, 'class_homework_assign');
}
