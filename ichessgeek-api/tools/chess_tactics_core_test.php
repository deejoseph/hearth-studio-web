<?php

require_once __DIR__ . '/../v1/chess_tactics_core.php';

$checks = 0;
$failures = [];
$assert = static function ($condition, $label) use (&$checks, &$failures) {
    $checks++;
    if (!$condition) {
        $failures[] = $label;
    }
};

$good = static function (array $over = []) {
    return array_merge([
        'id' => 't1',
        'title' => '后翼弃兵主线',
        'note' => null,
        'kind' => 'game',
        'startFen' => null,
        'sans' => ['d4', 'd5', 'c4'],
        'variations' => [],
        'opening' => null,
        'addedAt' => 1000,
    ], $over);
};

$item = chess_tactics_validate($good());
$assert($item !== null, 'valid game item is accepted');
$assert($item['plyCount'] === 3 && $item['branchCount'] === 0, 'counts are computed from the moves');
$assert($item['note'] === null && $item['startFen'] === null && $item['opening'] === null, 'optional fields default to null');

$branchy = chess_tactics_validate($good([
    'startFen' => '8/8/8/8/8/8/8/8 w - - 0 1',
    'variations' => [[
        'branchIndex' => 1,
        'moves' => ['cxd5'],
        'children' => [['branchIndex' => 0, 'moves' => ['Nf3'], 'children' => []]],
    ]],
    'opening' => ['eco' => 'D06', 'name' => '后翼弃兵'],
]));
$assert($branchy !== null, 'start FEN, nested branches and opening are accepted together');
$assert($branchy['branchCount'] === 2, 'nested branches count every node');
$assert($branchy['variations'][0]['children'][0]['moves'] === ['Nf3'], 'branch order is preserved');
$assert($branchy['opening'] === ['eco' => 'D06', 'name' => '后翼弃兵'], 'opening label is kept');

$position = chess_tactics_validate($good([
    'kind' => 'position',
    'sans' => [],
    'variations' => [],
    'startFen' => '8/8/8/8/8/8/8/8 w - - 0 1',
]));
$assert($position !== null && $position['plyCount'] === 0, 'a bare position is accepted with zero plies');

$tidy = chess_tactics_validate($good(['title' => '  练这个  ', 'note' => '  从王翼进攻  ']));
$assert($tidy['title'] === '练这个' && $tidy['note'] === '从王翼进攻', 'title and note are trimmed');
$assert(chess_tactics_validate($good(['note' => '   ']))['note'] === null, 'a blank note becomes null');

// 长度按「字」量：80 个汉字能过，81 个不行 —— VARCHAR(80) 也是按字符算的
$assert(chess_tactics_validate($good(['title' => str_repeat('局', 80)])) !== null, 'an 80-character title fits');
$assert(chess_tactics_validate($good(['title' => str_repeat('局', 81)])) === null, 'an 81-character title is rejected');
$assert(chess_tactics_validate($good(['note' => str_repeat('练', 1000)])) !== null, 'a 1000-character note fits');
$assert(chess_tactics_validate($good(['note' => str_repeat('练', 1001)])) === null, 'a 1001-character note is rejected');

$assert(chess_tactics_validate(null) === null, 'a non-array body is rejected');
foreach ([
    [['id' => ''], 'empty id'],
    [['id' => str_repeat('x', 41)], 'overlong id'],
    [['id' => 7], 'numeric id'],
    [['title' => ''], 'empty title'],
    [['title' => '   '], 'blank title'],
    [['title' => 7], 'numeric title'],
    [['note' => 7], 'numeric note'],
    [['kind' => 'opening'], 'unknown kind'],
    [['addedAt' => 0], 'zero addedAt'],
    [['addedAt' => -5], 'negative addedAt'],
    [['addedAt' => 1000.5], 'fractional addedAt'],
    [['startFen' => str_repeat('x', 101)], 'overlong start FEN'],
    [['sans' => []], 'game without a mainline'],
    [['sans' => array_fill(0, 1001, 'e4')], 'mainline over 1000 plies'],
    [['kind' => 'position'], 'position without a FEN'],
    [['kind' => 'position', 'startFen' => '8/8/8/8/8/8/8/8 w - - 0 1', 'sans' => ['e4'], 'variations' => []], 'position with mainline moves'],
    [['kind' => 'position', 'startFen' => '8/8/8/8/8/8/8/8 w - - 0 1', 'sans' => [], 'variations' => [['branchIndex' => 0, 'moves' => ['e4'], 'children' => []]]], 'position with branches'],
    [['variations' => [['branchIndex' => -1, 'moves' => ['e4'], 'children' => []]]], 'negative branch index'],
    [['variations' => [['branchIndex' => 0, 'moves' => [], 'children' => []]]], 'empty branch'],
] as [$over, $label]) {
    $assert(chess_tactics_validate($good($over)) === null, $label . ' is rejected');
}

$many = [];
for ($i = 0; $i < 501; $i++) {
    $many[] = ['branchIndex' => $i, 'moves' => ['e4'], 'children' => []];
}
$assert(chess_tactics_validate($good(['variations' => $many])) === null, 'more than 500 branch nodes is rejected');

// 开局标签坏了只丢标签，不丢这条资料 —— 和棋谱库同一口径
foreach ([
    ['eco' => 'd06', 'name' => '后翼弃兵'],
    ['eco' => 'F00', 'name' => '不在 ECO 里'],
    ['eco' => 'D06', 'name' => ''],
    ['eco' => 7, 'name' => '后翼弃兵'],
    ['eco' => 'D06'],
    'not an object',
] as $over) {
    $assert(chess_tactics_validate($good(['opening' => $over]))['opening'] === null, 'unusable opening label is dropped: ' . json_encode($over));
}

$row = [
    'item_id' => 't1',
    'title' => '后翼弃兵主线',
    'note' => null,
    'kind' => 'game',
    'start_fen' => null,
    'sans' => '["d4","d5","c4"]',
    'variations' => '[]',
    'opening_eco' => 'D06',
    'opening_name' => '后翼弃兵',
    'ply_count' => 3,
    'branch_count' => 0,
    'added_at' => 1000,
];
$summary = chess_tactics_summary($row);
$assert($summary['opening'] === ['eco' => 'D06', 'name' => '后翼弃兵'], 'summary promotes the opening columns');
$assert($summary['plyCount'] === 3 && $summary['addedAt'] === 1000, 'summary keeps the counts and the timestamp');
$assert($summary['note'] === null, 'summary keeps an empty note empty');
$bare = array_merge($row, ['opening_eco' => null, 'opening_name' => null]);
$assert(chess_tactics_summary($bare)['opening'] === null, 'a row without opening columns reads back with no label');

$full = chess_tactics_item($row);
$assert($full !== null && $full['sans'] === ['d4', 'd5', 'c4'] && $full['plyCount'] === 3, 'a stored row rebuilds into a full item');
$assert($full['opening']['eco'] === 'D06', 'the stored opening survives the trip');
$broken = array_merge($row, ['sans' => 'not json']);
$assert(chess_tactics_item($broken) === null, 'a row with unreadable moves reads back as null');
$positionRow = array_merge($row, ['kind' => 'position', 'sans' => '[]', 'start_fen' => '8/8/8/8/8/8/8/8 w - - 0 1', 'ply_count' => 0]);
$assert(chess_tactics_item($positionRow) !== null, 'a stored position rebuilds into a full item');
$saved = chess_tactics_validate($good(['opening' => ['eco' => 'D06', 'name' => '后翼弃兵']]));
$roundTrip = chess_tactics_item([
    'item_id' => $saved['id'],
    'title' => $saved['title'],
    'note' => $saved['note'],
    'kind' => $saved['kind'],
    'start_fen' => $saved['startFen'],
    'sans' => json_encode($saved['sans']),
    'variations' => json_encode($saved['variations']),
    'opening_eco' => $saved['opening']['eco'],
    'opening_name' => $saved['opening']['name'],
    'ply_count' => $saved['plyCount'],
    'branch_count' => $saved['branchCount'],
    'added_at' => $saved['addedAt'],
]);
$assert($roundTrip === $saved, 'a saved item survives a storage round trip unchanged');

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo "OK: {$checks} tactics checks\n";
