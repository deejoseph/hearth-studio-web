<?php
/**
 * 课堂课后作业规则层离线测试：不连数据库、不发 HTTP。
 *
 *   D:/tmp/php81/php.exe tools/chess_class_homework_core_test.php
 */

require_once __DIR__ . '/../v1/chess_class_homework_core.php';

$checks = 0;
$failures = [];
$assert = static function ($cond, $label) use (&$checks, &$failures) {
    $checks++;
    if (!$cond) {
        $failures[] = $label;
    }
};
$bad = static function ($result) {
    return is_array($result) && ($result['err'] ?? null) === 'bad_homework' && $result['problems'] === null;
};

$single = [
    'id' => 'opening-e4',
    'title' => '白方开局',
    'prompt' => '把 e2 的兵走到 e4。',
    'tags' => ['开局', '中心'],
    'difficulty' => 600,
    'fen' => CHESS_ENGINE_START_FEN,
    'solution' => ['e2e4'],
];

/* ==========================================================================
 * 1. 合法题单与输出白名单
 * ======================================================================== */
$checked = chess_class_homework_problems([$single]);
$assert($checked['err'] === null, 'valid homework is accepted');
$assert($checked['problems'] === [$single], 'valid problem keeps the whitelisted fields');
$assert(count($checked['problems'][0]) === 7, 'problem output has only seven whitelisted keys');

$minimal = ['id' => 'minimal', 'fen' => CHESS_ENGINE_START_FEN, 'solution' => ['e2e4']];
$checked = chess_class_homework_problems([$minimal]);
$assert($checked['err'] === null && $checked['problems'] === [$minimal], 'optional problem fields may be omitted');

$withExtra = $single;
$withExtra['source'] = 'client';
$withExtra['injected'] = '<script>';
$assert($bad(chess_class_homework_problems([$withExtra])), 'non-whitelisted problem fields are rejected');

/* ==========================================================================
 * 2. FEN：合法、非法、类型与长度
 * ======================================================================== */
$customFen = '4k3/8/8/8/8/8/8/R3K3 w - - 0 1';
$custom = $minimal;
$custom['fen'] = $customFen;
$custom['solution'] = ['a1a4'];
$assert(chess_class_homework_problems([$custom])['err'] === null, 'valid custom FEN is accepted');

$badFens = [
    'not a fen',
    '8/8/8/8/8/8/8/8 w - - 0 1',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x - - 0 1',
    '4k3/P7/8/8/8/8/8/4K3 w - - 0 1',
    '4k3/7p/8/8/8/8/8/4K3 w - - 0 1',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0',
    CHESS_ENGINE_START_FEN . ' extra',
    preg_replace('/ 0 1$/', ' -1 1', CHESS_ENGINE_START_FEN),
    preg_replace('/ 0 1$/', ' 0 x', CHESS_ENGINE_START_FEN),
    preg_replace('/ 0 1$/', ' 0 0', CHESS_ENGINE_START_FEN),
];
foreach ($badFens as $i => $fen) {
    $problem = $minimal;
    $problem['fen'] = $fen;
    $assert($bad(chess_class_homework_problems([$problem])), "bad FEN {$i} is rejected");
}
$problem = $minimal;
$problem['fen'] = 123;
$assert($bad(chess_class_homework_problems([$problem])), 'non-string FEN is rejected');
$problem['fen'] = str_repeat('x', CHESS_CLASS_HOMEWORK_FEN_MAX + 1);
$assert($bad(chess_class_homework_problems([$problem])), 'overlong FEN is rejected');

/* ==========================================================================
 * 3. 解法：UCI 语法、逐步合法、升变/易位/吃过路兵
 * ======================================================================== */
foreach ([
    'e4', 'e2e5', 'e7e5', 'e2e4q', 'E2E4', 'e2e4x', 'e9e4', '', null, 123,
] as $uci) {
    $problem = $minimal;
    $problem['solution'] = [$uci];
    $assert($bad(chess_class_homework_problems([$problem])), 'invalid solution UCI ' . var_export($uci, true));
}
$problem = $minimal;
$problem['solution'] = ['e2e4', 'e2e3'];
$assert($bad(chess_class_homework_problems([$problem])), 'a later illegal solution step is rejected');
$problem['solution'] = [];
$assert($bad(chess_class_homework_problems([$problem])), 'empty solution is rejected');
$problem['solution'] = array_fill(0, CHESS_CLASS_HOMEWORK_MAX_SOLUTION + 1, 'e2e4');
$assert($bad(chess_class_homework_problems([$problem])), 'solution over 20 moves is rejected');

$twentyMoves = [
    'e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1', 'f8e7',
    'f1e1', 'b7b5', 'a4b3', 'd7d6', 'c2c3', 'e8g8',
];
// 补到 20 手，确保上限边界本身可接受，而不是被非法走法掩盖。
$twentyMoves = array_merge($twentyMoves, ['d2d4', 'e5d4', 'c3d4']);
$problem = $minimal;
$problem['solution'] = $twentyMoves;
$assert(count($twentyMoves) === 19, 'test fixture has the intended length');
$twentyMoves[] = 'c8d7';
$problem['solution'] = $twentyMoves;
$assert(chess_class_homework_problems([$problem])['err'] === null, '20 legal solution moves are accepted');

$special = [
    [
        'fen' => 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1',
        'solution' => ['e1g1'],
    ],
    [
        'fen' => '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2',
        'solution' => ['e5d6'],
    ],
    [
        'fen' => '4k3/P7/8/8/8/8/8/4K3 w - - 0 1',
        'solution' => ['a7a8q'],
    ],
];
foreach ($special as $i => $case) {
    $problem = ['id' => 'special-' . $i, 'fen' => $case['fen'], 'solution' => $case['solution']];
    $assert(chess_class_homework_problems([$problem])['err'] === null, "special move {$i} is accepted");
    $assert(chess_class_homework_check($problem, 0, $case['solution'][0]) === true, "special move {$i} judges correctly");
}

/* ==========================================================================
 * 4. 多步题：重放位置与服务端判题
 * ======================================================================== */
$multi = [
    'id' => 'multi',
    'fen' => CHESS_ENGINE_START_FEN,
    'solution' => ['e2e4', 'e7e5', 'g1f3'],
];
$assert(chess_class_homework_problems([$multi])['err'] === null, 'multi-step problem is accepted');
$p0 = chess_class_homework_position($multi, 0);
$p1 = chess_class_homework_position($multi, 1);
$p2 = chess_class_homework_position($multi, 2);
$p3 = chess_class_homework_position($multi, 3);
$assert($p0 !== null && $p0['turn'] === CHESS_ENGINE_WHITE, 'position 0 is the initial side to move');
$assert($p1 !== null && $p1['turn'] === CHESS_ENGINE_BLACK, 'position 1 is after e4');
$assert($p2 !== null && $p2['turn'] === CHESS_ENGINE_WHITE, 'position 2 is after e4 e5');
$assert($p3 !== null && chess_engine_to_fen($p3) === 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2', 'position 3 replays every solution move');
$assert(chess_class_homework_position($multi, -1) === null, 'negative move index has no position');
$assert(chess_class_homework_position($multi, 4) === null, 'move index beyond solution has no position');
$assert(chess_class_homework_position($multi, '1') === null, 'string move index has no position');
$broken = $multi;
$broken['solution'][1] = 'e7e4';
$assert(chess_class_homework_position($broken, 2) === null, 'position replay rejects an illegal stored move');

$assert(chess_class_homework_check($multi, 0, 'e2e4') === true, 'first correct UCI is accepted');
$assert(chess_class_homework_check($multi, 0, 'd2d4') === false, 'legal but wrong UCI is rejected');
$assert(chess_class_homework_check($multi, 0, 'e2e5') === false, 'illegal UCI is rejected');
$assert(chess_class_homework_check($multi, 1, 'e7e5') === true, 'second correct UCI is accepted');
$assert(chess_class_homework_check($multi, 1, 'e7e6') === false, 'wrong second move is rejected');
$assert(chess_class_homework_check($multi, 3, 'e2e4') === false, 'check beyond solution is false');
$assert(chess_class_homework_check($multi, -1, 'e2e4') === false, 'negative check index is false');
$assert(chess_class_homework_check($multi, 0, 'e4') === false, 'SAN is not accepted as UCI');

/* ==========================================================================
 * 5. 标题、题号、标签、难度与数量上限
 * ======================================================================== */
$assert(chess_class_homework_title('  课后练习  ') === ['err' => null, 'title' => '课后练习'], 'assignment title is trimmed');
$assert(chess_class_homework_title(str_repeat('题', 120))['err'] === null, '120-character assignment title is accepted');
$assert($bad(chess_class_homework_problems([$single])) === false, 'control: valid title path stays green');
$assert(chess_class_homework_title(str_repeat('题', 121))['err'] === 'bad_homework', '121-character assignment title is rejected');
foreach (['', '   ', null, 123, "bad\ntitle", "bad\xFFtitle"] as $title) {
    $assert(chess_class_homework_title($title)['err'] === 'bad_homework', 'invalid assignment title is rejected');
}

$problem = $single;
$problem['title'] = str_repeat('题', 121);
$assert($bad(chess_class_homework_problems([$problem])), 'overlong problem title is rejected');
$problem = $single;
$problem['prompt'] = str_repeat('字', 2001);
$assert($bad(chess_class_homework_problems([$problem])), 'overlong prompt is rejected');
$problem = $single;
$problem['prompt'] = str_repeat('字', 2000);
$assert(chess_class_homework_problems([$problem])['err'] === null, '2000-character prompt is accepted');
$problem = $single;
$problem['tags'] = array_fill(0, 13, 'tag');
$assert($bad(chess_class_homework_problems([$problem])), 'more than 12 tags is rejected');
$problem = $single;
$problem['tags'] = [str_repeat('tag', 11)];
$assert($bad(chess_class_homework_problems([$problem])), 'overlong tag is rejected');
$problem = $single;
$problem['tags'] = ['ok', 123];
$assert($bad(chess_class_homework_problems([$problem])), 'non-string tag is rejected');
$problem = $single;
$problem['difficulty'] = '600';
$assert($bad(chess_class_homework_problems([$problem])), 'string difficulty is rejected');
$problem = $single;
$problem['difficulty'] = 5001;
$assert($bad(chess_class_homework_problems([$problem])), 'out-of-range difficulty is rejected');

$twentyProblems = [];
for ($i = 0; $i < 20; $i++) {
    $row = $minimal;
    $row['id'] = 'problem-' . $i;
    $twentyProblems[] = $row;
}
$assert(chess_class_homework_problems($twentyProblems)['err'] === null, '20 problems are accepted');
$twentyProblems[] = array_merge($minimal, ['id' => 'problem-20']);
$assert($bad(chess_class_homework_problems($twentyProblems)), '21 problems are rejected');
$assert($bad(chess_class_homework_problems([])), 'empty homework is rejected');
$assert($bad(chess_class_homework_problems(['not-a-list' => $single])), 'associative problem input is rejected');
$assert($bad(chess_class_homework_problems([$single, $single])), 'duplicate problem ids are rejected');
$problem = $minimal;
$problem['id'] = str_repeat('x', 81);
$assert($bad(chess_class_homework_problems([$problem])), 'overlong problem id is rejected');
foreach (['id', 'fen', 'solution'] as $required) {
    $problem = $minimal;
    unset($problem[$required]);
    $assert($bad(chess_class_homework_problems([$problem])), "missing required field {$required} is rejected");
}

/* ==========================================================================
 * 6. 进度汇总与多步状态编码
 * ======================================================================== */
$rows = [
    ['homework_id' => 9, 'player_id' => 7, 'problem_index' => '2', 'attempts' => '3', 'solved' => '1', 'updated_at' => 'now'],
    ['homework_id' => 9, 'player_id' => 7, 'problem_index' => '0', 'attempts' => 0, 'solved' => 0, 'updated_at' => 'now'],
    ['homework_id' => 9, 'player_id' => 7, 'problem_index' => '1', 'attempts' => '2', 'solved' => 4, 'updated_at' => 'now'],
    ['player_id' => 7],
];
$want = [
    ['problem_index' => 0, 'attempts' => 0, 'solved' => false, 'move_index' => 0],
    ['problem_index' => 1, 'attempts' => 2, 'solved' => false, 'move_index' => 2],
    ['problem_index' => 2, 'attempts' => 3, 'solved' => true, 'move_index' => 0],
];
$assert(chess_class_homework_progress($rows) === $want, 'progress rows are normalized, sorted and stripped');
$assert(chess_class_homework_state_pack(false, 2) === 4, 'unsolved step state is packed');
$assert(chess_class_homework_state_move(4) === 2, 'next move index is decoded');
$assert(chess_class_homework_state_solved(4) === false, 'partial progress is not solved');
$assert(chess_class_homework_state_pack(true, 2) === 5, 'solved retry keeps the solved bit');
$assert(chess_class_homework_state_solved(5) === true, 'solved retry remains solved');
$assert(chess_class_homework_state_pack(true, 0) === 1, 'completed problem resets to move zero');

$student = chess_class_homework_student_view([$multi], [
    ['problem_index' => 0, 'attempts' => 1, 'solved' => chess_class_homework_state_pack(false, 1)],
]);
$assert(!array_key_exists('solution', $student['problems'][0]), 'student problems never expose the solution');
$assert($student['problems'][0]['solution_length'] === 3, 'student problems expose only the solution length');
$assert($student['problems'][0]['fen'] === CHESS_ENGINE_START_FEN, 'student problems keep the original FEN');
$assert($student['progress'][0]['move_index'] === 1, 'student progress keeps the next move index');
$assert($student['progress'][0]['current_fen'] === 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1', 'partial progress restores the server-replayed FEN');
$student = chess_class_homework_student_view([$multi], [
    ['problem_index' => 0, 'attempts' => 4, 'solved' => chess_class_homework_state_pack(true, 2)],
]);
$assert($student['progress'][0]['solved'] === true, 'student view preserves completion');
$assert($student['progress'][0]['move_index'] === 0, 'completed retries restart at move zero');
$assert($student['progress'][0]['current_fen'] === CHESS_ENGINE_START_FEN, 'completed retries restore the original FEN');
$student = chess_class_homework_student_view([$multi], [
    ['problem_index' => 9, 'attempts' => 1, 'solved' => 0],
    ['problem_index' => 0, 'attempts' => 1, 'solved' => chess_class_homework_state_pack(false, 3)],
]);
$assert($student['progress'] === [], 'invalid or finished progress is not exposed to students');

/* ==========================================================================
 * 7. 完成情况：首次作答与常见错误
 * ======================================================================== */
$stats = chess_class_homework_stats(2, [
    ['player_id' => 7, 'problem_index' => 0, 'solved' => 1],
    ['player_id' => 8, 'problem_index' => 0, 'solved' => 1],
    ['player_id' => 7, 'problem_index' => 0, 'solved' => 1],
], [
    ['id' => 4, 'player_id' => 8, 'problem_index' => 0, 'move_index' => 0, 'uci' => 'e2e4', 'correct' => 1],
    ['id' => 3, 'player_id' => 7, 'problem_index' => 0, 'move_index' => 0, 'uci' => 'e2e4', 'correct' => 1],
    ['id' => 1, 'player_id' => 7, 'problem_index' => 0, 'move_index' => 0, 'uci' => 'd2d4', 'correct' => 0],
    ['id' => 2, 'player_id' => 8, 'problem_index' => 0, 'move_index' => 0, 'uci' => 'd2d4', 'correct' => 0],
    ['id' => 5, 'player_id' => 7, 'problem_index' => 0, 'move_index' => 0, 'uci' => 'g1f3', 'correct' => 0],
    ['id' => 6, 'player_id' => 9, 'problem_index' => 9, 'move_index' => 0, 'uci' => 'e2e4', 'correct' => 1],
]);
$assert($stats[0]['completed'] === 2, 'completion counts distinct students only');
$assert($stats[0]['attempted'] === 2, 'attempted counts distinct students only');
$assert($stats[0]['recorded_attempts'] === 5, 'recorded attempts keep every event');
$assert($stats[0]['first_attempt_total'] === 2, 'first-attempt denominator uses the earliest event per student');
$assert($stats[0]['first_attempt_correct'] === 0, 'later success does not rewrite first-attempt correctness');
$assert($stats[0]['first_attempt_accuracy'] === 0.0, 'first-attempt accuracy follows actual first submissions');
$assert($stats[0]['common_wrong_moves'][0] === ['move_index' => 0, 'uci' => 'd2d4', 'count' => 2], 'common wrong moves group by step and UCI');
$assert(count($stats[0]['common_wrong_moves']) === 2, 'common wrong moves are de-duplicated');
$assert($stats[1]['completed'] === 0 && $stats[1]['recorded_attempts'] === 0, 'unanswered questions have zero counts');
$assert($stats[1]['first_attempt_accuracy'] === null, 'old or unanswered questions do not invent an accuracy');
$legacy = chess_class_homework_stats(1, [
    ['player_id' => 7, 'problem_index' => 0, 'solved' => 1],
], []);
$assert($legacy[0]['completed'] === 1, 'legacy progress still shows completion');
$assert($legacy[0]['first_attempt_accuracy'] === null, 'legacy progress has no invented first-attempt accuracy');
$assert(chess_class_homework_stats(0, [], []) === [], 'zero questions produce zero stats');

/* ==========================================================================
 * 汇总
 * ======================================================================== */
printf("checks           %d\n", $checks);
if ($failures) {
    fwrite(STDERR, "\nFAILURES " . count($failures) . " (first 20)\n");
    foreach (array_slice($failures, 0, 20) as $failure) {
        fwrite(STDERR, '  - ' . $failure . "\n");
    }
    exit(1);
}
echo "\nAGREES: class homework rules pass all tests\n";
exit(0);
