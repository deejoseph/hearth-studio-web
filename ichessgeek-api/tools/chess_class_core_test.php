<?php
/**
 * 课堂规则层的离线测试：不连数据库、不发 HTTP，纯函数进纯函数出。
 *
 *   D:/tmp/php81/php.exe tools/chess_class_core_test.php
 *
 * 课堂模式和房间模式的区别决定了测试的侧重不同：
 * - 没有计时器、没有胜负判定 ⇒ 不需要 games.jsonl 重放
 * - 成员模型是 1 老师 + N 学生 ⇒ 要测"谁有权限做什么"
 * - 事件类型有四种（走子/标注/举手/批准）⇒ 每种都要过一遍门
 *
 * 主线是模拟一个课堂的生命周期：老师建课堂 → 学生进来 → 举手 → 老师批准 →
 * 学生走一步 → 老师画标注 → 学生再举手 → 老师关闭课堂。每一步都验：
 *   1. 权限门（状态、角色、举手状态）
 *   2. seq 严格 +1
 *   3. 事件类型和内容
 *   4. 公开视图给每个成员看到的是对的
 *
 * 这文件不部署：它在 tools/ 下，而只有 v1/ 会同步到服务器的 /api/v1/。
 */

require_once __DIR__ . '/../v1/chess_class_core.php';

$checks = 0;
$failures = [];
$assert = static function ($cond, $label) use (&$checks, &$failures) {
    $checks++;
    if (!$cond) {
        $failures[] = $label;
    }
};

/** 造一个"已经开课"的课堂。 */
$classAt = static function (string $fen, int $teacherId = 1, int $seq = 0): array {
    return [
        'code' => '1234',
        'teacher_id' => $teacherId,
        'fen' => $fen,
        'status' => CHESS_CLASS_OPEN,
        'seq' => $seq,
    ];
};

/** 造一个成员列表。 */
$members = static function (array $rows): array {
    return array_map(static function ($row) {
        return [
            'player_id' => $row[0],
            'nickname' => $row[1] ?? null,
            'role' => $row[2] ?? CHESS_CLASS_STUDENT,
            'hand_status' => $row[3] ?? CHESS_HAND_NONE,
        ];
    }, $rows);
};

/* ==========================================================================
 * 1. 课堂码：数字、长度、生成、以及用户输入怎么收
 * ======================================================================== */
$seen = [];
for ($i = 0; $i < 5000; $i++) {
    $code = chess_class_code();
    $assert(strlen($code) === CHESS_CLASS_CODE_LENGTH, 'generated code is 4 chars');
    $assert(ctype_digit($code), 'generated code is all digits');
    $seen[$code] = true;
}
$assert(count($seen) >= 3500, 'generated codes barely repeat (' . count($seen) . '/5000)');

foreach ([
    ['1234', '1234'], [' 1234 ', '1234'], ['0000', '0000'], ['9999', '9999'],
    ['1 2 3 4', '1234'], ["\t12\t34\t", '1234'],
] as [$in, $want]) {
    $assert(chess_class_norm_code($in) === $want, "norm_code({$in}) = {$want}");
}
foreach (['', '123', '12345', 'abcd', '12ab', 'hello', '12.34'] as $in) {
    $assert(chess_class_norm_code($in) === '', 'norm_code rejects ' . var_export($in, true));
}
$assert(chess_class_norm_code(null) === '', 'norm_code(null) is empty');

/* ==========================================================================
 * 2. 建课堂：老师、起始局面、状态
 * ======================================================================== */
$made = chess_class_new(42);
$assert($made['err'] === null, 'new class has no error');
$assert($made['class']['teacher_id'] === 42, 'new class records the teacher');
$assert($made['class']['fen'] === CHESS_ENGINE_START_FEN, 'new class starts at the initial position');
$assert($made['class']['status'] === CHESS_CLASS_OPEN, 'new class is open');
$assert($made['class']['seq'] === 0, 'new class starts at seq 0');
$assert(strlen($made['class']['code']) === CHESS_CLASS_CODE_LENGTH, 'new class has a 4-digit code');
$assert(ctype_digit($made['class']['code']), 'new class code is all digits');

/* ==========================================================================
 * 3. 走子前的每道门：状态、权限、合法与否
 * ======================================================================== */
$class = $classAt(CHESS_ENGINE_START_FEN);
$san = 'e4';

// 课堂关闭 ⇒ 谁都走不了
$closed = $class;
$closed['status'] = CHESS_CLASS_CLOSED;
$refused = chess_class_move($closed, $san, 1, true);
$assert($refused['err'] === 'class_closed', 'closed class refuses all moves');
$assert($refused['event'] === null, 'a rejected move produces no event');
$assert($refused['class']['fen'] === CHESS_ENGINE_START_FEN, 'a rejected move leaves the position alone');

// 没权限 ⇒ 走不了（学生没举手、或举了手但老师没批准）
$noPerm = chess_class_move($class, $san, 2, false);
$assert($noPerm['err'] === 'no_permission', 'a student without approval cannot move');
$assert($noPerm['event'] === null, 'no permission produces no event');
$assert($noPerm['class']['fen'] === CHESS_ENGINE_START_FEN, 'no permission leaves the position alone');

// 不合法的走法
foreach (['e5', 'Qxd8', 'O-O', '', 'e2e4', 'Nb1c3', 'Pe4', 'e4+', 'Nxh9'] as $bad) {
    $refused = chess_class_move($class, $bad, 1, true);
    $assert($refused['err'] === 'illegal_move', 'refuses illegal SAN: ' . var_export($bad, true));
    $assert($refused['class']['fen'] === CHESS_ENGINE_START_FEN, 'an illegal move leaves the position alone');
    $assert($refused['class']['seq'] === 0, 'an illegal move does not advance seq');
}

// 读不懂的局面 ⇒ 服务端的问题，不是玩家的
$corrupt = chess_class_move($classAt('this is not a fen'), $san, 1, true);
$assert($corrupt['err'] === 'server', 'an unreadable position is the server\'s fault');

/* ==========================================================================
 * 4. 一手成功的走子：seq、事件内容
 * ======================================================================== */
$played = chess_class_move($class, $san, 1, true);
$assert($played['err'] === null, 'white opens with e4');
$assert($played['class']['fen'] === 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1', 'e4 reaches the expected position');
$assert($played['class']['seq'] === 1, 'one accepted move advances seq by exactly one');
$assert($played['event']['seq'] === 1, 'the event carries the new seq');
$assert($played['event']['type'] === CHESS_EVT_MOVE, 'the event type is move');
$assert($played['event']['data']['san'] === $san, 'the event stores the canonical SAN');
$assert($played['event']['data']['fen_after'] === $played['class']['fen'], 'the event\'s position is the position the class ended up in');
$assert($played['event']['data']['turn'] === CHESS_ENGINE_BLACK, 'the event records whose turn it is now');
$assert($played['event']['actor_id'] === 1, 'the event records who moved');

// 黑方应一步
$blackAnswer = chess_class_move($played['class'], 'e5', 2, true);
$assert($blackAnswer['err'] === null, 'black answers e5');
$assert($blackAnswer['class']['seq'] === 2, 'seq keeps counting up');

// 老师也能走（课堂模式里老师随时可以走，不受举手限制）
$teacherMove = chess_class_move($blackAnswer['class'], 'Nf3', 1, true);
$assert($teacherMove['err'] === null, 'the teacher can move too (when canMove is true)');

/* ==========================================================================
 * 5. 标注：只有老师能画
 * ======================================================================== */
$class = $classAt(CHESS_ENGINE_START_FEN);
$annotations = [
    ['type' => 'square', 'square' => 'e4', 'color' => 'green'],
    ['type' => 'arrow', 'from' => 'e2', 'to' => 'e4', 'color' => 'blue'],
];

// 课堂关闭 ⇒ 不能画
$closed = $class;
$closed['status'] = CHESS_CLASS_CLOSED;
$refused = chess_class_annotate($closed, $annotations, 1, true);
$assert($refused['err'] === 'class_closed', 'closed class refuses annotations');

// 学生不能画
$student = chess_class_annotate($class, $annotations, 2, false);
$assert($student['err'] === 'no_permission', 'a student cannot annotate');
$assert($student['event'] === null, 'a student annotation produces no event');

// 老师能画
$teacher = chess_class_annotate($class, $annotations, 1, true);
$assert($teacher['err'] === null, 'the teacher can annotate');
$assert($teacher['class']['seq'] === 1, 'annotation advances seq');
$assert($teacher['event']['type'] === CHESS_EVT_ANNOTATION, 'the event type is annotation');
$assert($teacher['event']['data']['annotations'] === $annotations, 'the event carries the annotations');
$assert($teacher['event']['data']['fen'] === $class['fen'], 'the event carries the current position');
$assert($teacher['event']['actor_id'] === 1, 'the event records the teacher');

// 空标注也能广播（清除所有标注）
$cleared = chess_class_annotate($class, [], 1, true);
$assert($cleared['err'] === null, 'the teacher can clear annotations');
$assert($cleared['event']['data']['annotations'] === [], 'clearing sends an empty list');

/* ==========================================================================
 * 6. 举手：学生举手、放下手、已批准不能再举
 * ======================================================================== */
$class = $classAt(CHESS_ENGINE_START_FEN);

// 课堂关闭 ⇒ 不能举手
$closed = $class;
$closed['status'] = CHESS_CLASS_CLOSED;
$refused = chess_class_hand($closed, 2, 'raise', CHESS_HAND_NONE);
$assert($refused['err'] === 'class_closed', 'closed class refuses hand raise');

// 学生举手
$raised = chess_class_hand($class, 2, 'raise', CHESS_HAND_NONE);
$assert($raised['err'] === null, 'a student can raise hand');
$assert($raised['hand_status'] === CHESS_HAND_RAISED, 'hand status becomes raised');
$assert($raised['class']['seq'] === 1, 'hand raise advances seq');
$assert($raised['event']['type'] === CHESS_EVT_HAND, 'the event type is hand');
$assert($raised['event']['data']['player_id'] === 2, 'the event records the student');
$assert($raised['event']['data']['status'] === CHESS_HAND_RAISED, 'the event records the new status');

// 已批准的学生不能再举手
$approved = $class;
$alreadyApproved = chess_class_hand($approved, 2, 'raise', CHESS_HAND_APPROVED);
$assert($alreadyApproved['err'] === 'already_approved', 'an approved student cannot raise again');

// 学生放下手
$lowered = chess_class_hand($raised['class'], 2, 'lower', CHESS_HAND_RAISED);
$assert($lowered['err'] === null, 'a student can lower hand');
$assert($lowered['hand_status'] === CHESS_HAND_NONE, 'hand status becomes none');

// 无效动作
$badAction = chess_class_hand($class, 2, 'wave', CHESS_HAND_NONE);
$assert($badAction['err'] === 'bad_action', 'an unknown action is refused');

/* ==========================================================================
 * 7. 批准：老师批准或收回学生的走子权限
 * ======================================================================== */
$class = $classAt(CHESS_ENGINE_START_FEN);

// 课堂关闭 ⇒ 不能批准
$closed = $class;
$closed['status'] = CHESS_CLASS_CLOSED;
$refused = chess_class_approve($closed, 2, true, true);
$assert($refused['err'] === 'class_closed', 'closed class refuses approval');

// 学生不能批准别人
$student = chess_class_approve($class, 3, true, false);
$assert($student['err'] === 'no_permission', 'a student cannot approve');

// 老师批准学生
$approved = chess_class_approve($class, 2, true, true);
$assert($approved['err'] === null, 'the teacher can approve a student');
$assert($approved['hand_status'] === CHESS_HAND_APPROVED, 'hand status becomes approved');
$assert($approved['class']['seq'] === 1, 'approval advances seq');
$assert($approved['event']['type'] === CHESS_EVT_APPROVE, 'the event type is approve');
$assert($approved['event']['data']['player_id'] === 2, 'the event records the student');
$assert($approved['event']['data']['status'] === CHESS_HAND_APPROVED, 'the event records the new status');
$assert($approved['event']['actor_id'] === 1, 'the event records the teacher as actor');

// 老师收回权限
$revoked = chess_class_approve($approved['class'], 2, false, true);
$assert($revoked['err'] === null, 'the teacher can revoke approval');
$assert($revoked['hand_status'] === CHESS_HAND_NONE, 'hand status becomes none');

/* ==========================================================================
 * 8. 公开视图：每个成员看到的是对的
 * ======================================================================== */
$class = $classAt('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1', 1, 5);
$memberList = $members([
    [1, 'Teacher', CHESS_CLASS_TEACHER, CHESS_HAND_NONE],
    [2, 'Alice', CHESS_CLASS_STUDENT, CHESS_HAND_RAISED],
    [3, 'Bob', CHESS_CLASS_STUDENT, CHESS_HAND_APPROVED],
    [4, 'Carol', CHESS_CLASS_STUDENT, CHESS_HAND_NONE],
]);

// 老师视图
$teacherView = chess_class_public($class, $memberList, 1);
$assert($teacherView['code'] === '1234', 'the view carries the class code');
$assert($teacherView['status'] === CHESS_CLASS_OPEN, 'the view carries the status');
$assert($teacherView['fen'] === $class['fen'], 'the view carries the position');
$assert($teacherView['turn'] === CHESS_ENGINE_BLACK, 'the view says whose move it is');
$assert($teacherView['seq'] === 5, 'the view carries seq');
$assert($teacherView['you']['role'] === CHESS_CLASS_TEACHER, 'the teacher sees their role');
$assert($teacherView['you']['hand'] === CHESS_HAND_NONE, 'the teacher has no hand status');
$assert($teacherView['you']['can_move'] === true, 'the teacher can always move');
$ineligibleTeacherView = chess_class_public($class, $memberList, 1, false);
$assert($ineligibleTeacherView['you']['role'] === CHESS_CLASS_TEACHER,
    'an ineligible teacher still sees the historical teacher role');
$assert($ineligibleTeacherView['you']['can_move'] === false,
    'an ineligible or revoked teacher cannot move');
$approvedStudentView = chess_class_public($class, $memberList, 3, false);
$assert($approvedStudentView['you']['can_move'] === true,
    'teacher ineligibility does not revoke an already approved student move');
$assert(count($teacherView['members']) === 4, 'the view lists all members');
$assert($teacherView['members'][0]['id'] === 1 && $teacherView['members'][0]['nickname'] === 'Teacher', 'the view names the teacher');
$assert($teacherView['members'][1]['role'] === CHESS_CLASS_STUDENT && $teacherView['members'][1]['hand'] === CHESS_HAND_RAISED, 'the view shows Alice raised');

// 学生视图：Alice（举了手但没被批准）
$aliceView = chess_class_public($class, $memberList, 2);
$assert($aliceView['you']['role'] === CHESS_CLASS_STUDENT, 'Alice sees her role');
$assert($aliceView['you']['hand'] === CHESS_HAND_RAISED, 'Alice sees her hand status');
$assert($aliceView['you']['can_move'] === false, 'Alice cannot move (not approved)');

// 学生视图：Bob（被批准了）
$bobView = chess_class_public($class, $memberList, 3);
$assert($bobView['you']['role'] === CHESS_CLASS_STUDENT, 'Bob sees his role');
$assert($bobView['you']['hand'] === CHESS_HAND_APPROVED, 'Bob sees his hand status');
$assert($bobView['you']['can_move'] === true, 'Bob can move (approved)');

// 学生视图：Carol（什么都没做）
$carolView = chess_class_public($class, $memberList, 4);
$assert($carolView['you']['role'] === CHESS_CLASS_STUDENT, 'Carol sees her role');
$assert($carolView['you']['hand'] === CHESS_HAND_NONE, 'Carol sees her hand status');
$assert($carolView['you']['can_move'] === false, 'Carol cannot move (not approved)');

// 不在课堂里的人
$viewerView = chess_class_public($class, $memberList, 99);
$assert($viewerView['you']['role'] === null, 'a viewer has no role');
$assert($viewerView['you']['can_move'] === false, 'a viewer cannot move');

// 回合从 FEN 读：白方走
$whiteTurn = chess_class_public($classAt(CHESS_ENGINE_START_FEN), $members([[1, 'T', CHESS_CLASS_TEACHER]]), 1);
$assert($whiteTurn['turn'] === CHESS_ENGINE_WHITE, 'the opening position is white to move');

// 回合从 FEN 读：黑方走（白走了 e4）
$afterE4 = chess_class_public($classAt('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'), $members([[1, 'T', CHESS_CLASS_TEACHER]]), 1);
$assert($afterE4['turn'] === CHESS_ENGINE_BLACK, 'after e4 it is black to move');

// 一对一和多人按学生人数切换举手权限。
$oneStudent = $members([
    [1, 'Teacher', CHESS_CLASS_TEACHER, CHESS_HAND_NONE],
    [2, 'Alice', CHESS_CLASS_STUDENT, CHESS_HAND_RAISED],
]);
$oneStudentView = chess_class_public($class, $oneStudent, 2);
$assert($oneStudentView['you']['can_move'] === true, 'the only student can move without approval');
$assert(chess_class_requires_hands($oneStudent) === false, 'one student does not require hands');

$twoStudents = $members([
    [1, 'Teacher', CHESS_CLASS_TEACHER, CHESS_HAND_NONE],
    [2, 'Alice', CHESS_CLASS_STUDENT, CHESS_HAND_NONE],
    [3, 'Bob', CHESS_CLASS_STUDENT, CHESS_HAND_APPROVED],
]);
$assert(chess_class_requires_hands($twoStudents) === true, 'two students require hands');
$assert(chess_class_public($class, $twoStudents, 2)['you']['can_move'] === false,
    'a student in a group needs approval');
$assert(chess_class_public($class, $twoStudents, 3)['you']['can_move'] === true,
    'an approved student in a group can move');
$assert(chess_class_public($class, $oneStudent, 2)['you']['can_move'] === true,
    'leaving the group restores direct moves for the remaining student');

/* ==========================================================================
 * 9. 生命周期：完整模拟一个课堂
 * ======================================================================== */
// 老师建课堂
$session = chess_class_new(1);
$assert($session['err'] === null, 'lifecycle: teacher creates class');
$class = $session['class'];

// 学生进来（这里不测 join 逻辑，只模拟成员列表）
$roster = $members([
    [1, 'Teacher', CHESS_CLASS_TEACHER, CHESS_HAND_NONE],
    [2, 'Alice', CHESS_CLASS_STUDENT, CHESS_HAND_NONE],
]);

// Alice 举手
$raised = chess_class_hand($class, 2, 'raise', CHESS_HAND_NONE);
$assert($raised['err'] === null, 'lifecycle: Alice raises hand');
$class = $raised['class'];
$roster[1]['hand_status'] = CHESS_HAND_RAISED;

// 老师批准 Alice
$approved = chess_class_approve($class, 2, true, true);
$assert($approved['err'] === null, 'lifecycle: teacher approves Alice');
$class = $approved['class'];
$roster[1]['hand_status'] = CHESS_HAND_APPROVED;

// Alice 走 e4（canMove = true 因为被批准了）
$moved = chess_class_move($class, 'e4', 2, true);
$assert($moved['err'] === null, 'lifecycle: Alice moves e4');
$class = $moved['class'];

// Alice 走完后权限收回（这里模拟调用方逻辑：走完后 hand_status 重置为 none）
$roster[1]['hand_status'] = CHESS_HAND_NONE;

// 老师画标注
$annotated = chess_class_annotate($class, [['type' => 'square', 'square' => 'e4', 'color' => 'green']], 1, true);
$assert($annotated['err'] === null, 'lifecycle: teacher annotates');
$class = $annotated['class'];

// 一对一 Alice 走完后仍可直接走，不需要再次批准。
$view = chess_class_public($class, $roster, 2);
$assert($view['you']['can_move'] === true, 'lifecycle: the only student can keep moving directly');

// 第二名学生加入后恢复举手权限。
$roster[] = ['player_id' => 3, 'nickname' => 'Bob', 'role' => CHESS_CLASS_STUDENT, 'hand_status' => CHESS_HAND_NONE];
$view = chess_class_public($class, $roster, 2);
$assert($view['you']['can_move'] === false, 'lifecycle: a second student restores hand-raising');

// 老师关闭课堂
$class['status'] = CHESS_CLASS_CLOSED;
$refused = chess_class_move($class, 'e5', 2, true);
$assert($refused['err'] === 'class_closed', 'lifecycle: closed class refuses moves');

/* ==========================================================================
 * 10. 课堂控制：支线、悔棋、新局
 * ======================================================================== */
$class = chess_class_new(1)['class'];
$events = [];
$played = chess_class_move($class, 'e4', 1, true);
$class = $played['class'];
$events[] = $played['event'];
$played = chess_class_move($class, 'e5', 1, true);
$class = $played['class'];
$events[] = $played['event'];
$played = chess_class_move($class, 'Nf3', 1, true);
$class = $played['class'];
$events[] = $played['event'];

$branched = chess_class_control($class, CHESS_EVT_BRANCH,
    ['path' => [], 'ply' => 2, 'san' => 'Nc3'], $events, 1, true);
$assert($branched['err'] === null, 'teacher can record an alternative branch');
$assert($branched['class']['fen'] === $class['fen'], 'a branch does not change the main position');
$assert($branched['class']['seq'] === 4, 'branch advances seq');
$assert($branched['event']['type'] === CHESS_EVT_BRANCH, 'branch event type');
$events[] = $branched['event'];

$nested = chess_class_control($branched['class'], CHESS_EVT_BRANCH,
    ['path' => [0], 'ply' => 1, 'san' => 'Nc6'], $events, 1, true);
$assert($nested['err'] === null, 'a branch can fork inside an existing branch');
$events[] = $nested['event'];
$sameNested = chess_class_control($nested['class'], CHESS_EVT_BRANCH,
    ['path' => [0], 'ply' => 0, 'san' => 'Nc3'], $events, 1, true);
$assert($sameNested['err'] === null, 'replaying an existing branch move is accepted');
$events[] = $sameNested['event'];
$sameRoot = chess_class_replay_controls($events);
$assert(count($sameRoot['root']['children']) === 1, 'replaying a branch move does not duplicate its node');
$continued = chess_class_control($sameNested['class'], CHESS_EVT_BRANCH,
    ['path' => [0], 'ply' => 2, 'san' => 'Nf3'], $events, 1, true);
$assert($continued['err'] === null, 'a branch can continue at its end');
$events[] = $continued['event'];
$sameContinuation = chess_class_control($continued['class'], CHESS_EVT_BRANCH,
    ['path' => [0], 'ply' => 2, 'san' => 'Nf3'], $events, 1, true);
$assert($sameContinuation['err'] === null, 'replaying an existing continuation is accepted');
$events[] = $sameContinuation['event'];
$withoutDuplicate = chess_class_replay_controls($events);
$assert($withoutDuplicate['root']['children'][0]['moves'] === ['Nc3', 'Nc6', 'Nf3'],
    'replaying a continuation does not append it twice');

foreach ([
    [['path' => [], 'ply' => 99, 'san' => 'e4'], 'branch beyond the main line'],
    [['path' => [], 'ply' => 3, 'san' => 'Nc3'], 'branch at the live mainline end'],
    [['path' => [9], 'ply' => 0, 'san' => 'e4'], 'unknown branch path'],
    [['path' => '0', 'ply' => 0, 'san' => 'e4'], 'non-array branch path'],
    [['path' => [], 'ply' => 0, 'san' => 'e5'], 'illegal branch move'],
    [['path' => [], 'ply' => '0', 'san' => 'e4'], 'non-integer branch ply'],
] as [$badData, $label]) {
    $refused = chess_class_control($continued['class'], CHESS_EVT_BRANCH, $badData, $events, 1, true);
    $assert($refused['err'] === 'bad_branch', $label);
}

$denied = chess_class_control($class, CHESS_EVT_UNDO, [], $events, 2, false);
$assert($denied['err'] === 'no_permission', 'students cannot control the class board');
$undone = chess_class_control($continued['class'], CHESS_EVT_UNDO, [], $events, 1, true);
$assert($undone['err'] === null, 'teacher can undo the last mainline move');
$assert($undone['event']['data']['san'] === 'Nf3', 'undo names the removed move');
$assert($undone['class']['fen'] === 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
    'undo restores the position before that move');
$events[] = $undone['event'];
$undoBranch = chess_class_control($undone['class'], CHESS_EVT_BRANCH,
    ['path' => [1], 'ply' => 1, 'san' => 'Nf6'], $events, 1, true);
$assert($undoBranch['err'] === null, 'the undone mainline move remains a continuable branch');
$events[] = $undoBranch['event'];
$undoneAgain = chess_class_control($undoBranch['class'], CHESS_EVT_UNDO, [], $events, 1, true);
$assert($undoneAgain['event']['data']['san'] === 'e5', 'undo keeps walking back the main line');
$events[] = $undoneAgain['event'];
$afterSecondUndo = chess_class_replay_controls($events);
$assert(count($afterSecondUndo['root']['children']) === 1
    && $afterSecondUndo['root']['children'][0]['moves'] === ['e5'],
    'undo prunes branch roots beyond the shortened main line');
$empty = chess_class_control($undoneAgain['class'], CHESS_EVT_UNDO, [], $events, 1, true);
$events[] = $empty['event'];
$refused = chess_class_control($empty['class'], CHESS_EVT_UNDO, [], $events, 1, true);
$assert($refused['err'] === 'nothing_to_undo', 'an empty main line has nothing to undo');

$reset = chess_class_control($empty['class'], CHESS_EVT_RESET, [], $events, 1, true);
$assert($reset['err'] === null, 'teacher can start a new class game');
$assert($reset['class']['fen'] === CHESS_ENGINE_START_FEN, 'new game restores the initial position');
$assert($reset['event']['type'] === CHESS_EVT_RESET, 'new game emits reset');
$events[] = $reset['event'];
$fresh = chess_class_move($reset['class'], 'd4', 1, true);
$assert($fresh['err'] === null, 'moves work after a class reset');
$events[] = $fresh['event'];
$afterResetUndo = chess_class_control($fresh['class'], CHESS_EVT_UNDO, [], $events, 1, true);
$assert($afterResetUndo['event']['data']['san'] === 'd4', 'control replay starts from the latest reset');

/* ==========================================================================
 * 10b. 提问 → 学生实名答案支线 → 老师采纳升为主线
 * ======================================================================== */
$qa = chess_class_new(1)['class'];           // 老师 id=1
$qEvents = [];
foreach (['e4' => 1, 'e5' => 2, 'Nf3' => 1] as $san => $who) {
    $step = chess_class_move($qa, $san, $who, true);
    $qa = $step['class'];
    $qEvents[] = $step['event'];
}
$assert(chess_class_ask_state($qEvents) === null, 'ask: nobody is being questioned yet');

$asked = chess_class_control($qa, CHESS_EVT_ASK, ['ply' => 2], $qEvents, 1, true);
$assert($asked['err'] === null, 'teacher can ask about an earlier position');
$assert($asked['event']['data']['ply'] === 2, 'ask records the fork ply');
$assert($asked['event']['data']['fen'] === 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
    'ask snapshots the position at that ply');
$assert($asked['class']['fen'] === $qa['fen'], 'ask does not move the board');
$qEvents[] = $asked['event'];
$ask = chess_class_ask_state($qEvents);
$assert(is_array($ask) && $ask['ply'] === 2, 'ask: the question is live after it is asked');

$noPly = chess_class_control($qa, CHESS_EVT_ASK, [], $qEvents, 1, true);
$assert($noPly['err'] === null && $noPly['event']['data']['ply'] === 3, 'ask defaults to the live position');
foreach ([
    [['ply' => 99], 'ask beyond the main line'],
    [['ply' => -1], 'negative ask ply'],
    [['ply' => '2'], 'non-integer ask ply'],
] as [$badData, $label]) {
    $refused = chess_class_control($asked['class'], CHESS_EVT_ASK, $badData, $qEvents, 1, true);
    $assert($refused['err'] === 'bad_ask', $label);
}
$deniedAsk = chess_class_control($asked['class'], CHESS_EVT_ASK, ['ply' => 2], $qEvents, 2, false);
$assert($deniedAsk['err'] === 'no_permission', 'students cannot ask the class a question');

// 学生交答案：另起实名支线，主线和全班局面都不动。
$deea = chess_class_answer($asked['class'], 'Nc3', 2, $ask, true, 'Dee');
$assert($deea['err'] === null, 'an approved student can submit an answer');
$assert($deea['class']['fen'] === $asked['class']['fen'], 'an answer does not change the class position');
$assert($deea['event']['type'] === CHESS_EVT_BRANCH && $deea['event']['data']['named'] === true,
    'an answer is recorded as a named branch');
$assert($deea['event']['data']['label'] === 'Dee' && $deea['event']['data']['owner'] === 2,
    'the answer carries the student name and id');
$qEvents[] = $deea['event'];
$anna = chess_class_answer($deea['class'], 'd4', 3, $ask, true, 'Anna');
$assert($anna['err'] === null, 'a second student answers the same question');
$qEvents[] = $anna['event'];
$third = chess_class_answer($anna['class'], 'Nc3', 4, $ask, true, 'Bea');
$assert($third['err'] === null, 'the same answer from another student is accepted');
$qEvents[] = $third['event'];

$answered = chess_class_replay_controls($qEvents);
$assert($answered['err'] === null, 'answers replay cleanly');
$assert($answered['main'] === ['e4', 'e5', 'Nf3'], 'answers never touch the main line');
$assert(count($answered['root']['children']) === 2, 'two different answers become two branches');
$shared = null;
foreach ($answered['root']['children'] as $child) {
    if (($child['moves'][0] ?? '') === 'Nc3') $shared = $child;
}
$assert($shared !== null && $shared['label'] === 'Dee、Bea', 'the same answer merges its names');
$assert(($shared['owner'] ?? null) === 2, 'the first student to find it keeps the credit');
$repeat = chess_class_answer($third['class'], 'Nc3', 2, $ask, true, 'Dee');
$assert($repeat['err'] === null, 'resubmitting the same answer is accepted');
$idem = chess_class_replay_controls([...$qEvents, $repeat['event']]);
foreach ($idem['root']['children'] as $child) {
    if (($child['moves'][0] ?? '') !== 'Nc3') continue;
    $assert($child['label'] === 'Dee、Bea', 'a repeated answer does not list the same name twice');
}
$many = $third['class'];
$manyEvents = $qEvents;
for ($i = 0; $i < 10; $i++) {
    $one = chess_class_answer($many, 'Bc4', 10 + $i, $ask, true, '学生' . $i);
    $many = $one['class'];
    $manyEvents[] = $one['event'];
}
$crowded = chess_class_replay_controls($manyEvents);
$labelled = null;
foreach ($crowded['root']['children'] as $child) {
    if (($child['moves'][0] ?? '') === 'Bc4') $labelled = $child;
}
$assert(count(explode('、', (string) ($labelled['label'] ?? ''))) === 8,
    '一条支线上挂的名字有上限，十个人交同一个答案也不会撑爆走法区');

foreach ([
    ['illegal', static fn () => chess_class_answer($third['class'], 'Nf6', 2, $ask, true, 'Dee')],
    ['no-ask', static fn () => chess_class_answer($third['class'], 'd4', 2, null, true, 'Dee')],
    ['no-permission', static fn () => chess_class_answer($third['class'], 'd4', 2, $ask, false, 'Dee')],
] as [$label, $call]) {
    $refused = $call();
    $assert($refused['err'] !== null, "answer refused: {$label}");
}
$illegal = chess_class_answer($third['class'], 'Nf6', 2, $ask, true, 'Dee');
$assert($illegal['err'] === 'illegal_move', 'a black reply is not legal at the questioned position');
$closedQa = $third['class'];
$closedQa['status'] = CHESS_CLASS_CLOSED;
$assert(chess_class_answer($closedQa, 'd4', 2, $ask, true, 'Dee')['err'] === 'class_closed',
    'a closed class takes no answers');
$assert(chess_class_branch_label("Dee\x07  \x00") === 'Dee', 'label: control characters are stripped');
$assert(chess_class_branch_label(str_repeat('名', 25)) === '', 'label: an over-long nickname is dropped');
$assert(chess_class_branch_label(null) === '', 'label: a missing nickname is dropped');

// 老师在演示线里继续拆解，然后采纳。
$demonstrated = chess_class_control($third['class'], CHESS_EVT_BRANCH,
    ['path' => [1], 'ply' => 1, 'san' => 'exd4'], $qEvents, 1, true);
$assert($demonstrated['err'] === null, 'teacher can keep analysing inside a student answer');
$qEvents[] = $demonstrated['event'];
$adopt = chess_class_control($demonstrated['class'], CHESS_EVT_PROMOTE, ['ply' => 2, 'san' => 'd4'], $qEvents, 1, true);
$assert($adopt['err'] === null, 'teacher can adopt an answer branch');
$assert($adopt['class']['fen'] === 'rnbqkbnr/pppp1ppp/8/8/3pP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3',
    'adoption moves the whole class to the adopted line');
$assert($adopt['event']['data']['label'] === 'Anna' && $adopt['event']['data']['owner'] === 3,
    'the adoption event carries who found it');
$adopted = [...$qEvents, $adopt['event']];
$afterAdopt = chess_class_replay_controls($adopted);
$assert($afterAdopt['main'] === ['e4', 'e5', 'd4', 'exd4'], 'adoption replaces the main line from the fork ply');
$assert(chess_class_ask_state($adopted) === null, 'adoption closes the question');
$nobody = null;
foreach ($afterAdopt['root']['children'] as $child) {
    if (($child['moves'][0] ?? '') === 'Nf3') $nobody = $child;
}
$assert($nobody !== null && ($nobody['label'] ?? '') === '',
    '第一次采纳时被顶掉的那截本来就是老师自己走的，没有名字可带');
$assert(($afterAdopt['adopted'][2]['label'] ?? '') === 'Anna'
    && ($afterAdopt['adopted'][2]['owner'] ?? null) === 3
    && ($afterAdopt['adopted'][2]['moves'] ?? []) === ['d4', 'exd4'],
    '采纳台账记下这个位置刚采纳的是谁的哪条线（只在重放里存在，不落库）');
$back = chess_class_control($adopt['class'], CHESS_EVT_PROMOTE,
    ['ply' => 2, 'san' => 'Nf3'], $adopted, 1, true);
$assert($back['err'] === null, 'adoption is reversible: the displaced line is still a branch');
$assert($back['class']['fen'] === $qa['fen'], 're-adoption puts the board back where it was');
$afterBack = chess_class_replay_controls([...$adopted, $back['event']]);
$assert($afterBack['main'] === ['e4', 'e5', 'Nf3'], 're-adoption puts the original main line back');
$Anna = null;
foreach ($afterBack['root']['children'] as $child) {
    if (($child['moves'][0] ?? '') === 'd4') $Anna = $child;
}
$assert($Anna !== null && ($Anna['label'] ?? '') === 'Anna' && ($Anna['owner'] ?? null) === 3,
    '换回去的时候，Anna 那条线带着她的名字退回支线 —— 不然老师认不出哪条是刚才的正解');
$assert(!isset($afterBack['adopted'][2]), '无名的一截被采纳回去，台账把这个位置腾出来');
$again = chess_class_control($back['class'], CHESS_EVT_PROMOTE,
    ['ply' => 2, 'san' => 'd4'], [...$adopted, $back['event']], 1, true);
$assert($again['err'] === null, 'the named branch that went back can be adopted again');
$twice = chess_class_replay_controls([...$adopted, $back['event'], $again['event']]);
$Nf3 = null;
foreach ($twice['root']['children'] as $child) {
    if (($child['moves'][0] ?? '') === 'Nf3') $Nf3 = $child;
}
$assert($Nf3 !== null && ($Nf3['label'] ?? '') === '',
    '名字只跟着它自己那条线：换回 Anna 时，Nf3 那截还是无名');
// 悔棋退到采纳点之前，那一条台账跟着作废：它记的已经不是棋盘上这条线了。
$ledgered = [...$adopted, $back['event'], $again['event']];
$step = chess_class_control($again['class'], CHESS_EVT_UNDO, [], $ledgered, 1, true);
$assert($step['err'] === null, 'undo steps back off the adopted line');
$ledgered[] = $step['event'];
$step = chess_class_control($step['class'], CHESS_EVT_UNDO, [], $ledgered, 1, true);
$assert($step['err'] === null, 'undo steps back a second time');
$ledgered[] = $step['event'];
$prunedLedger = chess_class_replay_controls($ledgered);
$assert($prunedLedger['main'] === ['e4', 'e5'], 'two undos land before the adopted fork');
$assert(!isset($prunedLedger['adopted'][2]), 'the ledger entry retires with the moves it described');
$restart = chess_class_control($adopt['class'], CHESS_EVT_RESET, [], $adopted, 1, true);
$assert($restart['err'] === null, 'the teacher can start a new game right after an adoption');
$clearedLedger = chess_class_replay_controls([...$adopted, $restart['event']]);
$assert($clearedLedger['main'] === [] && $clearedLedger['adopted'] === [],
    'a new game retires every adoption record');
foreach ([
    ['unknown', ['ply' => 2, 'san' => 'Rh5']],
    ['wrong-ply', ['ply' => 99, 'san' => 'd4']],
    ['mainline-move', ['ply' => 0, 'san' => 'e4']],
] as [$label, $badData]) {
    $refused = chess_class_control($adopt['class'], CHESS_EVT_PROMOTE, $badData, $qEvents, 1, true);
    $assert($refused['err'] === 'bad_promote', "adoption refused: {$label}");
}
$assert(chess_class_control($qa, CHESS_EVT_PROMOTE, ['ply' => 2, 'san' => 'd4'], $qEvents, 2, false)['err']
    === 'no_permission', 'students cannot adopt a line');

// 提问的作用域：主线一动、悔棋、新局，问题就作废；分支和画笔不算。
foreach ([
    ['move', chess_class_move($qa, 'd4', 1, true)['event'], null],
    ['undo', $undone['event'] ?? null, null],
    ['reset', chess_class_control($qa, CHESS_EVT_RESET, [], $qEvents, 1, true)['event'], null],
    ['annotation', ['type' => CHESS_EVT_ANNOTATION, 'data' => [], 'seq' => 9, 'actor_id' => 1], 'live'],
    ['branch', ['type' => CHESS_EVT_BRANCH, 'data' => ['path' => [], 'ply' => 2, 'san' => 'Nc3'], 'seq' => 10, 'actor_id' => 1], 'live'],
    ['hand', ['type' => CHESS_EVT_HAND, 'data' => ['player_id' => 2, 'status' => 'raised'], 'seq' => 11, 'actor_id' => 2], 'live'],
] as [$label, $event, $want]) {
    if ($event === null) continue;
    $state = chess_class_ask_state([...$qEvents, $event]);
    if ($want === 'live') {
        $assert(is_array($state), "ask survives a {$label} event");
    } else {
        $assert($state === null, "ask is void once there is a {$label} event");
    }
}

/* ==========================================================================
 * 11. 出勤：多次进出累计，开放场次只给当前成员计时
 * ======================================================================== */
$now = strtotime('2026-11-30 12:00:00');
$attendance = chess_class_attendance_summarize([
    ['player_id' => 2, 'nickname' => 'Alice', 'joined_at' => '2026-11-30 09:00:00',
     'left_at' => '2026-11-30 09:30:00', 'is_member' => 0, 'class_open' => 1],
    ['player_id' => 2, 'nickname' => 'Alice', 'joined_at' => '2026-11-30 10:00:00',
     'left_at' => null, 'is_member' => 1, 'class_open' => 1],
    ['player_id' => 3, 'nickname' => 'Bob', 'joined_at' => '2026-11-30 09:10:00',
     'left_at' => '2026-11-30 09:20:00', 'is_member' => 0, 'class_open' => 1],
], $now);
$assert(count($attendance) === 2, 'attendance: one row per student');
$assert($attendance[0]['player_id'] === 2 && $attendance[0]['online'] === true, 'attendance: online first');
$assert($attendance[0]['sessions'] === 2, 'attendance: repeat visits count separately');
$assert($attendance[0]['total_seconds'] === 9000, 'attendance: closed and open visits are totaled');
$assert($attendance[0]['first_join_at'] === strtotime('2026-11-30 09:00:00'), 'attendance: first join');
$assert($attendance[0]['last_join_at'] === strtotime('2026-11-30 10:00:00'), 'attendance: latest join');
$assert($attendance[0]['last_left_at'] === strtotime('2026-11-30 09:30:00'), 'attendance: latest leave');
$assert($attendance[0]['current_session_started_at'] === strtotime('2026-11-30 10:00:00'), 'attendance: current visit');
$assert($attendance[1]['online'] === false, 'attendance: departed student is offline');
$stale = chess_class_attendance_summarize([
    ['player_id' => 4, 'nickname' => 'Stale', 'joined_at' => '2026-11-30 08:00:00',
     'left_at' => null, 'is_member' => 0, 'class_open' => 1],
], $now)[0];
$assert($stale['online'] === false && $stale['total_seconds'] === 0, 'attendance: orphan visit does not invent duration');
$closed = chess_class_attendance_summarize([
    ['player_id' => 4, 'nickname' => 'Closed', 'joined_at' => '2026-11-30 08:00:00',
     'left_at' => null, 'is_member' => 1, 'class_open' => 0],
], $now)[0];
$assert($closed['online'] === false && $closed['total_seconds'] === 0, 'attendance: closed class stops current visit');
$assert(chess_class_attendance_summarize([], $now) === [], 'attendance: old classes have no invented rows');
$assert(chess_class_attendance_summarize([
    ['player_id' => 5, 'nickname' => 'Bad', 'joined_at' => 'not-a-date', 'left_at' => null],
], $now) === [], 'attendance: malformed rows are ignored');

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
echo "\nAGREES: the class rules layer passes all tests\n";
exit(0);
