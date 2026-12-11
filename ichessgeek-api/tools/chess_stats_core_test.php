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
        'origin' => 'played',
        'ply_count' => 20,
        'opening_eco' => null,
        'opening_name' => null,
        'accuracy' => null,
        'blunders' => null,
        'mistakes' => null,
        'inaccuracies' => null,
        'control_initial' => null,
        'control_increment' => null,
        'opponent_rating' => null,
    ], $overrides);
}

function win($at, $color = 'w') { return raw(['finished_at' => $at, 'result' => '1-0', 'player_color' => $color]); }
function loss($at, $color = 'w') { return raw(['finished_at' => $at, 'result' => '0-1', 'player_color' => $color]); }
/** 上传来的棋谱：平台上没下过，mode 是 NULL，分析列也还没跑过。 */
function uploaded($at, $overrides = []) {
    return raw(array_merge([
        'finished_at' => $at,
        'origin' => 'imported',
        'mode' => null,
    ], $overrides));
}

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
$assert(chess_stats_row(raw(['origin' => 'imported']))['origin'] === 'imported', 'row: 上传来的棋谱认得出是上传');
// 老行没有这一列，认不出的值一律当平台上下的 —— 分账三档因此永远对得上。
$assert(chess_stats_row(raw(['origin' => 'upload']))['origin'] === 'played', 'row: 认不出的来源当平台上下的');

$assert(chess_stats_in_origin('imported', CHESS_STATS_ORIGIN_PLAYED) === false, 'origin: 上传的行不进平台那一栏');
$assert(chess_stats_in_origin(null, CHESS_STATS_ORIGIN_PLAYED) === true, 'origin: 老行没有这一列算平台上下的');
$assert(chess_stats_in_origin('imported', CHESS_STATS_ORIGIN_ALL) === true, 'origin: 合起来那一档什么都收');
$assert(chess_stats_no_games_reason(CHESS_STATS_ORIGIN_IMPORTED) === 'no_imported_games', 'origin: 上传那一栏没棋说成没传过棋谱');
$assert(chess_stats_no_games_reason(CHESS_STATS_ORIGIN_PLAYED) === 'no_games', 'origin: 平台那一栏没棋还是原来那句');
$assert(chess_stats_no_games_reason(CHESS_STATS_ORIGIN_ALL) === 'no_games', 'origin: 合起来没棋也是 no_games');
$assert(in_array('imported_not_analyzed', CHESS_STATS_REASONS, true)
    && in_array('no_opponent_ratings', CHESS_STATS_REASONS, true)
    && in_array('no_imported_opponent_ratings', CHESS_STATS_REASONS, true)
    && count(CHESS_STATS_REASONS) === 14,
    'reasons: 码表里有上传与对手分的新码，一共 14 个');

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
$assert(array_keys($empty['sources']) === ['played', 'imported', 'all'], 'payload: 三档来源都发，顺序固定');
foreach (['totals', 'record', 'activity', 'quality', 'openings'] as $block) {
    $assert($empty['sources']['all'][$block]['ready'] === false && $empty['sources']['all'][$block]['reason'] === 'no_games', "payload: 空库时 $block 报 no_games");
    $assert($empty['sources']['played'][$block]['reason'] === 'no_games', "payload: 空库时平台那一栏的 $block 也是 no_games");
    $assert($empty['sources']['imported'][$block]['reason'] === 'no_imported_games', "payload: 空库时上传那一栏的 $block 说没传过棋谱");
}
$assert($empty['sources']['all']['quality']['trend']['reason'] === 'no_games', 'payload: 空库时准确率趋势也说 no_games');
$assert($empty['sources']['all']['ratings']['reason'] === 'no_rating_points', 'payload: 没记过分就说没记过');
$assert($empty['sources']['imported']['ratings']['reason'] === 'no_imported_rating_points', 'payload: 上传那一栏没棋谱，曲线说成没上传过等级分');
$assert($empty['sources']['all']['record']['byControl'] === ['lines' => [], 'others' => 0, 'otherGames' => 0, 'games' => 0],
    'payload: 空库的时间控制切片也是同一副形状');
foreach (['totals', 'record', 'activity', 'quality', 'openings', 'ratings'] as $block) {
    $assert(!isset($empty[$block]), "payload: 顶层不再放 {$block}（谁拿顶层渲染谁就在混算）");
}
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

// #457：连胜从旧到新数。和棋、输棋都断；未收官和没定色没有结果，不续也不断。
$streak = chess_stats_record(chess_stats_games([
    win($now - $day), win($now - 2 * $day), loss($now - 3 * $day),
    win($now - 4 * $day), win($now - 5 * $day), win($now - 6 * $day),
    raw(['finished_at' => $now - 7 * $day, 'result' => '*']),
    raw(['finished_at' => $now - 8 * $day, 'player_color' => null, 'result' => '1-0']),
], $window7))['streak'];
$assert($streak === ['best' => 3, 'current' => 2], 'streak: 最长三连胜、最近两连胜，无结果的对局不算断');
$drawStreak = chess_stats_streak(chess_stats_games([
    win($now - $day),
    raw(['finished_at' => $now - 2 * $day, 'result' => '1/2-1/2']),
    win($now - 3 * $day),
], $window7));
$assert($drawStreak === ['best' => 1, 'current' => 1], 'streak: 和棋把连胜打断');

// #457：对手等级分按胜负拆开平均。只有三盘带分才达标；没有就是「没记录」，不是 0 分。
$opponents = chess_stats_record(chess_stats_games([
    uploaded($now - $day, ['opponent_rating' => 1500]),
    uploaded($now - 2 * $day, ['opponent_rating' => 1700]),
    uploaded($now - 3 * $day, ['result' => '0-1', 'opponent_rating' => 1200]),
    uploaded($now - 4 * $day, ['opponent_rating' => null]),
    uploaded($now - 5 * $day, ['opponent_rating' => 'abc']),
], $window7), 'imported')['opponents'];
$assert($opponents['ready'] === true && $opponents['games'] === 3, 'opponents: 三盘带对手分就够拆');
$assert($opponents['byResult']['win'] === ['games' => 2, 'avg' => 1600], 'opponents: 胜局平均对手分');
$assert($opponents['byResult']['draw'] === ['games' => 0, 'avg' => null], 'opponents: 没有和局就是 0 盘，不补均值');
$assert($opponents['byResult']['loss'] === ['games' => 1, 'avg' => 1200], 'opponents: 负局平均对手分');
$fewOpponents = chess_stats_record(chess_stats_games([uploaded($now - $day, ['opponent_rating' => 1400])], $window7), 'imported')['opponents'];
$assert($fewOpponents['ready'] === false && $fewOpponents['reason'] === 'too_few_games', 'opponents: 一盘不冒充均值');
$noneImported = chess_stats_record(chess_stats_games([uploaded($now - $day)], $window7), 'imported')['opponents'];
$assert($noneImported['reason'] === 'no_imported_opponent_ratings', 'opponents: 上传那栏没读到 Elo 的说法');
$nonePlayed = chess_stats_record(chess_stats_games([win($now - $day)], $window7), 'played')['opponents'];
$assert($nonePlayed['reason'] === 'no_opponent_ratings', 'opponents: 平台那栏没记录对手分的说法');
$assert(chess_stats_row(raw(['opponent_rating' => 99]))['opponentRating'] === null, 'row: 越界的对手分当没记录');
$assert(chess_stats_row(raw(['opponent_rating' => '1650']))['opponentRating'] === 1650, 'row: 字符串数字也认');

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
// 趋势点从旧到新：40 分那盘 1 个错着 / 20 手 = 0.5，60 分那盘 0，80 分那盘 6/40 = 1.5。
$assert($quality['trend']['points'][0]['errorsPer10'] === 0.5
    && $quality['trend']['points'][1]['errorsPer10'] === 0.0
    && $quality['trend']['points'][2]['errorsPer10'] === 1.5, 'quality: 趋势点带每 10 手失误率');

$errorsOnly = chess_stats_quality(chess_stats_games([
    raw(['finished_at' => $now - $day, 'blunders' => 2, 'ply_count' => 10]),
    raw(['finished_at' => $now - $day - 3600000, 'blunders' => 0, 'ply_count' => 10]),
    raw(['finished_at' => $now - 2 * $day, 'inaccuracies' => 1, 'ply_count' => 20]),
], $window7), $window7, 0);
$assert($errorsOnly['trend']['ready'] === true, 'quality: 有复盘没准确率也能画错着趋势');
$assert($errorsOnly['trend']['points'][1]['accuracy'] === null
    && $errorsOnly['trend']['points'][1]['errorsPer10'] === 1.0, 'quality: 准确率缺了也不耽误失误率');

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

// 两条线各归各的账：上传带来的点（origin=imported）不能悄悄改平台那一栏的曲线。
$splitPoints = [
    ['recorded_at' => $now - 3 * $day, 'rating' => 1200, 'source' => 'puzzle', 'origin' => 'played'],
    ['recorded_at' => $now - 2 * $day, 'rating' => 1250, 'source' => 'puzzle', 'origin' => 'played'],
    ['recorded_at' => $now - $day, 'rating' => 1500, 'source' => 'self', 'origin' => 'imported'],
    ['recorded_at' => $now, 'rating' => 1550, 'source' => 'self', 'origin' => 'imported'],
];
$importedCurve = chess_stats_ratings($splitPoints, CHESS_STATS_ORIGIN_IMPORTED);
$assert($importedCurve['ready'] === true && $importedCurve['points'] === 2, 'ratings: 上传那一栏只收上传带来的点');
$assert(count($importedCurve['series']) === 1 && $importedCurve['series'][0]['source'] === 'self', 'ratings: 平台上的题库分不进上传那一栏');
$assert($importedCurve['series'][0]['change'] === 50 && $importedCurve['peak'] === 1550, 'ratings: 上传那条线的变化值与最高分只按自己的点算');
$playedCurve = chess_stats_ratings($splitPoints, CHESS_STATS_ORIGIN_PLAYED);
$assert($playedCurve['points'] === 2 && $playedCurve['series'][0]['source'] === 'puzzle' && $playedCurve['peak'] === 1250,
    'ratings: 平台那一栏的曲线不受上传影响');
$assert(chess_stats_ratings($splitPoints, CHESS_STATS_ORIGIN_ALL)['points'] === 4, 'ratings: 合起来那一档两边的点都算');
$assert(chess_stats_ratings($splitPoints, CHESS_STATS_ORIGIN_IMPORTED)['reason'] === null, 'ratings: 有点就不报空态');
$assert(chess_stats_ratings([['recorded_at' => $now, 'rating' => 1500, 'source' => 'self', 'origin' => 'imported']],
    CHESS_STATS_ORIGIN_PLAYED)['reason'] === 'no_rating_points', 'ratings: 平台那一栏没有上传来的点可画');

$payload = chess_stats_payload(
    [win($now - $day, 'b'), win($now - 2 * $day, 'b')],
    [['recorded_at' => $now - $day, 'rating' => 1200, 'source' => 'puzzle'], ['recorded_at' => $now, 'rating' => 1260, 'source' => 'puzzle']],
    chess_stats_window_for(7, $now),
    -120,
    true
);
$assert($payload['ok'] === true && $payload['signedIn'] === true, 'payload: 登录态写进响应');
$assert($payload['range'] === 7 && $payload['tzOffsetMinutes'] === -120, 'payload: 回显用的范围与时区');
$assert($payload['sources']['all']['totals']['games'] === 2 && $payload['sources']['all']['totals']['moves'] === 40, 'payload: 总量与手数');
$assert($payload['sources']['all']['totals']['truncated'] === false, 'payload: 没取满不说截断');
$assert($payload['thresholds']['trend'] === CHESS_STATS_TREND_MIN, 'payload: 阈值随响应下发，界面不写死');
$assert($payload['sources']['all']['ratings']['series'][0]['change'] === 60, 'payload: 等级分曲线进响应');
$assert($payload['sources']['all']['record']['byControl']['games'] === 2 && $payload['sources']['all']['record']['byControl']['lines'][0]['control'] === null,
    'payload: 时间控制切片进响应，没记时限的对局算不限时');

$many = [];
for ($i = 0; $i <= CHESS_STATS_GAME_LIMIT; $i++) {
    $many[] = win($now - $i);
}
$cut = chess_stats_payload($many, [], chess_stats_window_for(0, $now), 0, true);
$assert($cut['sources']['all']['totals']['truncated'] === true && $cut['sources']['all']['totals']['games'] === CHESS_STATS_GAME_LIMIT,
    'payload: 超过上限要标 truncated');

// ---- #493 的三种形状：只有上传行 / 平台+上传混合 / 上传但全未分析 ----
$onlyImported = chess_stats_payload(
    [uploaded($now - $day), uploaded($now - 2 * $day)],
    [],
    chess_stats_window_for(7, $now),
    0,
    true
);
$assert($onlyImported['sources']['played']['totals']['games'] === 0
    && $onlyImported['sources']['played']['totals']['reason'] === 'no_games', 'sources: 只有上传行时平台那一栏是空的');
$assert($onlyImported['sources']['imported']['totals']['games'] === 2, 'sources: 只有上传行时上传那一栏数得出 2 盘');
$assert($onlyImported['sources']['all']['totals']['games'] === 2, 'sources: 合起来那一档照样是 2 盘');
$assert($onlyImported['sources']['imported']['quality']['ready'] === false
    && $onlyImported['sources']['imported']['quality']['reason'] === 'imported_not_analyzed',
    'sources: 上传但没跑过分析 → imported_not_analyzed，不显示成 0 错着');
$assert($onlyImported['sources']['imported']['quality']['trend']['reason'] === 'imported_not_analyzed',
    'sources: 上传那一栏的准确率趋势也说同一句');
$assert($onlyImported['sources']['played']['quality']['reason'] === 'no_games',
    'sources: 平台那一栏没棋，不能跟着说成没复盘过');

$mixed = chess_stats_payload(
    [win($now - $day), win($now - 2 * $day), uploaded($now - 3 * $day), uploaded($now - 4 * $day), uploaded($now - 5 * $day)],
    [],
    chess_stats_window_for(7, $now),
    0,
    true
);
$assert($mixed['sources']['played']['totals']['games'] === 2 && $mixed['sources']['imported']['totals']['games'] === 3
    && $mixed['sources']['all']['totals']['games'] === 5, 'sources: 混合时两档各数各的');
foreach (['totals', 'record', 'activity', 'quality', 'openings'] as $block) {
    $assert($mixed['sources']['played'][$block]['games'] + $mixed['sources']['imported'][$block]['games']
        === $mixed['sources']['all'][$block]['games'], "sources: $block 两档加起来等于合起来那一档");
}
$assert($mixed['sources']['played']['quality']['reason'] === 'no_analyzed_games'
    && $mixed['sources']['imported']['quality']['reason'] === 'imported_not_analyzed',
    'sources: 混合时两栏的空态各说各的');
$assert($mixed['sources']['imported']['record']['byMode'] === ['computer' => 0, 'local' => 0, 'online' => 0],
    'sources: 上传的棋谱 mode 是 NULL，不进任何模式的账');

$analyzedImport = chess_stats_payload(
    [uploaded($now - $day, ['accuracy' => 70, 'blunders' => 1, 'mistakes' => 0, 'inaccuracies' => 0])],
    [],
    chess_stats_window_for(7, $now),
    0,
    true
);
$assert($analyzedImport['sources']['imported']['quality']['ready'] === true
    && $analyzedImport['sources']['imported']['quality']['reason'] === null,
    'sources: 上传的分析跑过之后不再报 imported_not_analyzed');

// 响应里两档的曲线各带各的点：上传那一栏多出来的点不能渗进平台那一栏。
$splitPayload = chess_stats_payload([win($now - $day)], $splitPoints, chess_stats_window_for(7, $now), 0, true);
$assert($splitPayload['sources']['played']['ratings']['points'] === 2
    && $splitPayload['sources']['imported']['ratings']['points'] === 2
    && $splitPayload['sources']['all']['ratings']['points'] === 4,
    'sources: 响应里三档的等级分曲线各带各的点');

echo $failures ? "FAIL:\n  " . implode("\n  ", $failures) . "\n" : "OK: $checks stats checks\n";
exit($failures ? 1 : 0);
