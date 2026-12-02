<?php

require_once __DIR__ . '/../v1/chess_library_core.php';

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
        'v' => 2,
        'id' => 'g1',
        'at' => 1000,
        'mode' => 'computer',
        'level' => 'medium',
        'sans' => ['e4', 'e5'],
        'result' => '1-0',
        'white' => 'Player',
        'black' => 'Computer',
        'control' => [300000, 3000],
        'termination' => 'normal',
        'startFen' => null,
        'variations' => [],
        'review' => null,
        'revision' => 2000,
    ], $over);
};

$game = chess_library_validate($good());
$assert($game !== null, 'valid v2 record is accepted');
$assert($game['startFen'] === null && $game['variations'] === [] && $game['review'] === null, 'optional v2 fields default safely');
$assert($game['control'] === [300000, 3000] && $game['revision'] === 2000, 'clock and revision survive validation');

$legacy = chess_library_validate($good([
    'v' => 1,
    'startFen' => '8/8/8/8/8/8/8/8 w - - 0 1',
    'variations' => [['branchIndex' => 1, 'moves' => ['d4'], 'children' => []]],
    'revision' => null,
]));
$assert($legacy !== null, 'legacy v1 record is accepted');
$assert($legacy['v'] === 2 && $legacy['startFen'] === null && $legacy['variations'] === [], 'v1 extras cannot invent lost position or branches');
$assert($legacy['revision'] === 1000, 'legacy revision defaults to finished time');
$assert($legacy['legacy'] === true, 'v1 normalization preserves legacy provenance');
$assert($game['legacy'] === false, 'ordinary v2 records are not marked legacy');
$marked = chess_library_validate($good(['legacy' => true]));
$assert($marked['legacy'] === true, 'v2 payload preserves an explicit legacy marker');
$assert(chess_library_validate(json_decode(json_encode($marked), true)) === $marked, 'legacy marker survives payload storage round trip');
$assert(chess_library_validate($good(['legacy' => 'true'])) === null, 'non-boolean legacy marker is rejected');
$assert(chess_library_validate($good(['legacy' => 1])) === null, 'integer legacy marker is rejected');

$full = chess_library_validate($good([
    'startFen' => '8/8/8/8/8/8/8/8 w - - 0 1',
    'variations' => [[
        'branchIndex' => 1,
        'moves' => ['d4'],
        'children' => [['branchIndex' => 2, 'moves' => ['d5'], 'children' => []]],
    ]],
    'review' => [
        'sans' => ['e4', 'e5'],
        'fens' => [str_repeat('x', 100), str_repeat('x', 100), str_repeat('x', 100)],
        'results' => [
            ['classification' => 'best', 'loss' => 0, 'ply' => 0],
            ['classification' => 'mistake', 'evalBefore' => 0.5, 'ply' => 1],
        ],
    ],
]));
$assert($full !== null, 'starting FEN, nested branches and review are accepted together');
$assert($full['variations'][0]['children'][0]['moves'] === ['d5'], 'nested branch order is preserved');
$assert($full['review']['results'][1]['classification'] === 'mistake', 'review classifications are preserved');

foreach ([
    [['v' => 3], 'unsupported version'],
    [['sans' => []], 'empty main line'],
    [['revision' => 0], 'non-positive revision'],
    [['control' => [300000]], 'short clock pair'],
    [['startFen' => str_repeat('x', 101)], 'overlong starting FEN'],
    [['variations' => [['branchIndex' => -1, 'moves' => ['d4'], 'children' => []]]], 'negative branch index'],
    [['variations' => [['branchIndex' => 1, 'moves' => [], 'children' => []]]], 'empty branch'],
] as [$over, $label]) {
    $assert(chess_library_validate($good($over)) === null, $label . ' is rejected');
}

$review = ['sans' => ['e4', 'e5'], 'fens' => ['a', 'b', 'c'], 'results' => [['classification' => 'best'], ['classification' => 'good']]];
foreach ([
    ['sans' => ['d4', 'd5']],
    ['fens' => ['a', 'b']],
    ['results' => [['classification' => 'best']]],
    ['results' => [['classification' => 'best'], ['classification' => 'unknown']]],
    ['results' => [['classification' => 'best', 'ply' => 1], ['classification' => 'good']]],
    ['results' => [['classification' => 'best', 'loss' => INF], ['classification' => 'good']]],
] as $over) {
    $assert(chess_library_validate($good(['review' => array_replace($review, $over)])) === null, 'invalid review is rejected');
}

$row = [
    'game_id' => 'old', 'finished_at' => '1000', 'mode' => 'local', 'level' => null,
    'sans' => '["e4","e5"]', 'result' => '*', 'white_name' => 'A', 'black_name' => 'B',
    'control_initial' => null, 'control_increment' => null, 'termination' => 'unfinished', 'revision' => 3000,
];
$oldGame = chess_library_game($row);
$assert($oldGame['id'] === 'old', 'legacy SQL row without payload is read as v2');
$assert($oldGame['legacy'] === true, 'legacy SQL fallback preserves provenance');
$assert(array_key_exists('opening', $oldGame) && $oldGame['opening'] === null, 'a row archived before the opening label reads back without one');
$row['payload'] = json_encode($marked);
$assert(chess_library_game($row) === $marked, 'stored v2 payload preserves provenance when listed');

// 存档字段：开局标签（客户端算出来的）+ 复盘聚合（服务端算出来的）
$assert(chess_library_validate($good(['opening' => ['eco' => 'C50', 'name' => '意大利开局']]))['opening']
    === ['eco' => 'C50', 'name' => '意大利开局'], 'a recognised opening is kept on the archive');
$roundTrip = chess_library_validate(json_decode(json_encode($good([
    'opening' => ['eco' => 'C50', 'name' => 'Italian Game', 'officialName' => 'Italian Game'],
])), true));
$assert($roundTrip['opening'] === ['eco' => 'C50', 'name' => 'Italian Game'], 'extra opening keys are dropped, not stored');
foreach ([
    ['eco' => 'c50', 'name' => 'Italian Game'],
    ['eco' => 'F00', 'name' => 'Outside ECO'],
    ['eco' => 'A000', 'name' => 'Too long'],
    ['eco' => 'C50', 'name' => ''],
    ['eco' => 'C50', 'name' => str_repeat('x', 121)],
    ['eco' => 50, 'name' => 'Italian Game'],
    ['eco' => 'C50'],
    'not an object',
] as $over) {
    $assert(chess_library_validate($good(['opening' => $over]))['opening'] === null, 'unusable opening label is dropped: ' . json_encode($over));
}
$assert(chess_library_validate($good(['v' => 1, 'opening' => ['eco' => 'C50', 'name' => 'Italian Game']]))['opening'] === null, 'v1 archives carry no opening label');

// 我方颜色：胜负要归到「我」头上才有战绩，认不出来只能当不知道
$assert(chess_library_validate($good(['color' => 'b']))['color'] === 'b', 'the archived side is kept');
$assert(chess_library_validate($good())['color'] === null, 'an archive from before the side field reads back unknown');
foreach (['w ', 'white', 'W', null, 1, ['w']] as $over) {
    $assert(chess_library_validate($good(['color' => $over]))['color'] === null, 'unusable side is dropped: ' . json_encode($over));
}
$sideRoundTrip = chess_library_validate(json_decode(json_encode($good(['color' => 'w'])), true));
$assert($sideRoundTrip['color'] === 'w', 'the side survives a JSON round trip');

$withReview = chess_library_validate($good([
    'sans' => ['e4', 'e5', 'Nf3', 'Nc6'],
    'opening' => ['eco' => 'C50', 'name' => '意大利开局'],
    'review' => [
        'sans' => ['e4', 'e5', 'Nf3', 'Nc6'],
        'fens' => ['rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1', 'b', 'c', 'd', 'e'],
        'results' => [
            ['classification' => 'best', 'loss' => 0],
            ['classification' => 'inaccuracy', 'loss' => 30],
            ['classification' => 'mistake', 'loss' => 100],
            ['classification' => 'blunder', 'loss' => 400],
        ],
    ],
]));
$stats = chess_library_stats($withReview);
$assert($stats['plyCount'] === 4, 'ply count comes from the recorded main line');
$assert($stats['openingEco'] === 'C50' && $stats['openingName'] === '意大利开局', 'opening label is promoted to its own column value');
$assert($stats['blunders'] === 1 && $stats['mistakes'] === 1 && $stats['inaccuracies'] === 1, 'classification counts are derived server side');
// 每手 100 - loss/2：100、85、50、0 → 平均 58.75，和前端 computeAccuracy 的 overall 同式
$assert($stats['accuracy'] === 59, 'accuracy averages the per-move loss scores and rounds');
$unanalyzed = chess_library_stats(chess_library_validate($good(['opening' => ['eco' => 'B00', 'name' => '王兵开局']])));
$assert($unanalyzed['accuracy'] === null && $unanalyzed['blunders'] === null && $unanalyzed['mistakes'] === null
    && $unanalyzed['inaccuracies'] === null, 'an unreviewed game stores no analysis numbers at all');
$assert($unanalyzed['plyCount'] === 2 && $unanalyzed['openingEco'] === 'B00', 'ply count and opening survive without a review');
$noLoss = chess_library_stats(chess_library_validate($good([
    'review' => [
        'sans' => ['e4', 'e5'],
        'fens' => ['a', 'b', 'c'],
        'results' => [['classification' => 'best'], ['classification' => 'blunder']],
    ],
])));
$assert($noLoss['accuracy'] === null && $noLoss['blunders'] === 1, 'classifications count even when the engine gave no loss');
$assert(chess_library_stats($oldGame)['plyCount'] === 2, 'stats work on a legacy row rebuilt from columns');

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo "OK: {$checks} library checks\n";
