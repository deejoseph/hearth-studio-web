<?php

require_once __DIR__ . '/../v1/chess_library_backfill_core.php';

$checks = 0;
$failures = [];
$assert = static function ($condition, $label) use (&$checks, &$failures) {
    $checks++;
    if (!$condition) {
        $failures[] = $label;
    }
};

// mysqli 取回来的每个值都是字符串（NULL 除外），测试得按这个形状喂，不然测不出 '0' 和 0 的区别
$row = static function (array $over = []) {
    return array_merge([
        'game_id' => 'g1',
        'finished_at' => '1700000000000',
        'mode' => 'computer',
        'level' => '0',
        'sans' => '["e4","e5","Nf3","Nc6"]',
        'result' => '1-0',
        'white_name' => 'Player',
        'black_name' => 'Computer (Medium)',
        'control_initial' => '300000',
        'control_increment' => '300',
        'termination' => 'normal',
        'payload' => null,
        'revision' => '1700000000000',
        'ply_count' => '0',
        'opening_eco' => null,
        'opening_name' => null,
        'accuracy' => null,
        'blunders' => null,
        'mistakes' => null,
        'inaccuracies' => null,
        'player_color' => null,
    ], $over);
};

$apply = static function (array $row, array $patch) {
    foreach ($patch as $column => $value) {
        $row[$column] = $value === null ? null : (string) $value;
    }
    return $row;
};

// 1) 加列之前存的电脑局：手数、难度名、我方颜色全靠回填捞回来
$legacy = $row();
$patch = chess_backfill_patch($legacy, 'Joe');
$assert($patch !== null, 'a pre-analysis library row is readable');
$assert(($patch['ply_count'] ?? null) === 4, 'ply count is rebuilt from the recorded main line');
$assert(($patch['level'] ?? null) === 'medium', 'the difficulty name comes back from the opponent name');
$assert(($patch['player_color'] ?? null) === 'w', 'the human side is recognised as white');
$assert(!array_key_exists('accuracy', $patch) && !array_key_exists('blunders', $patch), 'a game with no review keeps the analysis columns NULL');
$assert(($patch['opening_eco'] ?? null) === null && !array_key_exists('opening_eco', $patch), 'no opening label is invented');

// 2) 幂等：补完再跑一遍，不该再写任何东西
$assert(chess_backfill_patch($apply($legacy, $patch), 'Joe') === [], 'backfill is idempotent once applied');

// 3) 存档里带复盘：分析数字由服务端从 review 里算，跟 chess_library_stats 同一个口径
$reviewPayload = [
    'v' => 2,
    'id' => 'g2',
    'at' => 1700000000000,
    'mode' => 'computer',
    'level' => 'hard',
    'sans' => ['e4', 'e5', 'Nf3', 'Nc6'],
    'result' => '0-1',
    'white' => 'Player',
    'black' => 'Computer (Hard)',
    'control' => [300000, 300],
    'termination' => 'normal',
    'startFen' => null,
    'variations' => [],
    'opening' => ['eco' => 'C50', 'name' => '意大利开局'],
    'review' => [
        'sans' => ['e4', 'e5', 'Nf3', 'Nc6'],
        'fens' => ['a', 'b', 'c', 'd', 'e'],
        'results' => [
            ['classification' => 'best', 'loss' => 0],
            ['classification' => 'inaccuracy', 'loss' => 30],
            ['classification' => 'mistake', 'loss' => 100],
            ['classification' => 'blunder', 'loss' => 400],
        ],
    ],
    'revision' => 1700000000000,
];
$analyzed = chess_backfill_patch($row([
    'game_id' => 'g2',
    'level' => null,
    'payload' => json_encode($reviewPayload, JSON_UNESCAPED_UNICODE),
]), 'Joe');
$assert($analyzed['accuracy'] === 59, 'accuracy is re-derived server side, not trusted from the client');
$assert($analyzed['blunders'] === 1 && $analyzed['mistakes'] === 1 && $analyzed['inaccuracies'] === 1, 'classification counts are backfilled');
$assert($analyzed['opening_eco'] === 'C50' && $analyzed['opening_name'] === '意大利开局', 'the archived opening label is promoted to its columns');
$assert($analyzed['player_color'] === 'w', 'a payload from before the colour field still gets a side');
$assert($analyzed['level'] === 'hard', 'the difficulty comes from the archive, not the column that was written as 0');

// 4) payload 已经修好的行不该被再动一次
$fixed = $apply($row(['payload' => json_encode($reviewPayload, JSON_UNESCAPED_UNICODE)]), $analyzed);
$assert(chess_backfill_patch($fixed, 'Joe') === [], 'a row whose columns already agree with its archive is left alone');

// 5) 在线对局按账号昵称认颜色：只有一边对得上才算认出来
$online = ['mode' => 'online', 'level' => null, 'white_name' => 'Joe', 'black_name' => 'Wei'];
$assert(chess_backfill_patch($row($online), 'Joe')['player_color'] === 'w', 'an online game is matched by the account nickname');
$assert(!array_key_exists('player_color', chess_backfill_patch($row(array_replace($online, ['white_name' => 'Wei'])), 'Joe')), 'a nickname that matches neither side is left unknown');
$assert(!array_key_exists('player_color', chess_backfill_patch($row(array_replace($online, ['white_name' => 'Joe', 'black_name' => 'Joe'])), 'Joe')), 'both sides answering to the same nickname stays unknown');
$assert(!array_key_exists('player_color', chess_backfill_patch($row($online), '')), 'no nickname to match against');
$assert(!array_key_exists('player_color', chess_backfill_patch($row(array_replace($online, ['white_name' => 'Joe Bloggs'])), 'Jo')), 'a nickname that is only part of a name is not a match');

// 6) 讲解模式两边是同一个人，按设计留空
$local = ['mode' => 'local', 'level' => null, 'white_name' => 'Player 1', 'black_name' => 'Player 2', 'result' => '*'];
$localPatch = chess_backfill_patch($row($local), 'Joe');
$assert(!array_key_exists('player_color', $localPatch), 'a commentary game gets no side');
$assert($localPatch['ply_count'] === 4, 'a commentary game still needs its ply count');

// 7) 名字里带 Computer 但不像引擎行的，不许当成对手方
$tricky = chess_backfill_patch($row(['white_name' => 'ComputerPlayer', 'black_name' => 'Joe']), 'Joe');
$assert(!array_key_exists('player_color', $tricky), 'a nickname that merely starts with Computer is not the engine');

// 8) 空字符串的旧值要写成 NULL，不然统计端点按有值处理
$empty = $row(['mode' => 'local', 'level' => '', 'player_color' => '', 'opening_eco' => '']);
$emptyPatch = chess_backfill_patch($empty, 'Joe');
$assert(array_key_exists('level', $emptyPatch) && $emptyPatch['level'] === null, 'an empty difficulty is stored as NULL');
$assert(array_key_exists('player_color', $emptyPatch) && $emptyPatch['player_color'] === null, 'an empty side is stored as NULL');
$assert(array_key_exists('opening_eco', $emptyPatch) && $emptyPatch['opening_eco'] === null, 'an empty ECO code is stored as NULL');
$assert(chess_backfill_patch($apply($empty, $emptyPatch), 'Joe') === [], 'empty-to-NULL repair does not repeat itself');

// 9) 读不出来的行只能跳过：猜一份棋谱不如不动它
$assert(chess_backfill_patch($row(['mode' => 'bogus']), 'Joe') === null, 'a row with an unknown mode is reported unreadable');
$assert(chess_backfill_patch($row(['sans' => '[]']), 'Joe') === null, 'a row with an empty main line is reported unreadable');
$assert(chess_backfill_patch($row(['sans' => 'not json']), 'Joe') === null, 'a row with an unparseable sans column is reported unreadable');
// level 被按整型绑坏过（'medium' 压成 0）：名字也认不出难度时，把坏值清成 NULL 而不是猜一个
$broken = chess_backfill_patch($row(['black_name' => 'Stockfish']), 'Joe');
$assert(array_key_exists('level', $broken) && $broken['level'] === null, 'an unusable difficulty with nothing to match is cleared, not guessed');
$assert(!array_key_exists('player_color', $broken), 'the same row gets no invented side');

// 10) 已经存着颜色时不覆盖客户端报的那一方
$assert(!array_key_exists('player_color', chess_backfill_patch($row(['player_color' => 'b']), 'Joe')), 'a stored side is kept');
// 数字列字符串与整数等价：'4' 对 4 不算差异
$assert(chess_backfill_patch($row(['ply_count' => '4', 'level' => 'medium', 'player_color' => 'w']), 'Joe') === [], 'already-correct numeric columns are not rewritten');

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo "OK: {$checks} backfill checks\n";
