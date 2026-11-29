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
$row['payload'] = json_encode($marked);
$assert(chess_library_game($row) === $marked, 'stored v2 payload preserves provenance when listed');

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo "OK: {$checks} library checks\n";
