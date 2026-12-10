<?php

require_once __DIR__ . '/../v1/chess_stats_core.php';

$checks = 0;
$failures = [];
$assert = static function ($condition, $label) use (&$checks, &$failures) {
    $checks++;
    if (!$condition) {
        $failures[] = $label;
    }
};

$now = strtotime('2026-12-03T12:00:00Z') * 1000;
$day = 86400000;

// 造库里读出来的行：字段名跟 chess_library 的列一致，测试才测得到真口径。
function raw($overrides = []) {
    return array_merge([
        'finished_at' => 1765000000000,
        'mode' => 'computer',
        'result' => '1-0',
        'player_color' => 'w',
        'ply_count' => 20,
        'opening_eco' => null,
        'opening_name' => null,
        'accuracy' => null,
        'blunders' => null,
        'mistakes' => null,
        'inaccuracies' => null,
        'control_initial' => null,
        'control_increment' => null,
    ], $overrides);
}

function win($at, $color = 'w') { return raw(['finished_at' => $at, 'result' => '1-0', 'player_color' => $color]); }
function loss($at, $color = 'w') { return raw(['finished_at' => $at, 'result' => '0-1', 'player_color' => $color]); }

$window7 = chess_stats_window(7, $now);
$windowAll = chess_stats_window(0, $now);

$assert($window7['range'] === 7 && $window7['from'] === $now - 7 * $day, 'window: 7 天往回数 7 天');
$assert($windowAll['from'] === 0, 'window: 0 表示全部时间');
$assert(chess_stats_window(15, $now) === null, 'window: 不在白名单的范围返回 null');
$assert(chess_stats_window('30', $now)['range'] === 30, 'window: query 里的字符串数字能用');
$assert(chess_stats_window(30, 0) === null, 'window: 没有当前时刻就不算');
$assert(chess_stats_window_for(999, $now)['range'] === CHESS_STATS_DEFAULT_RANGE, 'window: 非法范围回落默认');
$assert(chess_stats_window_for('', $now)['range'] === CHESS_STATS_DEFAULT_RANGE, 'window: 空范围不会被当成全部时间');
$assert(chess_stats_tz('-120') === -120, 'tz: 字符串偏移');
$assert(chess_stats_tz(9999) === CHESS_STATS_TZ_LIMIT, 'tz: 越界夹到 ±14 小时');
$assert(chess_stats_tz('abc') === 0, 'tz: 不像数的值当 UTC');
$assert(chess_stats_day_key($now, 0) === '2026-12-03', 'day: 毫秒先换成秒再交给 gmdate');

$row = chess_stats_row(raw(['accuracy' => 101, 'result' => 'X', 'player_color' => 'white', 'ply_count' => '12']));
$assert($row['accuracy'] === null, 'row: 越界的准确率当没复盘');
$assert($row['result'] === '*', 'row: 认不出的结果当未结束');
$assert($row['color'] === null, 'row: 认不出的颜色不当执白');
$assert($row['plies'] === 12, 'row: mysqli 返回的字符串手数会转成整数');
$assert(chess_stats_row(raw(['opening_eco' => 'f00']))['eco'] === null, 'row: F 段不是开局表里的码');
$assert(chess_stats_row(raw(['opening_eco' => 'c50', 'opening_name' => 'Sicilian']))['eco'] === 'C50', 'row: ECO 统一大写');
$assert(chess_stats_row(raw(['opening_eco' => 'c50', 'opening_name' => str_repeat('x', 200)]))['name'] === null, 'row: 过长的开局名丢掉');
$assert(chess_stats_row(raw(['control_initial' => 300000, 'control_increment' => 3000]))['control']
    === ['initial' => 300000, 'increment' => 3000], 'row: 时间控制按毫秒原样带出，不按列注释换算');
$assert(chess_stats_row(raw(['control_initial' => '600000', 'control_increment' => null]))['control']
    === ['initial' => 600000, 'increment' => 0], 'row: mysqli 的字符串能转成整数，增量缺了当 0');
$assert(chess_stats_row(raw(['control_initial' => 0, 'control_increment' => 3000]))['control'] === null, 'row: 没有初始时间就是不限时');
$assert(chess_stats_row(raw(['control_initial' => 999999999]))['control'] === null, 'row: 越界的初始时间当没有，不当 0 分钟');

$assert(chess_stats_outcome(chess_stats_row(win(1))) === 'win', 'outcome: 执白赢 1-0');
$assert(chess_stats_outcome(chess_stats_row(win(1, 'b'))) === 'loss', 'outcome: 白胜对我是输');
$assert(chess_stats_outcome(chess_stats_row(loss(1, 'b'))) === 'win', 'outcome: 黑胜对我是赢');
$assert(chess_stats_outcome(chess_stats_row(raw(['result' => '1/2-1/2', 'player_color' => null]))) === 'draw', 'outcome: 和棋不需要颜色');
$assert(chess_stats_outcome(chess_stats_row(raw(['result' => '*', 'player_color' => 'w']))) === 'unfinished', 'outcome: 未结束');
$assert(chess_stats_outcome(chess_stats_row(win(1, null))) === 'unknown', 'outcome: 缺颜色就是不知道输赢');

$games = chess_stats_games([raw(['finished_at' => $now - 3 * $day]), raw(['finished_at' => $now - 20 * $day]), raw(['finished_at' => $now + 1])], $window7);
$assert(count($games) === 1 && $games[0]['at'] === $now - 3 * $day, 'games: 只留窗口内的对局');

$empty = chess_stats_payload([], [], chess_stats_window_for(30, $now), 0, false);
$assert($empty['signedIn'] === false, 'payload: 未登录也要回同一副形状');
foreach (['totals', 'record', 'activity', 'quality', 'openings'] as $block) {
    $assert($empty[$block]['ready'] === false && $empty[$block]['reason'] === 'no_games', "payload: 空库时 $block 报 no_games");
}
$assert($empty['quality']['trend']['reason'] === 'no_games', 'payload: 空库时准确率趋势也说 no_games');
$assert($empty['ratings']['reason'] === 'no_rating_points', 'payload: 没记过分就说没记过');
$assert($empty['record']['byControl'] === ['lines' => [], 'others' => 0, 'otherGames' => 0, 'games' => 0],
    'payload: 空库的时间控制切片也是同一副形状');
$wire = json_encode($empty);
$assert(strpos($wire, 'rank') === false && strpos($wire, 'percentile') === false, 'payload: 不做假排名，字段里就不该出现');

$record = chess_stats_record(chess_stats_games([
    win($now - $day), loss($now - 2 * $day), raw(['finished_at' => $now - 3 * $day, 'result' => '1/2-1/2']),
    win($now - 4 * $day, 'b'), loss($now - 5 * $day, 'b'),
    raw(['finished_at' => $now - 6 * $day, 'player_color' => null, 'result' => '1-0']),
], $window7));
$assert($record['games'] === 6 && $record['decided'] === 5, 'record: 未定色的那盘不进胜负');
$assert($record['wins'] === 2 && $record['draws'] === 1 && $record['losses'] === 2, 'record: 按我方数胜负');
$assert($record['scoreRate'] === 0.5, 'record: 胜率把和棋算半分');
$assert($record['unknown'] === 1 && $record['byColor']['w']['games'] === 3 && $record['byColor']['b']['games'] === 2, 'record: 按颜色拆开');
$assert($record['byMode']['computer'] === 6, 'record: 模式切片');

$noColor = chess_stats_record(chess_stats_games([raw(['finished_at' => $now - $day, 'player_color' => null])], $window7));
$assert($noColor['ready'] === false && $noColor['reason'] === 'unknown_color', 'record: 只有旧存档时说 unknown_color');
$drawless = chess_stats_record(chess_stats_games([raw(['finished_at' => $now - $day, 'result' => '*'])], $window7));
$assert($drawless['reason'] === 'no_finished_games', 'record: 全是没下完的要说清楚');

$controls = chess_stats_by_control(chess_stats_games([
    raw(['finished_at' => $now - $day, 'control_initial' => 300000, 'control_increment' => 0]),
    raw(['finished_at' => $now - 2 * $day, 'control_initial' => 300000, 'control_increment' => 0]),
    raw(['finished_at' => $now - 3 * $day, 'control_initial' => 600000, 'control_increment' => 2000]),
    raw(['finished_at' => $now - 4 * $day]),
], $window7));
$assert($controls['games'] === 4, 'control: 切片不丢对局');
$assert($controls['lines'][0]['control'] === ['initial' => 300000, 'increment' => 0] && $controls['lines'][0]['games'] === 2, 'control: 盘数多的排前面');
// 一样多的两档按初始时间长短排：不限时（0）在前，10+2 在后，顺序才不随取数顺序跳。
$assert($controls['lines'][1]['control'] === null && $controls['lines'][2]['control'] === ['initial' => 600000, 'increment' => 2000],
    'control: 一样多按时限长短排，不限时的 initial 记成 0');
$assert($controls['others'] === 0 && $controls['otherGames'] === 0, 'control: 没超上限就不折');

$manyControls = [];
for ($i = 0; $i < CHESS_STATS_CONTROL_TOP + 2; $i++) {
    $manyControls[] = raw(['finished_at' => $now - $day, 'control_initial' => 60000 * ($i + 1), 'control_increment' => 0]);
}
$folded = chess_stats_by_control(chess_stats_games($manyControls, $window7));
$assert(count($folded['lines']) === CHESS_STATS_CONTROL_TOP, 'control: 只列前几种');
$assert($folded['others'] === 2 && $folded['otherGames'] === 2, 'control: 超出的折成其他，盘数照实报');
$assert($folded['lines'][0]['control'] === ['initial' => 60000, 'increment' => 0], 'control: 盘数一样时短的时限在前');
$assert(chess_stats_by_control([])['lines'] === [], 'control: 空库给空表，不补一行 0');

$activity = chess_stats_activity(chess_stats_games([
    win(strtotime('2026-12-03T00:30:00Z') * 1000),
    win(strtotime('2026-12-02T00:30:00Z') * 1000),
], $window7), $window7, 0);
$assert($activity['granularity'] === 'day' && count($activity['buckets']) === 7, 'activity: 7 天给 7 个桶');
$assert($activity['activeBuckets'] === 2, 'activity: 数得出活跃天数');
$assert(end($activity['buckets'])['key'] === '2026-12-03', 'activity: 最后一个桶是今天');
$shifted = chess_stats_activity(chess_stats_games([win(strtotime('2026-12-03T00:30:00Z') * 1000)], $window7), $window7, -120);
$hits = array_values(array_filter($shifted['buckets'], function ($bucket) { return $bucket['games'] > 0; }));
$assert(count($hits) === 1 && $hits[0]['key'] === '2026-12-02', 'activity: 按本地日分桶，UTC 凌晨算前一天');

$allTime = chess_stats_activity(chess_stats_games([
    win(strtotime('2026-05-10T12:00:00Z') * 1000),
    win(strtotime('2026-12-01T12:00:00Z') * 1000),
], $windowAll), $windowAll, 0);
$assert($allTime['granularity'] === 'month', 'activity: 全部时间按月分桶');
$assert(count($allTime['buckets']) === 8 && $allTime['buckets'][0]['key'] === '2026-05', 'activity: 月份从最早的对局排起');
$assert(array_sum(array_column($allTime['buckets'], 'games')) === 2, 'activity: 分桶后总数不变');

$quality = chess_stats_quality(chess_stats_games([
    raw(['finished_at' => $now - $day, 'accuracy' => 80, 'blunders' => 1, 'mistakes' => 2, 'inaccuracies' => 3, 'ply_count' => 40]),
    raw(['finished_at' => $now - 2 * $day, 'accuracy' => 60, 'blunders' => 0, 'mistakes' => 0, 'inaccuracies' => 0, 'ply_count' => 20]),
    raw(['finished_at' => $now - 3 * $day, 'accuracy' => 40, 'blunders' => 1, 'mistakes' => 0, 'inaccuracies' => 0, 'ply_count' => 20]),
    raw(['finished_at' => $now - 4 * $day, 'ply_count' => 0]),
], $window7), $window7, 0);
$assert($quality['ready'] === true && $quality['analyzed'] === 3, 'quality: 只数复盘过的对局');
$assert($quality['accuracyAvg'] === 60, 'quality: 准确率取平均');
$assert($quality['blunders'] === 2 && $quality['mistakes'] === 2 && $quality['inaccuracies'] === 3, 'quality: 错着数累加');
$assert($quality['errorsPer10'] === 0.9, 'quality: 每 10 手 7 个错着（只算复盘过的对局）');
$assert($quality['plyAvg'] === 26.7, 'quality: 平均手数不算没回填的老对局');
$assert($quality['trend']['ready'] === true && count($quality['trend']['points']) === 3, 'quality: 够 3 盘就出趋势');

$thin = chess_stats_quality(chess_stats_games([
    raw(['finished_at' => $now - $day, 'accuracy' => 80, 'blunders' => 0, 'mistakes' => 0, 'inaccuracies' => 0]),
    raw(['finished_at' => $now - 2 * $day, 'accuracy' => 60, 'blunders' => 0, 'mistakes' => 0, 'inaccuracies' => 0]),
], $window7), $window7, 0);
$assert($thin['trend']['ready'] === false && $thin['trend']['reason'] === 'too_few_games', 'quality: 不足 3 盘不画趋势');
$untaught = chess_stats_quality(chess_stats_games([raw(['finished_at' => $now - $day])], $window7), $window7, 0);
$assert($untaught['ready'] === false && $untaught['reason'] === 'no_analyzed_games', 'quality: 没复盘过就说没复盘');

$openings = chess_stats_openings(chess_stats_games([
    raw(['finished_at' => $now - $day, 'opening_eco' => 'C50', 'opening_name' => 'Italian Game', 'accuracy' => 70, 'blunders' => 0, 'mistakes' => 0, 'inaccuracies' => 0]),
    raw(['finished_at' => $now - 2 * $day, 'opening_eco' => 'C50', 'result' => '0-1']),
    raw(['finished_at' => $now - 3 * $day, 'opening_eco' => 'C50', 'result' => '1/2-1/2']),
    raw(['finished_at' => $now - 4 * $day, 'opening_eco' => 'C50', 'player_color' => null]),
    raw(['finished_at' => $now - 5 * $day, 'opening_eco' => 'B20', 'opening_name' => 'Sicilian Defense']),
    raw(['finished_at' => $now - 6 * $day, 'opening_eco' => 'B20', 'result' => '0-1', 'player_color' => 'b']),
], $window7));
$assert($openings['ready'] === true && $openings['tagged'] === 6, 'openings: 有码的对局才进表');
$assert($openings['lines'][0]['eco'] === 'C50' && $openings['lines'][0]['games'] === 4, 'openings: 按盘数排序');
$assert($openings['lines'][0]['decided'] === 3, 'openings: 缺颜色的那盘不进胜率');
$assert($openings['lines'][0]['scoreRate'] === 0.5, 'openings: 赢 1 和 1 输 1 = 50%');
$assert($openings['lines'][0]['avgAccuracy'] === 70, 'openings: 平均准确率只按复盘过的算');
$assert($openings['lines'][1]['eco'] === 'B20' && $openings['lines'][1]['wins'] === 2, 'openings: 白胜执白、黑胜执黑都算赢');
$few = chess_stats_openings(chess_stats_games([raw(['finished_at' => $now - $day, 'opening_eco' => 'C50'])], $window7));
$assert($few['ready'] === false && $few['reason'] === 'too_few_games', 'openings: 不足 5 盘不给结论');
$untagged = chess_stats_openings(chess_stats_games([raw(['finished_at' => $now - $day])], $window7));
$assert($untagged['reason'] === 'no_opening_tags', 'openings: 没开局标签要跟数据不足区分开');

$assert(chess_stats_ratings([])['reason'] === 'no_rating_points', 'ratings: 一个点都没有');
$single = chess_stats_ratings([['recorded_at' => $now - $day, 'rating' => '1250', 'source' => 'puzzle']]);
$assert($single['ready'] === false && $single['reason'] === 'one_rating_point', 'ratings: 一个点画不出曲线');
$assert($single['series'][0]['current'] === 1250 && $single['series'][0]['change'] === null, 'ratings: 单点没有变化值');
$curve = chess_stats_ratings([
    ['recorded_at' => $now - $day, 'rating' => 1300, 'source' => 'puzzle'],
    ['recorded_at' => $now - 5 * $day, 'rating' => 1200, 'source' => 'puzzle'],
    ['recorded_at' => $now - $day, 'rating' => 1500, 'source' => 'coach'],
    ['recorded_at' => $now, 'rating' => 1800, 'source' => 'admin'],
    ['recorded_at' => $now, 'rating' => 50, 'source' => 'puzzle'],
    ['recorded_at' => 0, 'rating' => 1400, 'source' => 'self'],
]);
$assert($curve['ready'] === true && $curve['points'] === 3, 'ratings: 未知来源与越界的点丢掉');
$assert(count($curve['series']) === 2 && $curve['series'][0]['source'] === 'puzzle', 'ratings: 每种来源一条线，按来源顺序');
$assert($curve['series'][0]['points'][0]['at'] === $now - 5 * $day, 'ratings: 曲线按时间正序');
$assert($curve['series'][0]['change'] === 100 && $curve['series'][0]['peak'] === 1300, 'ratings: 变化值 = 末点减首点');
$assert($curve['peak'] === 1500, 'ratings: 历史最高跨来源取');

$payload = chess_stats_payload(
    [win($now - $day, 'b'), win($now - 2 * $day, 'b')],
    [['recorded_at' => $now - $day, 'rating' => 1200, 'source' => 'puzzle'], ['recorded_at' => $now, 'rating' => 1260, 'source' => 'puzzle']],
    chess_stats_window_for(7, $now),
    -120,
    true
);
$assert($payload['ok'] === true && $payload['signedIn'] === true, 'payload: 登录态写进响应');
$assert($payload['range'] === 7 && $payload['tzOffsetMinutes'] === -120, 'payload: 回显用的范围与时区');
$assert($payload['totals']['games'] === 2 && $payload['totals']['moves'] === 40, 'payload: 总量与手数');
$assert($payload['totals']['truncated'] === false, 'payload: 没取满不说截断');
$assert($payload['thresholds']['trend'] === CHESS_STATS_TREND_MIN, 'payload: 阈值随响应下发，界面不写死');
$assert($payload['ratings']['series'][0]['change'] === 60, 'payload: 等级分曲线进响应');
$assert($payload['record']['byControl']['games'] === 2 && $payload['record']['byControl']['lines'][0]['control'] === null,
    'payload: 时间控制切片进响应，没记时限的对局算不限时');

$many = [];
for ($i = 0; $i <= CHESS_STATS_GAME_LIMIT; $i++) {
    $many[] = win($now - $i);
}
$cut = chess_stats_payload($many, [], chess_stats_window_for(0, $now), 0, true);
$assert($cut['totals']['truncated'] === true && $cut['totals']['games'] === CHESS_STATS_GAME_LIMIT, 'payload: 超过上限要标 truncated');

echo $failures ? "FAIL:\n  " . implode("\n  ", $failures) . "\n" : "OK: $checks stats checks\n";
exit($failures ? 1 : 0);
