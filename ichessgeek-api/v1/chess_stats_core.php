<?php

// 数据分析 M0（#452）：把棋谱库的分析列聚合成统计响应。全部是纯函数——
// db_config.php 不进 git，本机没有库，聚合口径只能离线测。
//
// 每个版块都带 ready/reason：数据不够就直说不够，不补 0、不画假图。
// 空态文案由界面按 reason 出，所以这里的码是接口的一部分，别随手改名。
//
// #493：平台上下的棋和上传的棋谱不是一条曲线，响应按来源分三档给 ——
// played / imported 两档各一套数字，all 是用户自己选的「合起来看」。
// 分开摆是默认，合起来是例外，所以顶层不再放那六个版块：
// 谁要是拿顶层字段去渲染，画出来的就是混算的数。

const CHESS_STATS_RANGES = [7, 30, 90, 365, 0]; // 0 = 全部时间
const CHESS_STATS_DEFAULT_RANGE = 30;
const CHESS_STATS_DAY_MS = 86400000;
// 三点以下的折线看不出方向，宁可给空态。
const CHESS_STATS_TREND_MIN = 3;
// 一条开局线不足 5 盘时，胜率只是「这一盘赢了」，不是倾向。
const CHESS_STATS_OPENING_MIN = 5;
// 带对手等级分的对局不足 3 盘时，按胜负拆开的均值只是某一两盘的样子。
const CHESS_STATS_OPPONENT_MIN = 3;
const CHESS_STATS_OPENING_TOP = 12;
// 时限最多列 6 种：棋盘菜单就 9 档，堆叠条上再多的色块窄屏分不清。
const CHESS_STATS_CONTROL_TOP = 6;
// 全部时间按月分桶，最多回看 36 个月：再早的点对现在的图没意义。
const CHESS_STATS_MONTH_MAX = 36;
const CHESS_STATS_TZ_LIMIT = 840; // UTC+14 ~ UTC-14，单位分钟
// 一次取的对局上限：真超了就在响应里标 truncated，别让 UI 拿半截数据当全量。
const CHESS_STATS_GAME_LIMIT = 2000;

const CHESS_STATS_MODES = ['computer', 'local', 'online'];
const CHESS_STATS_RESULTS = ['1-0', '0-1', '1/2-1/2', '*'];
const CHESS_STATS_RATING_SOURCES = ['puzzle', 'self', 'coach'];

// 来源分账：库里只有两种来源，响应多一档「合起来看」。
const CHESS_STATS_ORIGIN_PLAYED = 'played';
const CHESS_STATS_ORIGIN_IMPORTED = 'imported';
const CHESS_STATS_ORIGIN_ALL = 'all';
const CHESS_STATS_ORIGINS = [CHESS_STATS_ORIGIN_PLAYED, CHESS_STATS_ORIGIN_IMPORTED];
const CHESS_STATS_SOURCES = [CHESS_STATS_ORIGIN_PLAYED, CHESS_STATS_ORIGIN_IMPORTED, CHESS_STATS_ORIGIN_ALL];

// 码表是接口的一部分：界面按码出话，测试按码对表。加一个码要同时改
// src/ui/statsPanel.js 的 EMPTY_TEXT 和 src/i18n/dict-stats.json。
const CHESS_STATS_REASONS = [
    'no_games',
    'no_imported_games',
    'no_finished_games',
    'unknown_color',
    'no_analyzed_games',
    'imported_not_analyzed',
    'no_opening_tags',
    'too_few_games',
    'too_few_buckets',
    'no_rating_points',
    'no_imported_rating_points',
    'one_rating_point',
    'no_opponent_ratings',
    'no_imported_opponent_ratings',
];

// 范围不合法返回 null：调用方要么回落默认范围，要么报参数错，别在这里猜。
function chess_stats_window($range, $nowMs) {
    $range = is_numeric($range) ? (int) $range : -1;
    if (!in_array($range, CHESS_STATS_RANGES, true) || $nowMs <= 0) {
        return null;
    }
    return [
        'range' => $range,
        'from' => $range > 0 ? $nowMs - $range * CHESS_STATS_DAY_MS : 0,
        'to' => $nowMs,
    ];
}

// 只读端点取错范围比取不到数据好，所以这里静默回落，不报错。
function chess_stats_window_for($range, $nowMs) {
    $window = chess_stats_window($range, $nowMs);
    return $window === null ? chess_stats_window(CHESS_STATS_DEFAULT_RANGE, $nowMs) : $window;
}

// 浏览器报自己的时区偏移，按本地日分桶；越界或不像数的值都当 UTC。
function chess_stats_tz($minutes) {
    if (!is_numeric($minutes)) {
        return 0;
    }
    return max(-CHESS_STATS_TZ_LIMIT, min(CHESS_STATS_TZ_LIMIT, (int) $minutes));
}

function chess_stats_int($value, $min, $max) {
    if ($value === null || $value === '' || !is_numeric($value)) {
        return null;
    }
    $number = (int) $value;
    if ($number < $min || $number > $max) {
        return null;
    }
    return $number;
}

// 认不出的来源一律当「平台上下的」：origin 列是后加的，老行没有它，
// 而它们确实是在这里下的。分账的三档因此永远对得上（played + imported = all）。
function chess_stats_origin($value) {
    return in_array($value, CHESS_STATS_ORIGINS, true) ? $value : CHESS_STATS_ORIGIN_PLAYED;
}

function chess_stats_in_origin($value, $origin) {
    return $origin === CHESS_STATS_ORIGIN_ALL || chess_stats_origin($value) === $origin;
}

// 空态码跟着来源走：上传那一栏没棋是「还没传过棋谱」，不是「这段时间没下棋」。
function chess_stats_no_games_reason($origin) {
    $reason = $origin === CHESS_STATS_ORIGIN_IMPORTED ? 'no_imported_games' : 'no_games';
    return $reason;
}

// 对手等级分同理：上传那栏没读到，是「PGN 头里没写 Elo」，跟平台那栏的「没记录」分开说。
function chess_stats_no_opponent_reason($origin) {
    $reason = $origin === CHESS_STATS_ORIGIN_IMPORTED ? 'no_imported_opponent_ratings' : 'no_opponent_ratings';
    return $reason;
}

// 行来自 chess_library 的分析列（不含 payload）。库里存的是 ENUM/NULL，
// 但一旦以后有别的写入方，这里越界的值一律当「没有」，而不是当 0。
function chess_stats_row($raw) {
    $result = $raw['result'] ?? null;
    $color = $raw['player_color'] ?? null;
    $eco = strtoupper(trim((string) ($raw['opening_eco'] ?? '')));
    $name = $raw['opening_name'] ?? null;
    // 时间控制两列存的是毫秒（客户端把 control 的 [initial, increment] 原样写进来），
    // 列注释里那个「秒」是旧的，别照它换算。没有初始时间就是不限时。
    $initial = chess_stats_int($raw['control_initial'] ?? null, 0, 86400000);
    $increment = chess_stats_int($raw['control_increment'] ?? null, 0, 3600000);
    return [
        'at' => max(0, (int) ($raw['finished_at'] ?? 0)),
        'mode' => in_array($raw['mode'] ?? null, CHESS_STATS_MODES, true) ? $raw['mode'] : null,
        'result' => in_array($result, CHESS_STATS_RESULTS, true) ? $result : '*',
        'color' => in_array($color, ['w', 'b'], true) ? $color : null,
        'origin' => chess_stats_origin($raw['origin'] ?? null),
        'plies' => max(0, (int) ($raw['ply_count'] ?? 0)),
        'eco' => preg_match('/^[A-E][0-9]{2}$/', $eco) ? $eco : null,
        'name' => is_string($name) && $name !== '' && strlen($name) <= 120 ? $name : null,
        'accuracy' => chess_stats_int($raw['accuracy'] ?? null, 0, 100),
        'blunders' => chess_stats_int($raw['blunders'] ?? null, 0, 9999),
        'mistakes' => chess_stats_int($raw['mistakes'] ?? null, 0, 9999),
        'inaccuracies' => chess_stats_int($raw['inaccuracies'] ?? null, 0, 9999),
        // 对手等级分只有上传的棋谱带（PGN 里的 WhiteElo / BlackElo）；越界的数当没记录。
        'opponentRating' => chess_stats_int($raw['opponent_rating'] ?? null, 100, 3000),
        'control' => $initial === null || $initial === 0
            ? null
            : ['initial' => $initial, 'increment' => $increment ?? 0],
    ];
}

function chess_stats_games($rows, $window) {
    $out = [];
    foreach ($rows as $raw) {
        $game = chess_stats_row($raw);
        if ($game['at'] > $window['from'] && $game['at'] <= $window['to']) {
            $out[] = $game;
        }
    }
    usort($out, function ($a, $b) {
        return $b['at'] <=> $a['at'];
    });
    return $out;
}

function chess_stats_origin_games($games, $origin) {
    if ($origin === CHESS_STATS_ORIGIN_ALL) {
        return $games;
    }
    $out = [];
    foreach ($games as $game) {
        if (chess_stats_in_origin($game['origin'], $origin)) {
            $out[] = $game;
        }
    }
    return $out;
}

// result 是白方视角的 1-0/0-1，没有 player_color 就归不到「我」头上——
// 这时候宁可报 unknown，也不按「默认执白」猜。
function chess_stats_outcome($game) {
    if ($game['result'] === '*') {
        return 'unfinished';
    }
    if ($game['result'] === '1/2-1/2') {
        return 'draw';
    }
    if ($game['color'] !== 'w' && $game['color'] !== 'b') {
        return 'unknown';
    }
    return (($game['result'] === '1-0') === ($game['color'] === 'w')) ? 'win' : 'loss';
}

function chess_stats_score($wins, $draws, $decided) {
    return $decided > 0 ? round(($wins + $draws / 2) / $decided, 3) : null;
}

function chess_stats_side($games) {
    $win = $draw = $loss = $other = 0;
    foreach ($games as $game) {
        $outcome = chess_stats_outcome($game);
        if ($outcome === 'win') $win++;
        elseif ($outcome === 'draw') $draw++;
        elseif ($outcome === 'loss') $loss++;
        else $other++;
    }
    $decided = $win + $draw + $loss;
    return [
        'games' => count($games),
        'wins' => $win,
        'draws' => $draw,
        'losses' => $loss,
        'undecided' => $other,
        'scoreRate' => chess_stats_score($win, $draw, $decided),
    ];
}

function chess_stats_totals($games, $truncated, $origin = CHESS_STATS_ORIGIN_ALL) {
    $moves = 0;
    $finished = 0;
    foreach ($games as $game) {
        $moves += $game['plies'];
        if ($game['result'] !== '*') $finished++;
    }
    return [
        'ready' => count($games) > 0,
        'reason' => count($games) > 0 ? null : chess_stats_no_games_reason($origin),
        'games' => count($games),
        'finished' => $finished,
        'moves' => $moves,
        'truncated' => $truncated === true,
    ];
}

// 时间控制切片：每种时限下了几盘。盘数多的在前，一样多按时限长短排，
// 顺序才不随取数顺序乱跳。超过 CHESS_STATS_CONTROL_TOP 种时把尾巴折成
// others / otherGames，界面照实标成「其他」，不悄悄丢掉。
function chess_stats_by_control($games) {
    $groups = [];
    foreach ($games as $game) {
        $control = $game['control'];
        $key = $control === null ? 'none' : $control['initial'] . '+' . $control['increment'];
        if (!isset($groups[$key])) {
            $groups[$key] = ['control' => $control, 'games' => 0];
        }
        $groups[$key]['games']++;
    }
    $lines = array_values($groups);
    usort($lines, function ($a, $b) {
        return $b['games'] <=> $a['games']
            ?: ($a['control']['initial'] ?? 0) <=> ($b['control']['initial'] ?? 0)
            ?: ($a['control']['increment'] ?? 0) <=> ($b['control']['increment'] ?? 0);
    });
    $tail = array_slice($lines, CHESS_STATS_CONTROL_TOP);
    return [
        'lines' => array_slice($lines, 0, CHESS_STATS_CONTROL_TOP),
        'others' => count($tail),
        'otherGames' => array_sum(array_column($tail, 'games')),
        'games' => count($games),
    ];
}

// 连胜只认有结果、认得出执色的对局：赢才接得上，和棋、输棋都算断了。
// 没下完和没记颜色的对局没有结果，不该凭空续一段或断一段。
function chess_stats_streak($games) {
    // games 按 at 降序进来，连胜要从旧到新数。
    $run = 0;
    $best = 0;
    foreach (array_reverse($games) as $game) {
        $outcome = chess_stats_outcome($game);
        if ($outcome === 'win') {
            $run++;
            if ($run > $best) {
                $best = $run;
            }
        } elseif ($outcome === 'loss' || $outcome === 'draw') {
            $run = 0;
        }
    }
    return ['best' => $best, 'current' => $run];
}

// 对手等级分按胜负拆开平均：赢了强手、输给弱手的差别才看得出来。
// 平台上下的棋这一列永远是 NULL —— 那是「没记录」，不是「对手 0 分」。
function chess_stats_opponents($games, $origin = CHESS_STATS_ORIGIN_ALL) {
    $buckets = ['win' => [], 'draw' => [], 'loss' => []];
    $total = 0;
    foreach ($games as $game) {
        $rating = $game['opponentRating'];
        if ($rating === null) {
            continue;
        }
        $outcome = chess_stats_outcome($game);
        if (!isset($buckets[$outcome])) {
            continue;
        }
        $buckets[$outcome][] = $rating;
        $total++;
    }
    $byResult = [];
    foreach ($buckets as $outcome => $ratings) {
        $byResult[$outcome] = [
            'games' => count($ratings),
            'avg' => $ratings ? (int) round(array_sum($ratings) / count($ratings)) : null,
        ];
    }
    $reason = null;
    if ($total === 0) {
        $reason = chess_stats_no_opponent_reason($origin);
    } elseif ($total < CHESS_STATS_OPPONENT_MIN) {
        $reason = 'too_few_games';
    }
    return [
        'ready' => $total >= CHESS_STATS_OPPONENT_MIN,
        'reason' => $reason,
        'minGames' => CHESS_STATS_OPPONENT_MIN,
        'games' => $total,
        'byResult' => $byResult,
    ];
}

function chess_stats_record($games, $origin = CHESS_STATS_ORIGIN_ALL) {
    $win = $draw = $loss = $unfinished = $unknown = 0;
    $byMode = ['computer' => 0, 'local' => 0, 'online' => 0];
    $white = [];
    $black = [];
    foreach ($games as $game) {
        $outcome = chess_stats_outcome($game);
        if ($outcome === 'win') $win++;
        elseif ($outcome === 'draw') $draw++;
        elseif ($outcome === 'loss') $loss++;
        elseif ($outcome === 'unfinished') $unfinished++;
        else $unknown++;
        if ($game['mode'] !== null) {
            $byMode[$game['mode']]++;
        }
        if ($game['color'] === 'w') $white[] = $game;
        elseif ($game['color'] === 'b') $black[] = $game;
    }
    $decided = $win + $draw + $loss;
    $reason = null;
    if (count($games) === 0) {
        $reason = chess_stats_no_games_reason($origin);
    } elseif ($decided === 0) {
        $reason = $unknown > 0 ? 'unknown_color' : 'no_finished_games';
    }
    return [
        'ready' => $decided > 0,
        'reason' => $reason,
        'games' => count($games),
        'decided' => $decided,
        'wins' => $win,
        'draws' => $draw,
        'losses' => $loss,
        'unfinished' => $unfinished,
        'unknown' => $unknown,
        'scoreRate' => chess_stats_score($win, $draw, $decided),
        'byColor' => ['w' => chess_stats_side($white), 'b' => chess_stats_side($black)],
        'byMode' => $byMode,
        'byControl' => chess_stats_by_control($games),
        'streak' => chess_stats_streak($games),
        'opponents' => chess_stats_opponents($games, $origin),
    ];
}

// 'Y-m-d' 形式的本地日键（tz 分钟偏移）。库里的 at 是毫秒，gmdate 收的是秒，
// 所以要除 1000 再交给它；gmdate 不受服务器时区影响，桶才只由 tz 决定。
function chess_stats_day_key($ms, $tzMinutes) {
    return gmdate('Y-m-d', (int) floor(($ms + $tzMinutes * 60000) / 1000));
}

function chess_stats_months($fromMonth, $toMonth) {
    if (!preg_match('/^(\d{4})-(\d{2})$/', $fromMonth, $f) || !preg_match('/^(\d{4})-(\d{2})$/', $toMonth, $t)) {
        return [];
    }
    $keys = [];
    $first = (int) $f[1] * 12 + ((int) $f[2] - 1);
    $last = (int) $t[1] * 12 + ((int) $t[2] - 1);
    // 只留最近 CHESS_STATS_MONTH_MAX 个月，再早的月份对现在的图没意义。
    $index = max($first, $last - CHESS_STATS_MONTH_MAX + 1);
    for (; $index <= $last; $index++) {
        $keys[] = sprintf('%04d-%02d', intdiv($index, 12), ($index % 12) + 1);
    }
    return $keys;
}

// 范围大于 0 按日分桶（和 chess.com 的 7/30 天一致），全部时间按月分桶。
// 空桶照发，界面才能画出连续的轴，而不是只挑有棋的日子。
function chess_stats_bucket_keys($games, $window, $tzMinutes) {
    if ($window['range'] > 0) {
        $keys = [];
        for ($i = $window['range'] - 1; $i >= 0; $i--) {
            $keys[] = chess_stats_day_key($window['to'] - $i * CHESS_STATS_DAY_MS, $tzMinutes);
        }
        return ['granularity' => 'day', 'keys' => $keys];
    }
    if (count($games) === 0) {
        return ['granularity' => 'month', 'keys' => []];
    }
    $first = null;
    foreach ($games as $game) {
        $month = substr(chess_stats_day_key($game['at'], $tzMinutes), 0, 7);
        if ($first === null || $month < $first) {
            $first = $month;
        }
    }
    $last = substr(chess_stats_day_key($window['to'], $tzMinutes), 0, 7);
    return ['granularity' => 'month', 'keys' => chess_stats_months($first, $last)];
}

function chess_stats_bucket_of($key, $game, $tzMinutes) {
    $day = chess_stats_day_key($game['at'], $tzMinutes);
    return $key['granularity'] === 'month' ? substr($day, 0, 7) : $day;
}

function chess_stats_activity($games, $window, $tzMinutes, $origin = CHESS_STATS_ORIGIN_ALL) {
    $skeleton = chess_stats_bucket_keys($games, $window, $tzMinutes);
    $counts = [];
    foreach ($skeleton['keys'] as $key) {
        $counts[$key] = 0;
    }
    foreach ($games as $game) {
        $key = chess_stats_bucket_of($skeleton, $game, $tzMinutes);
        $counts[$key] = ($counts[$key] ?? 0) + 1;
    }
    $buckets = [];
    $active = 0;
    foreach ($skeleton['keys'] as $key) {
        $games_in = $counts[$key];
        if ($games_in > 0) $active++;
        $buckets[] = ['key' => $key, 'games' => $games_in];
    }
    return [
        'ready' => count($games) > 0,
        'reason' => count($games) > 0 ? null : chess_stats_no_games_reason($origin),
        'granularity' => $skeleton['granularity'],
        'games' => count($games),
        'activeBuckets' => $active,
        'buckets' => $buckets,
    ];
}

function chess_stats_quality($games, $window, $tzMinutes, $origin = CHESS_STATS_ORIGIN_ALL) {
    $analyzed = [];
    $blunders = $mistakes = $inaccuracies = 0;
    $pliesWithMoves = 0;
    $gamesWithMoves = 0;
    $analyzedPlies = 0;
    $analyzedErrors = 0;
    foreach ($games as $game) {
        if ($game['plies'] > 0) {
            $pliesWithMoves += $game['plies'];
            $gamesWithMoves++;
        }
        $reviewed = $game['accuracy'] !== null
            || $game['blunders'] !== null
            || $game['mistakes'] !== null
            || $game['inaccuracies'] !== null;
        if (!$reviewed) {
            continue;
        }
        $analyzed[] = $game;
        $blunders += $game['blunders'] ?? 0;
        $mistakes += $game['mistakes'] ?? 0;
        $inaccuracies += $game['inaccuracies'] ?? 0;
        $analyzedPlies += $game['plies'];
        $analyzedErrors += ($game['blunders'] ?? 0) + ($game['mistakes'] ?? 0) + ($game['inaccuracies'] ?? 0);
    }
    $accuracies = [];
    foreach ($analyzed as $game) {
        if ($game['accuracy'] !== null) {
            $accuracies[] = $game['accuracy'];
        }
    }
    $reason = null;
    if (count($games) === 0) {
        $reason = chess_stats_no_games_reason($origin);
    } elseif (count($analyzed) === 0) {
        // 老对局没回填过分析列，这跟「棋下得很差」是两回事，要说清楚。
        // 上传的那一栏更是压根没跑过分析：说成 0 错着是假数据。
        $reason = $origin === CHESS_STATS_ORIGIN_IMPORTED ? 'imported_not_analyzed' : 'no_analyzed_games';
    }
    $trend = ['ready' => false, 'reason' => 'no_analyzed_games', 'points' => []];
    if (count($games) === 0) {
        $trend['reason'] = chess_stats_no_games_reason($origin);
    } elseif (count($analyzed) === 0) {
        $trend['reason'] = $origin === CHESS_STATS_ORIGIN_IMPORTED ? 'imported_not_analyzed' : 'no_analyzed_games';
    } elseif (count($analyzed) < CHESS_STATS_TREND_MIN) {
        $trend['reason'] = 'too_few_games';
    } else {
        $skeleton = chess_stats_bucket_keys($games, $window, $tzMinutes);
        $byBucket = [];
        foreach ($analyzed as $game) {
            $key = chess_stats_bucket_of($skeleton, $game, $tzMinutes);
            $bucket = $byBucket[$key] ?? ['accuracies' => [], 'plies' => 0, 'errors' => 0];
            if ($game['accuracy'] !== null) {
                $bucket['accuracies'][] = $game['accuracy'];
            }
            $bucket['plies'] += $game['plies'];
            $bucket['errors'] += ($game['blunders'] ?? 0) + ($game['mistakes'] ?? 0) + ($game['inaccuracies'] ?? 0);
            $byBucket[$key] = $bucket;
        }
        $points = [];
        $curvePoints = 0;
        foreach ($skeleton['keys'] as $key) {
            if (empty($byBucket[$key])) {
                continue;
            }
            $bucket = $byBucket[$key];
            $values = $bucket['accuracies'];
            $point = [
                'key' => $key,
                'games' => count($values),
                'accuracy' => $values ? (int) round(array_sum($values) / count($values)) : null,
                // 错着按每 10 手折算：同样 5 个错着，20 手的棋和 60 手的棋不是一回事。
                'errorsPer10' => $bucket['plies'] > 0 ? round($bucket['errors'] / $bucket['plies'] * 10, 1) : null,
            ];
            if ($point['accuracy'] !== null || $point['errorsPer10'] !== null) $curvePoints++;
            $points[] = $point;
        }
        $trend = [
            'ready' => $curvePoints >= 2,
            'reason' => $curvePoints >= 2 ? null : 'too_few_buckets',
            'granularity' => $skeleton['granularity'],
            'points' => $points,
        ];
    }
    return [
        'ready' => count($analyzed) > 0,
        'reason' => $reason,
        'games' => count($games),
        'analyzed' => count($analyzed),
        'accuracyAvg' => $accuracies ? (int) round(array_sum($accuracies) / count($accuracies)) : null,
        'accuracyHigh' => $accuracies ? max($accuracies) : null,
        'blunders' => $blunders,
        'mistakes' => $mistakes,
        'inaccuracies' => $inaccuracies,
        'plyAvg' => $gamesWithMoves > 0 ? round($pliesWithMoves / $gamesWithMoves, 1) : null,
        // 每 10 手的错着数：不同长度对局之间只有除以手数才可比。
        'errorsPer10' => $analyzedPlies > 0 ? round($analyzedErrors / $analyzedPlies * 10, 1) : null,
        'trend' => $trend,
    ];
}

function chess_stats_openings($games, $origin = CHESS_STATS_ORIGIN_ALL) {
    $tagged = [];
    foreach ($games as $game) {
        if ($game['eco'] !== null) {
            $tagged[] = $game;
        }
    }
    $lines = [];
    foreach ($tagged as $game) {
        $eco = $game['eco'];
        if (!isset($lines[$eco])) {
            $lines[$eco] = [
                'eco' => $eco,
                'name' => $game['name'],
                'games' => [],
            ];
        } elseif ($lines[$eco]['name'] === null) {
            $lines[$eco]['name'] = $game['name'];
        }
        $lines[$eco]['games'][] = $game;
    }
    $out = [];
    foreach ($lines as $line) {
        $side = chess_stats_side($line['games']);
        $accuracies = [];
        $plys = 0;
        foreach ($line['games'] as $game) {
            if ($game['accuracy'] !== null) {
                $accuracies[] = $game['accuracy'];
            }
            $plys += $game['plies'];
        }
        $out[] = [
            'eco' => $line['eco'],
            'name' => $line['name'],
            'games' => $side['games'],
            'wins' => $side['wins'],
            'draws' => $side['draws'],
            'losses' => $side['losses'],
            'decided' => $side['games'] - $side['undecided'],
            'scoreRate' => $side['scoreRate'],
            'avgAccuracy' => $accuracies ? (int) round(array_sum($accuracies) / count($accuracies)) : null,
            'avgPly' => $side['games'] > 0 ? round($plys / $side['games'], 1) : null,
        ];
    }
    usort($out, function ($a, $b) {
        return $b['games'] <=> $a['games'] ?: strcmp($a['eco'], $b['eco']);
    });
    $reason = null;
    if (count($games) === 0) {
        $reason = chess_stats_no_games_reason($origin);
    } elseif (count($tagged) === 0) {
        $reason = 'no_opening_tags';
    } elseif (count($tagged) < CHESS_STATS_OPENING_MIN) {
        $reason = 'too_few_games';
    }
    return [
        'ready' => count($tagged) >= CHESS_STATS_OPENING_MIN,
        'reason' => $reason,
        'tagged' => count($tagged),
        'games' => count($games),
        'minGames' => CHESS_STATS_OPENING_MIN,
        'lines' => array_slice($out, 0, CHESS_STATS_OPENING_TOP),
    ];
}

function chess_stats_rating_point($raw) {
    $rating = chess_stats_int($raw['rating'] ?? null, 100, 3000);
    $at = (int) ($raw['recorded_at'] ?? 0);
    $source = $raw['source'] ?? null;
    if ($rating === null || $at <= 0 || !in_array($source, CHESS_STATS_RATING_SOURCES, true)) {
        return null;
    }
    return ['at' => $at, 'rating' => $rating, 'source' => $source];
}

// 曲线只能由 chess_rating_history 攒出来：chess_players.rating 是个标量，
// 没人写历史，所以这里没有点就是「还没记过」，不是 0 分。
// 上传带来的点在 origin=imported 那一档里，平台那一栏的曲线一点不受影响。
function chess_stats_ratings($rawPoints, $origin = CHESS_STATS_ORIGIN_ALL) {
    $bySource = [];
    $total = 0;
    foreach ($rawPoints as $raw) {
        if (!chess_stats_in_origin($raw['origin'] ?? null, $origin)) {
            continue;
        }
        $point = chess_stats_rating_point($raw);
        if ($point === null) {
            continue;
        }
        $bySource[$point['source']][] = $point;
        $total++;
    }
    $series = [];
    $curveSources = 0;
    foreach (CHESS_STATS_RATING_SOURCES as $source) {
        if (empty($bySource[$source])) {
            continue;
        }
        $points = $bySource[$source];
        usort($points, function ($a, $b) {
            return $a['at'] <=> $b['at'];
        });
        $ratings = [];
        foreach ($points as $point) {
            $ratings[] = $point['rating'];
        }
        $first = $ratings[0];
        $last = $ratings[count($ratings) - 1];
        if (count($points) >= 2) $curveSources++;
        $series[] = [
            'source' => $source,
            'points' => $points,
            'current' => $last,
            'peak' => max($ratings),
            'low' => min($ratings),
            'change' => count($points) >= 2 ? $last - $first : null,
            'games' => count($points),
        ];
    }
    $reason = null;
    if ($total === 0) {
        $reason = $origin === CHESS_STATS_ORIGIN_IMPORTED ? 'no_imported_rating_points' : 'no_rating_points';
    } elseif ($curveSources === 0) {
        $reason = 'one_rating_point';
    }
    return [
        'ready' => $curveSources > 0,
        'reason' => $reason,
        'points' => $total,
        'series' => $series,
        'peak' => $total > 0 ? max(array_column($series, 'peak')) : null,
    ];
}

// 一档来源的六个版块。等级分那一块不看时间范围，也不看对局：它只按 origin
// 过滤点，所以「上传」那一栏的曲线里只有上传带来的点。
function chess_stats_source($games, $rawPoints, $window, $tz, $truncated, $origin) {
    $slice = chess_stats_origin_games($games, $origin);
    return [
        'origin' => $origin,
        'totals' => chess_stats_totals($slice, $truncated, $origin),
        'record' => chess_stats_record($slice, $origin),
        'activity' => chess_stats_activity($slice, $window, $tz, $origin),
        'quality' => chess_stats_quality($slice, $window, $tz, $origin),
        'openings' => chess_stats_openings($slice, $origin),
        'ratings' => chess_stats_ratings($rawPoints, $origin),
    ];
}

function chess_stats_payload($rawGames, $rawPoints, $window, $tzMinutes, $signedIn) {
    $tz = chess_stats_tz($tzMinutes);
    $truncated = count($rawGames) > CHESS_STATS_GAME_LIMIT;
    if ($truncated) {
        $rawGames = array_slice($rawGames, 0, CHESS_STATS_GAME_LIMIT);
    }
    $games = chess_stats_games($rawGames, $window);
    $sources = [];
    foreach (CHESS_STATS_SOURCES as $origin) {
        $sources[$origin] = chess_stats_source($games, $rawPoints, $window, $tz, $truncated, $origin);
    }
    return [
        'ok' => true,
        'signedIn' => $signedIn === true,
        'generatedAt' => $window['to'],
        'range' => $window['range'],
        'from' => $window['from'],
        'to' => $window['to'],
        'tzOffsetMinutes' => $tz,
        'thresholds' => [
            'trend' => CHESS_STATS_TREND_MIN,
            'opening' => CHESS_STATS_OPENING_MIN,
        ],
        'sources' => $sources,
    ];
}
