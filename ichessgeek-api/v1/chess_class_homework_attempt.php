<?php
/**
 * 提交一步课堂作业。POST JSON:
 * {code,homework_id,problem_index,move_index,uci}
 * 教师只预览判题；学生按服务端进度顺序作答，错误也计一次 attempts。
 */
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_class_core.php';
require_once __DIR__ . '/chess_class_homework_core.php';

header('Cache-Control: no-store, max-age=0');
$body = chess_read_body();
$playerId = chess_require_verified();
$code = chess_class_norm_code($body['code'] ?? '');
$homeworkId = $body['homework_id'] ?? null;
$problemIndex = $body['problem_index'] ?? null;
$moveIndex = $body['move_index'] ?? null;
$uci = $body['uci'] ?? null;
if ($code === '' || !is_int($homeworkId) || $homeworkId < 1
    || !is_int($problemIndex) || $problemIndex < 0
    || !is_int($moveIndex) || $moveIndex < 0
    || !chess_class_homework_uci_ok($uci)) {
    chess_err('bad_homework_attempt');
}

$conn = chess_db();
try {
    $class = chess_find_class($conn, $code);
    if (!$class) {
        chess_err('no_such_class');
    }
    chess_coach_standing_schema($conn);
    $result = chess_transaction_retry($conn, static function () use (
        $conn, $class, $playerId, $homeworkId, $problemIndex, $moveIndex, $uci
    ) {
        $locked = chess_class_for_update($conn, (int) $class['id']);
        if (!$locked) {
            return ['ok' => false, 'code' => 'no_such_class'];
        }
        $class = chess_class_from_row($locked);
        $member = chess_class_member_for_update($conn, $class['id'], $playerId);
        if (!$member) {
            return ['ok' => false, 'code' => 'not_class_member'];
        }
        $isTeacher = $member['role'] === CHESS_CLASS_TEACHER;
        if (!$isTeacher && $member['role'] !== CHESS_CLASS_STUDENT) {
            return ['ok' => false, 'code' => 'no_permission'];
        }
        if ($isTeacher) {
            if ((int) $class['teacher_id'] !== $playerId) {
                return ['ok' => false, 'code' => 'not_teacher'];
            }
            $problem = chess_class_teacher_problem($conn, $class, $playerId);
            if ($problem !== null) {
                return ['ok' => false, 'code' => $problem];
            }
        }

        $latest = chess_class_homework_latest($conn, $class['id'], true);
        if ($latest === null) {
            return ['ok' => false, 'code' => 'no_such_homework'];
        }
        $homework = chess_class_homework_find($conn, $class['id'], $homeworkId, true);
        if ($homework === null) {
            return ['ok' => false, 'code' => 'no_such_homework'];
        }
        if ((int) $homework['id'] !== (int) $latest['id']) {
            return ['ok' => false, 'code' => 'stale_homework_attempt'];
        }

        $problems = chess_class_homework_decode_problems($homework['problems']);
        if ($problemIndex >= count($problems)) {
            return ['ok' => false, 'code' => 'bad_homework_attempt'];
        }
        $problem = $problems[$problemIndex];
        if ($moveIndex >= count($problem['solution'])) {
            return ['ok' => false, 'code' => 'bad_homework_attempt'];
        }
        $correct = chess_class_homework_check($problem, $moveIndex, $uci);

        if ($isTeacher) {
            return ['ok' => true, 'correct' => $correct, 'progress' => [],
                'homework' => chess_class_homework_view($conn, $homework, $playerId, true)];
        }

        $current = chess_class_homework_progress_for_update(
            $conn, (int) $homework['id'], $playerId, $problemIndex
        );
        $state = $current === null ? 0 : $current['solved'];
        $expectedMove = chess_class_homework_state_move($state);
        if ($moveIndex !== $expectedMove) {
            return ['ok' => false, 'code' => 'stale_homework_attempt'];
        }
        $wasSolved = chess_class_homework_state_solved($state);
        if (!$correct) {
            // 错手从本题开头重来，但已经完成过的题仍保持完成状态。
            $nextState = chess_class_homework_state_pack($wasSolved, 0);
        } elseif ($moveIndex === count($problem['solution']) - 1) {
            $nextState = chess_class_homework_state_pack(true, 0);
        } else {
            $nextState = chess_class_homework_state_pack($wasSolved, $moveIndex + 1);
        }
        chess_class_homework_record_attempt(
            $conn, (int) $homework['id'], $playerId, $problemIndex, $nextState,
            $moveIndex, $uci, $correct ? 1 : 0
        );
        $view = chess_class_homework_view($conn, $homework, $playerId, false);
        return ['ok' => true, 'correct' => $correct, 'progress' => $view['progress'], 'homework' => $view];
    });
    if (!$result['ok']) {
        chess_err($result['code']);
    }
    chess_json([
        'ok' => true,
        'correct' => $result['correct'],
        'progress' => $result['progress'],
        'homework' => $result['homework'],
    ]);
} catch (Throwable $e) {
    chess_fail($e, 'class_homework_attempt');
}
