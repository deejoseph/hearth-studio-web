<?php
/**
 * 课堂课后作业的纯规则层：校验题单、按 FEN 重放、服务端判题、汇总进度。
 * 不碰数据库、不碰会话；走法合法性只认 chess_engine.php。
 *
 * 禁止直接 URL 访问（同目录 .htaccess 已 FilesMatch 拒绝）。
 */

require_once __DIR__ . '/chess_engine.php';

const CHESS_CLASS_HOMEWORK_MAX_PROBLEMS = 20;
const CHESS_CLASS_HOMEWORK_MAX_SOLUTION = 20;
const CHESS_CLASS_HOMEWORK_TITLE_MAX = 120;
const CHESS_CLASS_HOMEWORK_ID_MAX = 80;
const CHESS_CLASS_HOMEWORK_PROMPT_MAX = 2000;
const CHESS_CLASS_HOMEWORK_TAGS_MAX = 12;
const CHESS_CLASS_HOMEWORK_TAG_MAX = 30;
const CHESS_CLASS_HOMEWORK_FEN_MAX = 100;

// progress.solved 的最低位记录是否完成，高位记录下一手索引（0..20）。
// 这样仍保持约定的六个字段，却能让多步题在刷新前严格顺序作答。
const CHESS_CLASS_HOMEWORK_STATE_SOLVED = 1;
const CHESS_CLASS_HOMEWORK_STATE_MOVE_SHIFT = 1;

function chess_class_homework_state_solved($value) {
    return ((int) $value & CHESS_CLASS_HOMEWORK_STATE_SOLVED) === CHESS_CLASS_HOMEWORK_STATE_SOLVED;
}

function chess_class_homework_state_move($value) {
    return max(0, ((int) $value) >> CHESS_CLASS_HOMEWORK_STATE_MOVE_SHIFT);
}

function chess_class_homework_state_pack($solved, $moveIndex) {
    $moveIndex = max(0, min(CHESS_CLASS_HOMEWORK_MAX_SOLUTION, (int) $moveIndex));
    return ($solved ? CHESS_CLASS_HOMEWORK_STATE_SOLVED : 0)
        | ($moveIndex << CHESS_CLASS_HOMEWORK_STATE_MOVE_SHIFT);
}

function chess_class_homework_text_len($value) {
    if (function_exists('mb_strlen')) {
        return mb_strlen($value, 'UTF-8');
    }
    $chars = preg_split('//u', $value, -1, PREG_SPLIT_NO_EMPTY);
    return $chars === false ? 0 : count($chars);
}

/** 文本必须是合法 UTF-8，且不能夹带控制字符；prompt 允许换行和制表符。 */
function chess_class_homework_text_ok($value, $multiline = false) {
    if (!is_string($value) || preg_match('//u', $value) !== 1) {
        return false;
    }
    $controls = $multiline ? '/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/' : '/[\x00-\x1F\x7F]/';
    return preg_match($controls, $value) !== 1;
}

function chess_class_homework_uci_ok($value) {
    return is_string($value) && preg_match('/^[a-h][1-8][a-h][1-8][qrbn]?$/D', $value) === 1;
}

/** 引擎接受四至六个 FEN 字段；作业契约要求完整、标准的六字段 FEN。 */
function chess_class_homework_fen_ok($value) {
    if (!is_string($value) || strlen($value) > CHESS_CLASS_HOMEWORK_FEN_MAX) {
        return false;
    }
    $fields = preg_split('/\s+/', trim($value));
    if (!is_array($fields) || count($fields) !== 6) {
        return false;
    }
    foreach ([$fields[4], $fields[5]] as $counter) {
        if (preg_match('/^(?:0|[1-9][0-9]*)$/D', $counter) !== 1
            || (string) (int) $counter !== $counter) {
            return false;
        }
    }
    if ((int) $fields[5] < 1) {
        return false;
    }
    return chess_engine_parse_fen($value) !== null;
}

/** UCI -> 引擎走法；格式不合法或该局面下不能走都返回 null。 */
function chess_class_homework_uci_move(array $position, $uci) {
    if (!chess_class_homework_uci_ok($uci)) {
        return null;
    }
    $from = chess_engine_square_to_index(substr($uci, 0, 2));
    $to = chess_engine_square_to_index(substr($uci, 2, 2));
    $promotion = strlen($uci) === 5 ? $uci[4] : null;
    if ($from === null || $to === null) {
        return null;
    }
    foreach (chess_engine_legal_moves($position) as $move) {
        if ($move['from'] === $from && $move['to'] === $to && $move['promotion'] === $promotion) {
            return $move;
        }
    }
    return null;
}

/** 作业标题另外校验，方便端点和离线测试共用同一口径。 */
function chess_class_homework_title($input) {
    if (!is_string($input)) {
        return ['err' => 'bad_homework', 'title' => null];
    }
    $title = trim($input);
    if ($title === '' || !chess_class_homework_text_ok($title)
        || chess_class_homework_text_len($title) > CHESS_CLASS_HOMEWORK_TITLE_MAX) {
        return ['err' => 'bad_homework', 'title' => null];
    }
    return ['err' => null, 'title' => $title];
}

/**
 * 校验并收正题单。只接受白名单字段，输出也只保留白名单字段。
 * 返回 ['err'=>null,'problems'=>...] 或 ['err'=>'bad_homework','problems'=>null]。
 */
function chess_class_homework_problems($input) {
    $bad = static function () {
        return ['err' => 'bad_homework', 'problems' => null];
    };
    if (!is_array($input) || !array_is_list($input)
        || count($input) < 1 || count($input) > CHESS_CLASS_HOMEWORK_MAX_PROBLEMS) {
        return $bad();
    }

    $allowed = ['id', 'title', 'prompt', 'tags', 'difficulty', 'fen', 'solution'];
    $required = ['id', 'fen', 'solution'];
    $problems = [];
    $seenIds = [];
    foreach ($input as $problem) {
        if (!is_array($problem)) {
            return $bad();
        }
        foreach (array_keys($problem) as $key) {
            if (!in_array($key, $allowed, true)) {
                return $bad();
            }
        }
        foreach ($required as $key) {
            if (!array_key_exists($key, $problem)) {
                return $bad();
            }
        }

        if (!is_string($problem['id'])) {
            return $bad();
        }
        $id = trim($problem['id']);
        if ($id === '' || !chess_class_homework_text_ok($id)
            || chess_class_homework_text_len($id) > CHESS_CLASS_HOMEWORK_ID_MAX
            || isset($seenIds[$id])) {
            return $bad();
        }
        $seenIds[$id] = true;

        if (!is_string($problem['fen'])) {
            return $bad();
        }
        $fen = trim($problem['fen']);
        if ($fen === '' || !chess_class_homework_fen_ok($fen)) {
            return $bad();
        }

        if (!is_array($problem['solution']) || !array_is_list($problem['solution'])
            || count($problem['solution']) < 1
            || count($problem['solution']) > CHESS_CLASS_HOMEWORK_MAX_SOLUTION) {
            return $bad();
        }
        $solution = [];
        foreach ($problem['solution'] as $uci) {
            if (!chess_class_homework_uci_ok($uci)) {
                return $bad();
            }
            $solution[] = $uci;
        }

        $clean = ['id' => $id];
        foreach (['title', 'prompt'] as $key) {
            if (!array_key_exists($key, $problem)) {
                continue;
            }
            $value = $problem[$key];
            $max = $key === 'title' ? CHESS_CLASS_HOMEWORK_TITLE_MAX : CHESS_CLASS_HOMEWORK_PROMPT_MAX;
            if (!chess_class_homework_text_ok($value, $key === 'prompt')
                || chess_class_homework_text_len($value) > $max) {
                return $bad();
            }
            $clean[$key] = trim($value);
        }
        if (array_key_exists('tags', $problem)) {
            $tags = $problem['tags'];
            if (!is_array($tags) || !array_is_list($tags) || count($tags) > CHESS_CLASS_HOMEWORK_TAGS_MAX) {
                return $bad();
            }
            $cleanTags = [];
            foreach ($tags as $tag) {
                if (!is_string($tag)) {
                    return $bad();
                }
                $tag = trim($tag);
                if ($tag === '' || !chess_class_homework_text_ok($tag)
                    || chess_class_homework_text_len($tag) > CHESS_CLASS_HOMEWORK_TAG_MAX) {
                    return $bad();
                }
                $cleanTags[] = $tag;
            }
            $clean['tags'] = $cleanTags;
        }
        if (array_key_exists('difficulty', $problem)) {
            if (!is_int($problem['difficulty']) || $problem['difficulty'] < 0 || $problem['difficulty'] > 5000) {
                return $bad();
            }
            $clean['difficulty'] = $problem['difficulty'];
        }
        $clean['fen'] = $fen;
        $clean['solution'] = $solution;

        // 解法必须从题面 FEN 开始逐步合法；只验格式不够，伪合法走法也不能算。
        if (chess_class_homework_position($clean, count($solution)) === null) {
            return $bad();
        }
        $problems[] = $clean;
    }
    return ['err' => null, 'problems' => $problems];
}

/** 返回走到第 moveIndex 步之前的局面；moveIndex 可以等于解法长度。 */
function chess_class_homework_position($problem, $moveIndex) {
    if (!is_array($problem) || !is_string($problem['fen'] ?? null)
        || !chess_class_homework_fen_ok($problem['fen'])
        || !is_array($problem['solution'] ?? null) || !array_is_list($problem['solution'])
        || !is_int($moveIndex) || $moveIndex < 0 || $moveIndex > count($problem['solution'])) {
        return null;
    }
    $position = chess_engine_parse_fen($problem['fen']);
    if ($position === null) {
        return null;
    }
    for ($i = 0; $i < $moveIndex; $i++) {
        $move = chess_class_homework_uci_move($position, $problem['solution'][$i]);
        if ($move === null) {
            return null;
        }
        $position = chess_engine_move($position, $move);
    }
    return $position;
}

/** 服务端判题：提交的 UCI 必须既合法，又与当前步骤的标准答案完全一致。 */
function chess_class_homework_check($problem, $moveIndex, $uci) {
    if (!is_array($problem) || !is_array($problem['solution'] ?? null)
        || !is_int($moveIndex) || $moveIndex < 0 || $moveIndex >= count($problem['solution'])
        || !chess_class_homework_uci_ok($uci)) {
        return false;
    }
    $position = chess_class_homework_position($problem, $moveIndex);
    if ($position === null || chess_class_homework_uci_move($position, $uci) === null) {
        return false;
    }
    return $uci === $problem['solution'][$moveIndex];
}

/** 把数据库行收成前端进度契约，并按题号排序；不泄露 homework_id/player_id。 */
function chess_class_homework_progress(array $rows) {
    $progress = [];
    foreach ($rows as $row) {
        if (!is_array($row) || !isset($row['problem_index'])) {
            continue;
        }
        $progress[] = [
            'problem_index' => (int) $row['problem_index'],
            'attempts' => max(0, (int) ($row['attempts'] ?? 0)),
            'solved' => chess_class_homework_state_solved($row['solved'] ?? 0),
            'move_index' => chess_class_homework_state_solved($row['solved'] ?? 0)
                ? 0
                : chess_class_homework_state_move($row['solved'] ?? 0),
        ];
    }
    usort($progress, static function (array $a, array $b) {
        return $a['problem_index'] <=> $b['problem_index'];
    });
    return $progress;
}

/** 学生视图不包含答案，只给出服务端重放出的当前局面。 */
function chess_class_homework_student_view(array $problems, array $rows) {
    $cleanProblems = [];
    $allowed = ['id', 'title', 'prompt', 'tags', 'difficulty', 'fen'];
    foreach ($problems as $problem) {
        $clean = ['solution_length' => count($problem['solution'])];
        foreach ($allowed as $key) {
            if (!array_key_exists($key, $problem)) {
                continue;
            }
            $clean[$key] = $key === 'tags' ? array_values($problem[$key]) : $problem[$key];
        }
        $cleanProblems[] = $clean;
    }

    $progress = [];
    foreach (chess_class_homework_progress($rows) as $row) {
        $index = $row['problem_index'];
        if ($index < 0 || $index >= count($problems) || $row['move_index'] >= count($problems[$index]['solution'])) {
            continue;
        }
        $position = chess_class_homework_position($problems[$index], $row['move_index']);
        if ($position === null) {
            continue;
        }
        $row['current_fen'] = chess_engine_to_fen($position);
        $progress[] = $row;
    }
    return ['problems' => $cleanProblems, 'progress' => $progress];
}

/** 汇总逐次记录；旧作业没有记录时只返回完成人数，不推算首次正确率。 */
function chess_class_homework_stats($problemCount, array $progressRows, array $attemptRows) {
    $problemCount = max(0, (int) $problemCount);
    $stats = [];
    for ($index = 0; $index < $problemCount; $index++) {
        $stats[$index] = [
            'problem_index' => $index,
            'completed' => 0,
            'attempted' => 0,
            'recorded_attempts' => 0,
            'first_attempt_total' => 0,
            'first_attempt_correct' => 0,
            'first_attempt_accuracy' => null,
            'common_wrong_moves' => [],
        ];
    }
    $completed = [];
    foreach ($progressRows as $row) {
        $index = (int) ($row['problem_index'] ?? -1);
        if (isset($stats[$index]) && chess_class_homework_state_solved($row['solved'] ?? 0)) {
            $completed[$index][(int) $row['player_id']] = true;
        }
    }
    $firstSeen = [];
    $attempted = [];
    $wrong = [];
    usort($attemptRows, static function (array $a, array $b) {
        return ((int) ($a['id'] ?? 0)) <=> ((int) ($b['id'] ?? 0));
    });
    foreach ($attemptRows as $row) {
        $index = (int) ($row['problem_index'] ?? -1);
        $playerId = (int) ($row['player_id'] ?? 0);
        if (!isset($stats[$index]) || $playerId <= 0) {
            continue;
        }
        $stats[$index]['recorded_attempts']++;
        $attempted[$index][$playerId] = true;
        if (!isset($firstSeen[$index][$playerId])) {
            $firstSeen[$index][$playerId] = true;
            $stats[$index]['first_attempt_total']++;
            if ((int) ($row['correct'] ?? 0) === 1) {
                $stats[$index]['first_attempt_correct']++;
            }
        }
        if ((int) ($row['correct'] ?? 0) !== 1 && chess_class_homework_uci_ok($row['uci'] ?? null)) {
            $key = (int) ($row['move_index'] ?? 0) . ':' . $row['uci'];
            $wrong[$index][$key] = [
                'move_index' => max(0, (int) ($row['move_index'] ?? 0)),
                'uci' => $row['uci'],
                'count' => ($wrong[$index][$key]['count'] ?? 0) + 1,
            ];
        }
    }
    foreach ($stats as $index => &$stat) {
        $stat['completed'] = count($completed[$index] ?? []);
        $stat['attempted'] = count($attempted[$index] ?? []);
        if ($stat['first_attempt_total'] > 0) {
            $stat['first_attempt_accuracy'] = round(
                $stat['first_attempt_correct'] * 100 / $stat['first_attempt_total'], 1
            );
        }
        $moves = array_values($wrong[$index] ?? []);
        usort($moves, static function (array $a, array $b) {
            $byCount = $b['count'] <=> $a['count'];
            if ($byCount !== 0) return $byCount;
            $byStep = $a['move_index'] <=> $b['move_index'];
            return $byStep !== 0 ? $byStep : strcmp($a['uci'], $b['uci']);
        });
        $stat['common_wrong_moves'] = array_slice($moves, 0, 5);
    }
    unset($stat);
    return array_values($stats);
}
