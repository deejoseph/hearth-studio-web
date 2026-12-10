<?php

// 数据分析 M0（#452）：把棋谱库的分析列聚合成统计响应。全部是纯函数——
// db_config.php 不进 git，本机没有库，聚合口径只能离线测。
//
// 每个版块都带 ready/reason：数据不够就直说不够，不补 0、不画假图。
// 空态文案由界面按 reason 出，所以这里的码是接口的一部分，别随手改名。

const CHESS_STATS_RANGES = [7, 30, 90, 365, 0]; // 0 = 全部时间
const CHESS_STATS_DEFAULT_RANGE = 30;
const CHESS_STATS_DAY_MS = 86400000;
// 三点以下的折线看不出方向，宁可给空态。
const CHESS_STATS_TREND_MIN = 3;
// 一条开局线不足 5 盘时，胜率只是「这一盘赢了」，不是倾向。
const CHESS_STATS_OPENING_MIN = 5;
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
        'plies' => max(0, (int) ($raw['ply_count'] ?? 0)),
        'eco' => preg_match('/^[A-E][0-9]{2}$/', $eco) ? $eco : null,
        'name' => is_string($name) && $name !== '' && strlen($name) <= 120 ? $name : null,
        'accuracy' => chess_stats_int($raw['accuracy'] ?? null, 0, 100),
        'blunders' => chess_stats_int($raw['blunders'] ?? null, 0, 9999),
        'mistakes' => chess_stats_int($raw['mistakes'] ?? null, 0, 9999),
        'inaccuracies' => chess_stats_int($raw['inaccuracies'] ?? null, 0, 9999),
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

function chess_stats_totals($games, $truncated) {
    $moves = 0;
    $finished = 0;
    foreach ($games as $game) {
        $moves += $game['plies'];
        if ($game['result'] !== '*') $finished++;
    }
    return [
        'ready' => count($games) > 0,
        'reason' => count($games) > 0 ? null : 'no_games',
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

function chess_stats_record($games) {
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
        $reason = 'no_games';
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

function chess_stats_activity($games, $window, $tzMinutes) {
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
        'reason' => count($games) > 0 ? null : 'no_games',
        'granularity' => $skeleton['granularity'],
        'games' => count($games),
        'activeBuckets' => $active,
        'buckets' => $buckets,
    ];
}

function chess_stats_quality($games, $window, $tzMinutes) {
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
        $reason = 'no_games';
    } elseif (count($analyzed) === 0) {
        // 老对局没回填过分析列，这跟「棋下得很差」是两回事，要说清楚。
        $reason = 'no_analyzed_games';
    }
    $trend = ['ready' => false, 'reason' => 'no_analyzed_games', 'points' => []];
    if (count($games) === 0) {
        $trend['reason'] = 'no_games';
    } elseif (count($analyzed) > 0 && count($analyzed) < CHESS_STATS_TREND_MIN) {
        $trend['reason'] = 'too_few_games';
    } elseif (count($analyzed) >= CHESS_STATS_TREND_MIN) {
        $skeleton = chess_stats_bucket_keys($games, $window, $tzMinutes);
        $byBucket = [];
        foreach ($analyzed as $game) {
            if ($game['accuracy'] === null) {
                continue;
            }
            $key = chess_stats_bucket_of($skeleton, $game, $tzMinutes);
            $byBucket[$key][] = $game['accuracy'];
        }
        $points = [];
        foreach ($skeleton['keys'] as $key) {
            if (empty($byBucket[$key])) {
                continue;
            }
            $values = $byBucket[$key];
            $points[] = [
                'key' => $key,
                'games' => count($values),
                'accuracy' => (int) round(array_sum($values) / count($values)),
            ];
        }
        $trend = [
            'ready' => count($points) >= 2,
            'reason' => count($points) >= 2 ? null : 'too_few_buckets',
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

function chess_stats_openings($games) {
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
        $reason = 'no_games';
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
function chess_stats_ratings($rawPoints) {
    $bySource = [];
    $total = 0;
    foreach ($rawPoints as $raw) {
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
        $reason = 'no_rating_points';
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

function chess_stats_payload($rawGames, $rawPoints, $window, $tzMinutes, $signedIn) {
    $tz = chess_stats_tz($tzMinutes);
    $truncated = count($rawGames) > CHESS_STATS_GAME_LIMIT;
    if ($truncated) {
        $rawGames = array_slice($rawGames, 0, CHESS_STATS_GAME_LIMIT);
    }
    $games = chess_stats_games($rawGames, $window);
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
        'totals' => chess_stats_totals($games, $truncated),
        'record' => chess_stats_record($games),
        'activity' => chess_stats_activity($games, $window, $tz),
        'quality' => chess_stats_quality($games, $window, $tz),
        'openings' => chess_stats_openings($games),
        'ratings' => chess_stats_ratings($rawPoints),
    ];
}
