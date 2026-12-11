<?php

require_once __DIR__ . '/../v1/chess_library_import_core.php';

$checks = 0;
$failures = [];
$assert = static function ($condition, $label) use (&$checks, &$failures) {
    $checks++;
    if (!$condition) {
        $failures[] = $label;
    }
};

$body = static function (array $over = []) {
    return array_merge([
        'v' => 2,
        'id' => 'imp-batch12345678-1',
        'at' => 1700000000000,
        'origin' => 'imported',
        'mode' => null,
        'sans' => ['1.e4', 'e5', '2.Nf3'],
        'result' => '1-0',
        'headerResult' => '1-0',
        'white' => 'Edward Dee',
        'black' => 'Rival',
        'control' => [300000, 3000],
        'termination' => 'normal',
        'startFen' => null,
        'variations' => [],
        'review' => null,
        'opening' => null,
        'importBatch' => 'batch12345678',
    ], $over);
};

// 1) 走法记号解析：真实导出里见过的写法都要认
$shape = static function ($token) {
    return chess_import_san_shape($token);
};
$assert($shape('e4')['to'] === chess_engine_square_to_index('e4'), 'plain pawn push parses');
$assert($shape('exd5')['fromFile'] === 4 && $shape('exd5')['to'] === chess_engine_square_to_index('d5'), 'pawn capture keeps its file');
$assert($shape('ed5')['fromFile'] === 4, 'a pawn capture written without x still parses');
$assert($shape('Nf3!?')['piece'] === 'N', 'annotation suffixes are stripped');
$assert($shape('Nf3$4')['piece'] === 'N', 'a glued NAG is stripped');
$assert($shape('1.e4')['to'] === chess_engine_square_to_index('e4'), 'a glued move number is stripped');
$assert($shape('12...e5')['to'] === chess_engine_square_to_index('e5'), 'a glued black move number is stripped');
$assert($shape('exd6e.p.')['to'] === chess_engine_square_to_index('d6'), 'a trailing e.p. is stripped');
$assert($shape('Nbd2')['fromFile'] === 1, 'file disambiguation parses');
$assert($shape('R1a3')['fromRank'] === 7, 'rank disambiguation parses');
$assert($shape('Qh4e1')['fromFile'] === 7 && $shape('Qh4e1')['fromRank'] === 4, 'full-square disambiguation parses');
$assert($shape('e8Q')['promotion'] === 'q', 'promotion without = parses');
$assert($shape('exd8Q+')['promotion'] === 'q', 'capture promotion without = parses');
$assert($shape('b8=Q')['promotion'] === 'q', 'standard promotion parses');
$assert($shape('O-O')['castle'] === 'k' && $shape('0-0')['castle'] === 'k' && $shape('o-o')['castle'] === 'k', 'all kingside castle spellings parse');
$assert($shape('O-O-O')['castle'] === 'q' && $shape('0-0-0#')['castle'] === 'q', 'all queenside castle spellings parse');
foreach (['Z0', '--', 'Q', 'e9', '1/2-1/2', '$1', 'nf3', 'e4 e5'] as $bad) {
    $assert($shape($bad) === null, 'non-SAN token is rejected: ' . $bad);
}

// 2) 重放：合法就换成规范 SAN，不合法指出第几手
$replay = chess_import_replay(['f3', 'e5', 'g4', 'Qh4#'], null);
$assert(($replay['sans'] ?? null) === ['f3', 'e5', 'g4', 'Qh4#'], "fool's mate replays");
$lenient = chess_import_replay(['f3', 'e5', 'g4', 'Qh4'], null);
$assert(($lenient['sans'][3] ?? null) === 'Qh4#', 'a missing mate mark is canonicalised, not rejected');
$castle = chess_import_replay(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', '0-0'], null);
$assert(($castle['sans'][6] ?? null) === 'O-O', 'zero-style castling replays to canonical O-O');
$longCastle = chess_import_replay(['O-O-O'], '7k/8/8/8/8/8/8/R3K3 w Q - 0 1');
$assert(($longCastle['sans'] ?? null) === ['O-O-O'], 'queenside castling from a custom position replays');
$promo = chess_import_replay(['b8=Q'], '7k/1P6/8/8/8/8/8/7K w - - 0 1');
$assert(($promo['sans'] ?? null) === ['b8=Q+'], 'promotion replays with its check mark');
$promoShort = chess_import_replay(['b8Q'], '7k/1P6/8/8/8/8/8/7K w - - 0 1');
$assert(($promoShort['sans'] ?? null) === ['b8=Q+'], 'promotion without = replays too');
$ep = chess_import_replay(['exd6e.p.'], '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2');
$assert(($ep['sans'] ?? null) === ['exd6'], 'an en-passant capture written e.p. replays');
$ambiguous = chess_import_replay(['Nd2'], '7k/8/8/8/8/8/8/1N2KN2 w - - 0 1');
$assert(($ambiguous['error'] ?? null) === 'replay' && $ambiguous['ply'] === 0 && $ambiguous['detail'] === 'ambiguous',
    'an under-disambiguated knight move is rejected, not guessed');
$disambiguated = chess_import_replay(['Nbd2'], '7k/8/8/8/8/8/8/1N2KN2 w - - 0 1');
$assert(($disambiguated['sans'] ?? null) === ['Nbd2'], 'the disambiguated form replays');
$illegal = chess_import_replay(['e4', 'e5', 'Qh5', 'Nc6', 'Qh5'], null);
$assert(($illegal['error'] ?? null) === 'replay' && $illegal['ply'] === 4 && $illegal['san'] === 'Qh5'
    && $illegal['detail'] === 'illegal', 'an illegal move points at its ply');
$notation = chess_import_replay(['e4', 'Z0'], null);
$assert(($notation['error'] ?? null) === 'replay' && $notation['ply'] === 1 && $notation['detail'] === 'notation',
    'an unreadable token points at its ply');
$badFen = chess_import_replay(['e4'], '8/8/8/8/8/8/8/8 w - - 0 1');
$assert(($badFen['error'] ?? null) === 'replay' && $badFen['ply'] === null && $badFen['detail'] === 'start_fen',
    'a broken starting FEN is called out separately');

// 3) 结果对账与颜色推断
$assert(chess_import_result_error('1-0', '1-0') === null, 'matching results pass');
$assert(chess_import_result_error('1-0', '0-1') === 'result_mismatch', 'a mismatched result is refused');
$assert(chess_import_result_error('1-0', null) === null, 'a missing header result is not a constraint');
$assert(chess_import_result_error('*', '1-0') === null && chess_import_result_error('1-0', '*') === null,
    'an unknown result never contradicts');
$assert(chess_import_result_error('0-1', '') === null, 'an empty header result is ignored');
$assert(chess_import_color('Edward Dee', 'Rival', ' edward dee ') === 'w', 'white is recognised case-insensitively');
$assert(chess_import_color('Rival', 'Edward Dee', 'Edward Dee') === 'b', 'black is recognised');
$assert(chess_import_color('Same', 'Same', 'Same') === null, 'two matching names stay unknown');
$assert(chess_import_color('A', 'B', 'C') === null, 'no match stays unknown');
$assert(chess_import_color('A', 'B', '') === null, 'an empty nickname stays unknown');
$assert(chess_import_color(null, 'B', 'B') === 'b', 'a missing white name does not break inference');

// 4) 整局验收：服务器说了算的字段都钉死
$checked = chess_library_import_game($body(['color' => 'b']), 'edward dee');
$game = $checked['game'] ?? null;
$assert($game !== null, 'a clean imported game is accepted');
$assert($game['origin'] === 'imported' && $game['mode'] === null && $game['level'] === null,
    'imports are stamped imported with no platform mode');
$assert($game['sans'] === ['e4', 'e5', 'Nf3'], 'raw tokens are replaced by canonical SAN');
$assert($game['color'] === 'w', 'the side is inferred from the header names, not trusted from the client');
$assert(($checked['batch'] ?? null) === 'batch12345678', 'the validated batch id comes back');
$assert(chess_library_validate(json_decode(json_encode($game), true)) === $game, 'the canonical game survives a JSON round trip');
$assert(chess_library_import_game($body(['mode' => 'computer']), 'x') === null, 'an imported game cannot claim a platform mode');
$assert(chess_library_import_game($body(['origin' => 'played']), 'x') === null, 'the import entry only takes imports');
$assert(chess_library_import_game($body(['importBatch' => 'BAD BATCH']), 'x') === null, 'a malformed batch id is refused');
$assert(chess_library_import_game($body(['importBatch' => null]), 'x') === null, 'a missing batch id is refused');
$assert(chess_library_import_game($body(['sans' => []]), 'x') === null, 'an empty move list is refused');
$assert(chess_library_import_game($body(['white' => str_repeat('x', 121)]), 'x') === null, 'an overlong player name is refused');
$mismatch = chess_library_import_game($body(['result' => '1-0', 'headerResult' => '0-1']), 'x');
$assert(($mismatch['error']['code'] ?? null) === 'result_mismatch', 'a result contradicting the header is refused');
$badMove = chess_library_import_game($body(['sans' => ['e4', 'Z0']]), 'x');
$assert(($badMove['error']['code'] ?? null) === 'replay' && $badMove['error']['ply'] === 1,
    'an unreadable move stops the whole game from being imported');

// 5) 额度账
$existing = [];
for ($i = 1; $i <= 48; $i++) {
    $existing[] = ['game_id' => 'g' . $i, 'at' => $i, 'white' => 'W' . $i, 'black' => 'B' . $i, 'origin' => 'played'];
}
$incoming = [];
for ($i = 0; $i < 50; $i++) {
    $incoming[] = ['id' => 'imp-batch12345678-' . ($i + 1), 'at' => 100 + $i, 'white' => 'X', 'black' => 'Y'];
}
$plan = chess_library_import_plan($existing, $incoming);
$assert($plan['used'] === 48 && $plan['incoming'] === 50 && $plan['already'] === 0, 'plan counts both sides');
$assert($plan['fit'] === 50 && count($plan['evict']) === 38 && $plan['drop'] === [],
    'the 48-used / 50-upload grid fits everything and squeezes out the 38 oldest');
$assert($plan['evict'][0]['at'] === 1 && $plan['evict'][37]['at'] === 38, 'evictions are listed oldest first');
$assert($plan['evict'][0]['white'] === 'W1' && $plan['evict'][0]['origin'] === 'played', 'evictions carry display names and origin');

$full = [];
for ($i = 0; $i < 60; $i++) {
    $full[] = ['id' => 'imp-batch12345678-' . ($i + 1), 'at' => 100 + $i, 'white' => 'X', 'black' => 'Y'];
}
$empty = chess_library_import_plan([], $full);
$assert($empty['fit'] === 60 && $empty['evict'] === [] && $empty['drop'] === [], 'a full batch fits an empty library');

$tie = chess_library_import_plan(
    [['game_id' => 'old1', 'at' => 100, 'white' => 'A', 'black' => 'B', 'origin' => 'played']],
    [['id' => 'imp-batch12345678-1', 'at' => 100, 'white' => 'X', 'black' => 'Y']],
    1
);
$assert(count($tie['evict']) === 1 && $tie['evict'][0]['gameId'] === 'old1' && $tie['fit'] === 1,
    'on equal timestamps the incoming game wins the slot');

$drop = chess_library_import_plan(
    [
        ['game_id' => 'e1', 'at' => 100, 'white' => 'A', 'black' => 'B', 'origin' => 'played'],
        ['game_id' => 'e2', 'at' => 200, 'white' => 'A', 'black' => 'B', 'origin' => 'played'],
        ['game_id' => 'e3', 'at' => 300, 'white' => 'A', 'black' => 'B', 'origin' => 'played'],
        ['game_id' => 'e4', 'at' => 400, 'white' => 'A', 'black' => 'B', 'origin' => 'played'],
        ['game_id' => 'e5', 'at' => 500, 'white' => 'A', 'black' => 'B', 'origin' => 'played'],
    ],
    [
        ['id' => 'imp-batch12345678-1', 'at' => 10, 'white' => 'X', 'black' => 'Y'],
        ['id' => 'imp-batch12345678-2', 'at' => 20, 'white' => 'X', 'black' => 'Y'],
        ['id' => 'imp-batch12345678-3', 'at' => 600, 'white' => 'X', 'black' => 'Y'],
    ],
    4
);
$assert(count($drop['evict']) === 2 && $drop['evict'][0]['gameId'] === 'e1' && $drop['evict'][1]['gameId'] === 'e2',
    'the squeeze list names the two oldest existing games');
$assert($drop['fit'] === 1, 'only the newest incoming game fits');
$assert(count($drop['drop']) === 2 && $drop['drop'][0]['index'] === 1 && $drop['drop'][1]['index'] === 2,
    'incoming games too old to fit are listed with their file positions');

$already = chess_library_import_plan(
    [
        ['game_id' => 'imp-batch12345678-1', 'at' => 700, 'white' => 'A', 'black' => 'B', 'origin' => 'imported'],
        ['game_id' => 'other', 'at' => 100, 'white' => 'A', 'black' => 'B', 'origin' => 'played'],
    ],
    [
        ['id' => 'imp-batch12345678-1', 'at' => 700, 'white' => 'A', 'black' => 'B'],
        ['id' => 'imp-batch12345678-2', 'at' => 600, 'white' => 'X', 'black' => 'Y'],
    ],
    2
);
$assert($already['already'] === 1, 'a retried batch entry is counted as already present');
$assert(count($already['evict']) === 1 && $already['evict'][0]['gameId'] === 'other',
    'a retried entry is never listed for eviction itself');
$assert($already['fit'] === 1 && $already['drop'] === [],
    'the retried row keeps its slot and the fresh game takes the only remaining one');

// 6) 表头等级分：只按表头那两个数和我执哪边推，认不出的数一个都不留
$assert(chess_import_elo(1500) === 1500, 'a plausible rating is kept');
$assert(chess_import_elo(100) === 100 && chess_import_elo(3000) === 3000, 'the bounds are inclusive');
$assert(chess_import_elo(99) === null && chess_import_elo(3001) === null, 'an out-of-range rating is dropped, not clamped');
$assert(chess_import_elo('1500') === null && chess_import_elo(1500.0) === null && chess_import_elo(null) === null,
    'only integers count: a string or float rating is not guessed at');

$asWhite = chess_import_ratings(1500, 1650, 'w');
$assert($asWhite['own'] === 1500 && $asWhite['opponent'] === 1650, 'playing White: the white Elo is mine, the black one is the opponent');
$asBlack = chess_import_ratings(1500, 1650, 'b');
$assert($asBlack['own'] === 1650 && $asBlack['opponent'] === 1500, 'playing Black: the black Elo is mine, the white one is the opponent');
$noSide = chess_import_ratings(1500, 1650, null);
$assert($noSide['own'] === null && $noSide['opponent'] === null,
    'without a known side both stay empty — guessing would file the opponent rating as mine');
$half = chess_import_ratings(1500, null, 'w');
$assert($half['own'] === 1500 && $half['opponent'] === null, 'one missing header rating does not take the other down');

// 整局里：等级分跟着推断出来的颜色走，不采信客户端报的那一边；也不进存档 payload。
$rated = chess_library_import_game($body(['whiteElo' => 1500, 'blackElo' => 1650, 'color' => 'b']), 'edward dee');
$assert(($rated['ratings']['own'] ?? null) === 1500 && ($rated['ratings']['opponent'] ?? null) === 1650,
    'ratings follow the inferred side (Edward is White), not the colour the client claimed');
$assert(!array_key_exists('whiteElo', $rated['game']) && !array_key_exists('blackElo', $rated['game']),
    'ratings never ride along in the stored payload');
$assert(chess_library_validate(json_decode(json_encode($rated['game']), true)) === $rated['game'],
    'a rated import still survives a JSON round trip');
$anonymous = chess_library_import_game($body(['white' => 'A', 'black' => 'B', 'whiteElo' => 1500, 'blackElo' => 1650]), 'edward dee');
$assert(($anonymous['ratings']['own'] ?? null) === null && ($anonymous['ratings']['opponent'] ?? null) === null,
    'when the side cannot be inferred, neither rating is recorded');
$unrated = chess_library_import_game($body(), 'edward dee');
$assert(($unrated['ratings']['own'] ?? null) === null && ($unrated['ratings']['opponent'] ?? null) === null,
    'a file without Elo tags imports fine with both ratings empty');

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo "OK: {$checks} import checks\n";
