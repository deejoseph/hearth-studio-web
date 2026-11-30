<?php
/**
 * 课堂模式的规则层：一行课堂进来，更新后的一行出去——不碰数据库、不碰会话。
 *
 * 和 chess_room_core.php 的区别：
 * - 课堂没有计时器、没有胜负判定
 * - 成员模型是 1 老师 + N 学生（多对多），不是固定两个座位
 * - 事件类型不只是走子，还有标注（箭头/高亮）、举手、批准
 *
 * 走法合法性仍然交给 chess_engine.php，裁判只有一套标准。
 *
 * 禁止直接 URL 访问（同目录 .htaccess 已 FilesMatch 拒绝）。
 */

require_once __DIR__ . '/chess_engine.php';

/** 课堂码：4 位数字，好念好记（"请大家输入 3-8-4-7"）。 */
const CHESS_CLASS_CODE_LENGTH = 4;

const CHESS_CLASS_OPEN = 'open';
const CHESS_CLASS_CLOSED = 'closed';

/** 成员角色。 */
const CHESS_CLASS_TEACHER = 'teacher';
const CHESS_CLASS_STUDENT = 'student';

/** 举手状态。 */
const CHESS_HAND_NONE = 'none';
const CHESS_HAND_RAISED = 'raised';
const CHESS_HAND_APPROVED = 'approved';

/** 事件类型。 */
const CHESS_EVT_MOVE = 'move';
const CHESS_EVT_ANNOTATION = 'annotation';
const CHESS_EVT_HAND = 'hand';
const CHESS_EVT_APPROVE = 'approve';
const CHESS_EVT_BRANCH = 'branch';
const CHESS_EVT_UNDO = 'undo';
const CHESS_EVT_RESET = 'reset';
/** 老师摆好局面后点【提问】：学生接下来的答案都挂在 ask.ply 这个分歧点上。 */
const CHESS_EVT_ASK = 'ask';
/** 老师把某条实名支线采纳为主线。 */
const CHESS_EVT_PROMOTE = 'promote';

/**
 * 生成 4 位数字课堂码。用 random_int 逐位取，不能用 rand() 拼接——
 * 这码是全班学生进课堂的唯一入口，不能有可预测的分布。
 */
function chess_class_code() {
    $code = '';
    for ($i = 0; $i < CHESS_CLASS_CODE_LENGTH; $i++) {
        $code .= (string) random_int(0, 9);
    }
    return $code;
}

/**
 * 把用户输入的课堂码收正：去空格、只留数字、要求恰好 4 位。
 * 不合格返回 ''，调用方据此回 bad_class_code。
 */
function chess_class_norm_code($value) {
    $code = preg_replace('/\s+/', '', (string) ($value ?? ''));
    if (strlen($code) !== CHESS_CLASS_CODE_LENGTH) {
        return '';
    }
    if (!ctype_digit($code)) {
        return '';
    }
    return $code;
}

/**
 * 新建课堂：老师创建，初始 FEN 是标准起始局面。
 * 返回 ['err' => null, 'class' => [...]] 或 ['err' => '...', 'class' => null]。
 */
function chess_class_new($teacherId) {
    $code = chess_class_code();
    return [
        'err' => null,
        'class' => [
            'code' => $code,
            'teacher_id' => $teacherId,
            'fen' => 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
            'status' => CHESS_CLASS_OPEN,
            'seq' => 0,
        ],
    ];
}

/**
 * 走一步。验证合法性、更新 FEN、返回新事件。
 * $canMove 是调用方根据角色+举手状态判定的权限布尔值。
 */
function chess_class_move(array $class, $san, $actorId, $canMove) {
    if ($class['status'] !== CHESS_CLASS_OPEN) {
        return ['err' => 'class_closed', 'class' => $class, 'event' => null];
    }
    if (!$canMove) {
        return ['err' => 'no_permission', 'class' => $class, 'event' => null];
    }
    $pos = chess_engine_parse_fen($class['fen']);
    if ($pos === null) {
        return ['err' => 'server', 'class' => $class, 'event' => null];
    }
    $move = chess_engine_from_san($pos, $san);
    if ($move === null) {
        return ['err' => 'illegal_move', 'class' => $class, 'event' => null];
    }
    $next = chess_engine_move($pos, $move);
    $class['fen'] = chess_engine_to_fen($next);
    $class['seq']++;
    $event = [
        'seq' => $class['seq'],
        'type' => CHESS_EVT_MOVE,
        'data' => [
            'san' => chess_engine_to_san($pos, $move, chess_engine_legal_moves($pos)),
            'fen_after' => $class['fen'],
            'turn' => $next['turn'],
        ],
        'actor_id' => $actorId,
    ];
    return ['err' => null, 'class' => $class, 'event' => $event];
}

/** 按码点量长度：共享主机不一定编了 mbstring，退路照样按 UTF-8 码点数。 */
function chess_class_len($text) {
    if (function_exists('mb_strlen')) {
        return mb_strlen($text, 'UTF-8');
    }
    $chars = preg_split('//u', $text, -1, PREG_SPLIT_NO_EMPTY);
    return $chars === false ? 0 : count($chars);
}

/**
 * 支线署名用的是昵称，来自 players 表，不是这里的输入边界，但会被原样塞进棋谱和 PGN，
 * 所以照样收正一次：去控制字符、压空白、限长。清不完就干脆不留名。
 */
function chess_class_branch_label($nickname) {
    $text = (string) ($nickname ?? '');
    $clean = preg_replace('/[\x00-\x1F\x7F]/u', ' ', $text);
    if ($clean === null) {
        $clean = preg_replace('/[\x00-\x1F\x7F]/', ' ', $text);
    }
    $collapsed = preg_replace('/[\s\x{3000}\x{A0}]+/u', ' ', (string) $clean);
    $label = trim((string) ($collapsed ?? ''));
    if ($label === '' || chess_class_len($label) > 24) return '';
    return $label;
}

/**
 * 当前生效的提问：老师最后一次的 ask，且从那次之后主线没被动过。
 * 走子 / 悔棋 / 采纳 / 新局都会让问题失去意义（分歧点已经不是那个局面），
 * 分支、标注、举手都不影响。
 */
function chess_class_ask_state(array $events) {
    $ask = null;
    foreach ($events as $event) {
        if ($event['type'] === CHESS_EVT_ASK) {
            $data = is_array($event['data'] ?? null) ? $event['data'] : [];
            $fen = (string) ($data['fen'] ?? '');
            $ply = $data['ply'] ?? null;
            $ask = (is_int($ply) && $ply >= 0 && $fen !== '') ? ['ply' => $ply, 'fen' => $fen] : null;
        } elseif (in_array($event['type'],
            [CHESS_EVT_MOVE, CHESS_EVT_UNDO, CHESS_EVT_RESET, CHESS_EVT_PROMOTE], true)) {
            $ask = null;
        }
    }
    return $ask;
}

/**
 * 学生交答案：只在提问的分歧点上另起一条实名支线，主线和全班棋盘都不动。
 * 判定用的是提问那一刻的局面，不是 $class['fen']——老师此刻可能正在别的变着里拆解，
 * 两边不该互相影响。
 */
function chess_class_answer(array $class, $san, $actorId, ?array $ask, $canAnswer, $nickname = '') {
    if ($class['status'] !== CHESS_CLASS_OPEN) {
        return ['err' => 'class_closed', 'class' => $class, 'event' => null];
    }
    if ($ask === null) {
        return ['err' => 'no_ask', 'class' => $class, 'event' => null];
    }
    if (!$canAnswer) {
        return ['err' => 'no_permission', 'class' => $class, 'event' => null];
    }
    $pos = chess_engine_parse_fen($ask['fen']);
    if ($pos === null) {
        return ['err' => 'server', 'class' => $class, 'event' => null];
    }
    $move = chess_engine_from_san($pos, $san);
    if ($move === null) {
        return ['err' => 'illegal_move', 'class' => $class, 'event' => null];
    }
    $class['seq']++;
    $event = [
        'seq' => $class['seq'],
        'type' => CHESS_EVT_BRANCH,
        'data' => [
            'path' => [],
            'ply' => $ask['ply'],
            'san' => chess_engine_to_san($pos, $move, chess_engine_legal_moves($pos)),
            'named' => true,
            'label' => chess_class_branch_label($nickname),
            'owner' => $actorId,
        ],
        'actor_id' => $actorId,
    ];
    return ['err' => null, 'class' => $class, 'event' => $event];
}

/** 一条 SAN 序列对应的每个局面（含起点），下标 = 走完几手后的局面。 */
function chess_class_line_positions($startFen, array $main) {
    $positions = [$startFen];
    $pos = chess_engine_parse_fen($startFen);
    if ($pos === null) return $positions;
    foreach ($main as $san) {
        $move = chess_engine_from_san($pos, $san);
        if ($move === null) break;
        $pos = chess_engine_move($pos, $move);
        $positions[] = chess_engine_to_fen($pos);
    }
    return $positions;
}

function chess_class_branch_node(array $root, array $path) {
    $node = null;
    foreach ($path as $index) {
        if (!is_int($index) || $index < 0 || !isset($root['children'][$index])) return null;
        $node = $root['children'][$index];
        $root = $node;
    }
    return $node;
}

function chess_class_branch_slot(array $main, array $root, array $path, $ply) {
    if (!is_array($path) || count($path) > 32 || !is_int($ply) || $ply < 0) return null;
    if (!$path) return $ply <= count($main) ? ['owner' => false, 'line' => $main, 'index' => $ply] : null;
    $node = chess_class_branch_node($root, $path);
    if ($node === null) return null;
    if ($ply === 0) {
        $parentPath = array_slice($path, 0, -1);
        $line = $parentPath ? chess_class_branch_node($root, $parentPath)['moves'] : $main;
        return ['owner' => false, 'line' => $line, 'index' => $node['branchIndex'], 'parent' => $parentPath];
    }
    if ($ply > count($node['moves'])) return null;
    return ['owner' => true, 'line' => $node['moves'], 'index' => $ply];
}

function chess_class_branch_repeats(array $main, array $root, array $path, $ply, $san) {
    $slot = chess_class_branch_slot($main, $root, $path, $ply);
    if (!$slot) return false;
    if ($path && $ply === 0) {
        $node = chess_class_branch_node($root, $path);
        return $node && ($node['moves'][0] ?? null) === $san;
    }
    return $slot['index'] < count($slot['line']) && $slot['line'][$slot['index']] === $san;
}

function chess_class_branch_position($startFen, array $main, array $root, array $path, $ply) {
    $slot = chess_class_branch_slot($main, $root, $path, $ply);
    if (!$slot) return null;
    if (!$path) {
        $ownerPath = [];
        $index = $ply;
    } else {
        $node = chess_class_branch_node($root, $path);
        $ownerPath = $ply === 0 ? array_slice($path, 0, -1) : $path;
        $index = $ply === 0 ? $node['branchIndex'] : $ply;
    }
    $mainLength = $ownerPath ? chess_class_branch_node($root, [$ownerPath[0]])['branchIndex'] : $index;
    $line = array_slice($main, 0, $mainLength);
    foreach ($ownerPath as $i => $unused) {
        $ancestor = chess_class_branch_node($root, array_slice($ownerPath, 0, $i + 1));
        $moves = $i === count($ownerPath) - 1 ? array_slice($ancestor['moves'], 0, $index) : $ancestor['moves'];
        $line = array_merge($line, $moves);
    }
    $pos = chess_engine_parse_fen($startFen);
    if ($pos === null) return null;
    foreach ($line as $san) {
        $move = chess_engine_from_san($pos, $san);
        if ($move === null) return null;
        $pos = chess_engine_move($pos, $move);
    }
    return $pos;
}

function chess_class_branch_map_node(array $node, array $path, callable $change) {
    if (!$path) return $change($node);
    $index = $path[0];
    $node['children'][$index] = chess_class_branch_map_node($node['children'][$index], array_slice($path, 1), $change);
    return $node;
}

/** 给支线挂署名：第一个人是 owner，交出同样答案的人并进 label，不另开一条重复线。 */
function chess_class_branch_credit(array $node, $label, $owner = null) {
    if ($owner !== null && empty($node['owner'])) $node['owner'] = $owner;
    $name = trim((string) ($label ?? ''));
    if ($name === '') return $node;
    $names = $node['label'] ?? '';
    $list = $names === '' ? [] : explode('、', $names);
    if (!in_array($name, $list, true)) $list[] = $name;
    $node['label'] = implode('、', array_slice($list, 0, 8));
    return $node;
}

function chess_class_branch_record(array $main, array $root, array $path, $ply, $san, $named = false, $label = null, $owner = null) {
    $slot = chess_class_branch_slot($main, $root, $path, $ply);
    if (!$slot || $slot['index'] > count($slot['line'])) return ['main' => $main, 'root' => $root];
    // 学生的答案（实名支线）永远另起一条线：主线是全班共用的棋谱，
    // 谁答什么都往主线上写就会互相踩，也就没有"轮番演示"可言。
    if ($named && !$path) {
        foreach ($root['children'] as $i => $child) {
            if (($child['branchIndex'] ?? null) !== $slot['index']) continue;
            if (($child['moves'][0] ?? null) !== $san) continue;
            $root['children'][$i] = chess_class_branch_credit($child, $label, $owner);
            return ['main' => $main, 'root' => $root];
        }
        $root['children'][] = chess_class_branch_credit(
            ['branchIndex' => $slot['index'], 'moves' => [$san], 'children' => []], $label, $owner);
        return ['main' => $main, 'root' => $root];
    }
    if ($slot['index'] < count($slot['line']) && $slot['line'][$slot['index']] === $san) {
        return ['main' => $main, 'root' => $root];
    }
    $node = ['branchIndex' => $slot['index'], 'moves' => [$san], 'children' => []];
    if ($slot['index'] < count($slot['line'])) {
        $ownerPath = isset($slot['parent']) ? $slot['parent'] : $path;
        if (!$ownerPath) {
            $root['children'][] = $node;
        } else {
            $root = chess_class_branch_map_node($root, $ownerPath,
                static fn (array $holder) => array_merge($holder, ['children' => [...$holder['children'], $node]]));
        }
    } elseif (!$path) {
        $main[] = $san;
    } else {
        $root = chess_class_branch_map_node($root, $path,
            static fn (array $holder) => array_merge($holder, ['moves' => [...$holder['moves'], $san]]));
    }
    return ['main' => $main, 'root' => $root];
}

/**
 * 两条线从同一个位置数下来，走法是不是一致的。
 * 只看重叠的那一段：采纳之后老师又往下讲了几手，被顶回来的还是那条线。
 */
function chess_class_lines_agree(array $a, array $b) {
    $limit = min(count($a), count($b));
    if ($limit === 0) return false;
    for ($i = 0; $i < $limit; $i++) {
        if ($a[$i] !== $b[$i]) return false;
    }
    return true;
}

/**
 * 把一条顶层支线接进主线。定位靠"分歧点 + 首手"而不是数组下标——
 * 下标会随事件顺序变，老师和学生各自重放时未必数到同一个 i，写错就会采纳到别人的线。
 * 被替换掉的那段原主线整段降为支线保留，所以采纳是可逆的：再 promote 那条就退回去。
 *
 * $adopted 是一张台账：分歧点 -> 上次在这个位置采纳的是谁的哪条线。它只在重放事件流
 * 的过程中有意义（事件顺序定死，重放多少次都一样），不落库。降级时先读后写，
 * 所以"采纳 A 再采纳 B"会把 A 的名字接到被顶回来的那条线上 —— 名字丢了，老师就
 * 认不出哪条是刚才的正解，反悔也没有入口。
 *
 * @return null|array{main: string[], root: array, adopted: array}
 */
function chess_class_branch_promote(array $main, array $root, $ply, $san, array $adopted) {
    if (!is_int($ply) || $ply < 0 || $ply > count($main) || !is_string($san) || $san === '') return null;
    $found = null;
    foreach ($root['children'] as $index => $child) {
        if (($child['branchIndex'] ?? null) === $ply && ($child['moves'][0] ?? null) === $san) {
            $found = $index;
            break;
        }
    }
    if ($found === null) return null;
    $node = $root['children'][$found];
    array_splice($root['children'], $found, 1);
    $old = array_slice($main, $ply);
    $main = array_merge(array_slice($main, 0, $ply), $node['moves']);
    $shared = 0;
    $limit = min(count($old), count($node['moves']));
    while ($shared < $limit && $old[$shared] === $node['moves'][$shared]) $shared++;
    $tail = array_slice($old, $shared);
    if ($tail) {
        $start = $ply + $shared;
        $branch = ['branchIndex' => $start, 'moves' => $tail, 'children' => []];
        $prior = $adopted[$start] ?? null;
        if ($prior !== null && chess_class_lines_agree($tail, $prior['moves'])) {
            $branch = chess_class_branch_credit($branch, $prior['label'], $prior['owner']);
        }
        $root['children'][] = $branch;
    }
    // 记下这一次采纳（无名＝把原来那一截换回去，等于这个位置没有署名正解）。
    $label = trim((string) ($node['label'] ?? ''));
    if ($label === '') {
        unset($adopted[$ply]);
    } else {
        $adopted[$ply] = ['moves' => $node['moves'], 'label' => $label, 'owner' => $node['owner'] ?? null];
    }
    // 演示线上挂着的子变化跟着挪进主线，偏移一个分歧点；再往下的相对自己那条线，不用动。
    foreach ($node['children'] ?? [] as $child) {
        $child['branchIndex'] = $ply + (int) ($child['branchIndex'] ?? 0);
        $root['children'][] = $child;
    }
    return ['main' => $main, 'root' => $root, 'adopted' => $adopted];
}

function chess_class_replay_controls(array $events) {
    $main = [];
    $positions = [CHESS_ENGINE_START_FEN];
    $root = ['children' => []];
    $adopted = [];
    foreach ($events as $event) {
        $data = is_array($event['data'] ?? null) ? $event['data'] : [];
        if ($event['type'] === CHESS_EVT_RESET) {
            $main = [];
            $positions = [CHESS_ENGINE_START_FEN];
            $root = ['children' => []];
            $adopted = [];
        } elseif ($event['type'] === CHESS_EVT_MOVE) {
            $pos = chess_engine_parse_fen($positions[count($positions) - 1]);
            $move = $pos ? chess_engine_from_san($pos, (string) ($data['san'] ?? '')) : null;
            if (!$move) return ['err' => 'server'];
            $main[] = chess_engine_to_san($pos, $move, chess_engine_legal_moves($pos));
            $positions[] = chess_engine_to_fen(chess_engine_move($pos, $move));
        } elseif ($event['type'] === CHESS_EVT_UNDO) {
            if (!$main || end($main) !== ($data['san'] ?? null)) return ['err' => 'server'];
            $san = array_pop($main);
            array_pop($positions);
            $ply = count($main);
            $root['children'] = array_values(array_filter($root['children'],
                static fn (array $child) => $child['branchIndex'] <= $ply));
            foreach (array_keys($adopted) as $at) {
                if ($at >= $ply) unset($adopted[$at]);
            }
            $known = false;
            foreach ($root['children'] as $child) {
                if ($child['branchIndex'] === $ply && $child['moves'][0] === $san) {
                    $known = true;
                    break;
                }
            }
            if (!$known) {
                $root['children'][] = ['branchIndex' => $ply, 'moves' => [$san], 'children' => []];
            }
        } elseif ($event['type'] === CHESS_EVT_BRANCH) {
            $path = $data['path'] ?? [];
            $ply = $data['ply'] ?? null;
            if (chess_class_branch_repeats($main, $root, $path, $ply, $data['san'] ?? null)) {
                continue;
            }
            $pos = chess_class_branch_position(CHESS_ENGINE_START_FEN, $main, $root, $path, $ply);
            $move = $pos ? chess_engine_from_san($pos, (string) ($data['san'] ?? '')) : null;
            if (!$move) return ['err' => 'bad_branch'];
            $san = chess_engine_to_san($pos, $move, chess_engine_legal_moves($pos));
            $recorded = chess_class_branch_record($main, $root, $path, $ply, $san,
                !empty($data['named']), $data['label'] ?? null, $data['owner'] ?? null);
            $main = $recorded['main'];
            $root = $recorded['root'];
        } elseif ($event['type'] === CHESS_EVT_PROMOTE) {
            $recorded = chess_class_branch_promote($main, $root, $data['ply'] ?? null, $data['san'] ?? null, $adopted);
            if (!$recorded) return ['err' => 'bad_promote'];
            $main = $recorded['main'];
            $root = $recorded['root'];
            $adopted = $recorded['adopted'];
            $positions = chess_class_line_positions(CHESS_ENGINE_START_FEN, $main);
        }
    }
    return ['err' => null, 'main' => $main, 'positions' => $positions, 'root' => $root, 'adopted' => $adopted];
}

/** 老师的课堂控制：分支只记事件，悔棋回退主线，新局清空全班记录。 */
function chess_class_control(array $class, $action, array $data, array $events, $actorId, $isTeacher) {
    if ($class['status'] !== CHESS_CLASS_OPEN) {
        return ['err' => 'class_closed', 'class' => $class, 'event' => null];
    }
    if (!$isTeacher) {
        return ['err' => 'no_permission', 'class' => $class, 'event' => null];
    }
    if ($action === CHESS_EVT_RESET) {
        $class['fen'] = CHESS_ENGINE_START_FEN;
        $class['seq']++;
        return ['err' => null, 'class' => $class, 'event' => [
            'seq' => $class['seq'], 'type' => CHESS_EVT_RESET,
            'data' => ['fen_after' => $class['fen']], 'actor_id' => $actorId,
        ]];
    }
    $history = chess_class_replay_controls($events);
    if ($history['err'] !== null) {
        return ['err' => $history['err'], 'class' => $class, 'event' => null];
    }
    if ($action === CHESS_EVT_UNDO) {
        if (!$history['main']) {
            return ['err' => 'nothing_to_undo', 'class' => $class, 'event' => null];
        }
        $san = end($history['main']);
        $class['fen'] = $history['positions'][count($history['positions']) - 2];
        $class['seq']++;
        $parts = explode(' ', $class['fen']);
        return ['err' => null, 'class' => $class, 'event' => [
            'seq' => $class['seq'], 'type' => CHESS_EVT_UNDO,
            'data' => ['san' => $san, 'fen_after' => $class['fen'], 'turn' => $parts[1]],
            'actor_id' => $actorId,
        ]];
    }
    if ($action === CHESS_EVT_ASK) {
        $positions = chess_class_line_positions(CHESS_ENGINE_START_FEN, $history['main']);
        $ply = $data['ply'] ?? count($history['main']);
        if (!is_int($ply) || $ply < 0 || $ply >= count($positions)) {
            return ['err' => 'bad_ask', 'class' => $class, 'event' => null];
        }
        $class['seq']++;
        return ['err' => null, 'class' => $class, 'event' => [
            'seq' => $class['seq'], 'type' => CHESS_EVT_ASK,
            'data' => ['ply' => $ply, 'fen' => $positions[$ply]], 'actor_id' => $actorId,
        ]];
    }
    if ($action === CHESS_EVT_PROMOTE) {
        $san = trim((string) ($data['san'] ?? ''));
        $ply = $data['ply'] ?? null;
        $target = null;
        foreach ($history['root']['children'] as $child) {
            if (($child['branchIndex'] ?? null) === $ply && ($child['moves'][0] ?? null) === $san) {
                $target = $child;
                break;
            }
        }
        if ($target === null) {
            return ['err' => 'bad_promote', 'class' => $class, 'event' => null];
        }
        $recorded = chess_class_branch_promote($history['main'], $history['root'], $ply, $san, $history['adopted']);
        if (!$recorded) {
            return ['err' => 'bad_promote', 'class' => $class, 'event' => null];
        }
        $positions = chess_class_line_positions(CHESS_ENGINE_START_FEN, $recorded['main']);
        if (count($positions) !== count($recorded['main']) + 1) {
            return ['err' => 'bad_promote', 'class' => $class, 'event' => null];
        }
        $class['fen'] = $positions[count($positions) - 1];
        $class['seq']++;
        return ['err' => null, 'class' => $class, 'event' => [
            'seq' => $class['seq'], 'type' => CHESS_EVT_PROMOTE,
            'data' => ['ply' => $ply, 'san' => $san,
                'label' => $target['label'] ?? '', 'owner' => $target['owner'] ?? null,
                'fen_after' => $class['fen']],
            'actor_id' => $actorId,
        ]];
    }
    if ($action !== CHESS_EVT_BRANCH) {
        return ['err' => 'bad_action', 'class' => $class, 'event' => null];
    }
    $path = $data['path'] ?? [];
    $ply = $data['ply'] ?? null;
    if (!is_array($path)) {
        return ['err' => 'bad_branch', 'class' => $class, 'event' => null];
    }
    $san = trim((string) ($data['san'] ?? ''));
    if ($san === '' || strlen($san) > 16) {
        return ['err' => 'bad_branch', 'class' => $class, 'event' => null];
    }
    $slot = chess_class_branch_slot($history['main'], $history['root'], $path, $ply);
    if (!$slot) {
        return ['err' => 'bad_branch', 'class' => $class, 'event' => null];
    }
    if (chess_class_branch_repeats($history['main'], $history['root'], $path, $ply, $san)) {
        $class['seq']++;
        return ['err' => null, 'class' => $class, 'event' => [
            'seq' => $class['seq'], 'type' => CHESS_EVT_BRANCH,
            'data' => ['path' => array_values($path), 'ply' => $ply, 'san' => $san], 'actor_id' => $actorId,
        ]];
    }
    $pos = chess_class_branch_position(CHESS_ENGINE_START_FEN, $history['main'], $history['root'], $path, $ply);
    $move = $pos ? chess_engine_from_san($pos, $san) : null;
    if ((!$path && $ply >= count($history['main'])) || !$move) {
        return ['err' => 'bad_branch', 'class' => $class, 'event' => null];
    }
    $class['seq']++;
    return ['err' => null, 'class' => $class, 'event' => [
        'seq' => $class['seq'], 'type' => CHESS_EVT_BRANCH,
        'data' => ['path' => array_values($path), 'ply' => $ply,
            'san' => chess_engine_to_san($pos, $move, chess_engine_legal_moves($pos))],
        'actor_id' => $actorId,
    ]];
}

/**
 * 广播标注（箭头/高亮）。老师在棋盘上画的东西同步给学生。
 * $annotations 是 JSON 数组 [{type:'square'|'arrow', square/from/to, color}]。
 */
function chess_class_annotate(array $class, $annotations, $actorId, $isTeacher) {
    if ($class['status'] !== CHESS_CLASS_OPEN) {
        return ['err' => 'class_closed', 'class' => $class, 'event' => null];
    }
    if (!$isTeacher) {
        return ['err' => 'no_permission', 'class' => $class, 'event' => null];
    }
    $class['seq']++;
    $event = [
        'seq' => $class['seq'],
        'type' => CHESS_EVT_ANNOTATION,
        'data' => [
            'annotations' => array_values($annotations),
            'fen' => $class['fen'],
        ],
        'actor_id' => $actorId,
    ];
    return ['err' => null, 'class' => $class, 'event' => $event];
}

/**
 * 学生举手或放下手。
 */
function chess_class_hand(array $class, $playerId, $action, $currentHandStatus) {
    if ($class['status'] !== CHESS_CLASS_OPEN) {
        return ['err' => 'class_closed', 'class' => $class, 'event' => null];
    }
    if ($action === 'raise') {
        if ($currentHandStatus === CHESS_HAND_APPROVED) {
            return ['err' => 'already_approved', 'class' => $class, 'event' => null];
        }
        $newStatus = CHESS_HAND_RAISED;
    } elseif ($action === 'lower') {
        $newStatus = CHESS_HAND_NONE;
    } else {
        return ['err' => 'bad_action', 'class' => $class, 'event' => null];
    }
    $class['seq']++;
    $event = [
        'seq' => $class['seq'],
        'type' => CHESS_EVT_HAND,
        'data' => [
            'player_id' => $playerId,
            'status' => $newStatus,
        ],
        'actor_id' => $playerId,
    ];
    return ['err' => null, 'class' => $class, 'event' => $event, 'hand_status' => $newStatus];
}

/**
 * 老师批准或收回学生的走子权限。
 */
function chess_class_approve(array $class, $targetPlayerId, $approve, $isTeacher) {
    if ($class['status'] !== CHESS_CLASS_OPEN) {
        return ['err' => 'class_closed', 'class' => $class, 'event' => null];
    }
    if (!$isTeacher) {
        return ['err' => 'no_permission', 'class' => $class, 'event' => null];
    }
    $newStatus = $approve ? CHESS_HAND_APPROVED : CHESS_HAND_NONE;
    $class['seq']++;
    $event = [
        'seq' => $class['seq'],
        'type' => CHESS_EVT_APPROVE,
        'data' => [
            'player_id' => $targetPlayerId,
            'status' => $newStatus,
        ],
        'actor_id' => $class['teacher_id'],
    ];
    return ['err' => null, 'class' => $class, 'event' => $event, 'hand_status' => $newStatus];
}

function chess_class_requires_hands(array $members) {
    $students = 0;
    foreach ($members as $member) {
        if (($member['role'] ?? null) === CHESS_CLASS_STUDENT) {
            $students++;
        }
    }
    return $students > 1;
}

/** 汇总逐次进出场；开放场次按传入的当前时间计时。 */
function chess_class_attendance_summarize(array $rows, $now) {
    $students = [];
    foreach ($rows as $row) {
        $playerId = (int) ($row['player_id'] ?? 0);
        $joined = strtotime((string) ($row['joined_at'] ?? ''));
        if ($playerId <= 0 || $joined === false) {
            continue;
        }
        if (!isset($students[$playerId])) {
            $students[$playerId] = [
                'player_id' => $playerId,
                'nickname' => (string) ($row['nickname'] ?? ''),
                'sessions' => 0,
                'total_seconds' => 0,
                'first_join_at' => $joined,
                'last_join_at' => $joined,
                'last_left_at' => null,
                'online' => false,
                'current_session_started_at' => null,
            ];
        }
        $student = &$students[$playerId];
        $student['sessions']++;
        $student['first_join_at'] = min($student['first_join_at'], $joined);
        $student['last_join_at'] = max($student['last_join_at'], $joined);
        $leftText = (string) ($row['left_at'] ?? '');
        $left = $leftText === '' ? null : strtotime($leftText);
        if ($left !== null) {
            $student['total_seconds'] += max(0, $left - $joined);
            $student['last_left_at'] = max($student['last_left_at'] ?? 0, $left);
        } else {
            $student['online'] = !empty($row['is_member']) && !empty($row['class_open']);
            if ($student['online']) {
                $student['total_seconds'] += max(0, (int) $now - $joined);
                $student['current_session_started_at'] = max(
                    $student['current_session_started_at'] ?? 0, $joined
                );
            }
        }
        unset($student);
    }
    $result = array_values($students);
    usort($result, static function (array $a, array $b) {
        if ($a['online'] !== $b['online']) return $a['online'] ? -1 : 1;
        $byLastJoin = $b['last_join_at'] <=> $a['last_join_at'];
        return $byLastJoin !== 0 ? $byLastJoin : $a['player_id'] <=> $b['player_id'];
    });
    return $result;
}

/**
 * 课堂公开状态（发给所有成员的 payload）。
 * $members 是 [{player_id, nickname, role, hand_status}] 数组。
 * $you 是当前请求者的角色信息。
 */
function chess_class_public(array $class, array $members, $youId, $teacherCanTeach = true) {
    $requiresHands = chess_class_requires_hands($members);
    $yourRole = null;
    $yourHand = CHESS_HAND_NONE;
    $canMove = false;
    foreach ($members as $m) {
        if ($m['player_id'] === $youId) {
            $yourRole = $m['role'];
            $yourHand = $m['hand_status'];
            $canMove = ($m['role'] === CHESS_CLASS_TEACHER && $teacherCanTeach)
                || ($m['role'] === CHESS_CLASS_STUDENT && (!$requiresHands
                    || $m['hand_status'] === CHESS_HAND_APPROVED));
            break;
        }
    }
    // 回合从 FEN 的第二段读，不是按字符下标数——子力位置那一段长短不一，
    // 写死下标只在全局第一手时碰巧对。
    $parts = explode(' ', trim($class['fen']));
    $turn = (($parts[1] ?? 'w') === 'b') ? 'b' : 'w';
    return [
        'code' => $class['code'],
        'status' => $class['status'],
        'fen' => $class['fen'],
        'turn' => $turn,
        'seq' => $class['seq'],
        'you' => [
            'role' => $yourRole,
            'hand' => $yourHand,
            'can_move' => $canMove,
        ],
        'members' => array_map(static function ($m) {
            return [
                'id' => $m['player_id'],
                'nickname' => $m['nickname'],
                'role' => $m['role'],
                'hand' => $m['hand_status'],
            ];
        }, $members),
    ];
}
