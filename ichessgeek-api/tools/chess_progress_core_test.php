<?php
require_once __DIR__ . '/../v1/chess_progress_core.php';

$checks = 0;
$failures = [];
$assert = static function ($condition, $label) use (&$checks, &$failures) {
    $checks++;
    if (!$condition) {
        $failures[] = $label;
    }
};
$problem = static function ($id = 'p1') {
    return [
        'id' => $id,
        'fen' => '8/8/8/8/8/8/8/8 w - - 0 1',
        'solution' => ['e2e4'],
        'difficulty' => 1200,
        'tags' => ['opening'],
        'source' => 'manual',
    ];
};
$put = static function (&$snapshot, $kind, $id, $value, $revision) {
    if ($kind === 'favorites' || $kind === 'readTopics') {
        $snapshot[$kind][] = $id;
    } elseif ($kind === 'reviewProblems') {
        $snapshot[$kind][] = $value;
    } else {
        $snapshot[$kind][$id] = $value;
    }
    $snapshot['sync']['records'][$kind][$id] = $revision;
    unset($snapshot['sync']['deleted'][$kind][$id]);
};
$remove = static function (&$snapshot, $kind, $id, $revision) {
    if ($kind === 'favorites' || $kind === 'readTopics') {
        $snapshot[$kind] = array_values(array_diff($snapshot[$kind], [$id]));
    } elseif ($kind === 'reviewProblems') {
        $snapshot[$kind] = array_values(array_filter($snapshot[$kind], static fn($row) => $row['id'] !== $id));
    } else {
        unset($snapshot[$kind][$id]);
    }
    unset($snapshot['sync']['records'][$kind][$id]);
    $snapshot['sync']['deleted'][$kind][$id] = $revision;
};

$empty = chess_progress_empty();
$assert(chess_progress_validate($empty) === $empty, 'empty snapshot is canonical');
$wireObject = json_decode(json_encode(chess_progress_wire($empty)));
$assert(is_object($wireObject->progress), 'empty progress stays a JSON object');
$assert(is_object($wireObject->sync->records->favorites), 'empty record map stays a JSON object');

$full = chess_progress_empty();
$put($full, 'favorites', 'p1', true, 10);
$put($full, 'progress', 'p1', ['attempts' => 2, 'solved' => true, 'lastAttempt' => 20], 11);
$put($full, 'readTopics', 'topic-a', true, 12);
$put($full, 'reviewProblems', 'p1', $problem(), 13);
$put($full, 'problemSets', '基础训练', ['name' => '基础训练', 'count' => 1, 'savedAt' => 14, 'problems' => [$problem()]], 14);
$full['userRating'] = 1234;
$full['sync']['ratingRevision'] = 15;
$full['sync']['revision'] = 15;
$full['sync']['dirty'] = true;
$assert(chess_progress_validate($full) === $full, 'all progress collections validate together');

foreach ([
    [['v' => 2], 'unsupported version'],
    [['favorites' => ['p1', 'p1']], 'duplicate favorite'],
    [['progress' => ['p1' => ['attempts' => -1, 'solved' => false, 'lastAttempt' => null]]], 'negative attempts'],
    [['userRating' => 99], 'rating below range'],
    [['readTopics' => [42]], 'non-string topic'],
    [['reviewProblems' => [['id' => 'p1']]], 'incomplete problem'],
    [['problemSets' => ['A' => ['name' => 'B', 'count' => 0, 'savedAt' => 1, 'problems' => []]]], 'set key mismatch'],
    [['sync' => ['revision' => -1]], 'missing sync fields'],
] as [$over, $label]) {
    $assert(chess_progress_validate(array_replace($empty, $over)) === null, $label . ' is rejected');
}
$bad = $full;
$bad['sync']['records']['progress']['p1'] = 0;
$assert(chess_progress_validate($bad) === null, 'live record needs a positive revision');
$bad = $full;
$bad['sync']['deleted']['progress']['missing'] = 16;
$bad['sync']['deleted']['progress']['p1'] = 16;
$assert(chess_progress_validate($bad) === null, 'tombstone cannot be newer than the same live record');

$left = chess_progress_empty();
$right = chess_progress_empty();
$put($left, 'progress', 'p1', ['attempts' => 2, 'solved' => false, 'lastAttempt' => 100], 100);
$put($right, 'progress', 'p1', ['attempts' => 5, 'solved' => true, 'lastAttempt' => 90], 110);
$put($left, 'favorites', 'p1', true, 101);
$put($right, 'favorites', 'p2', true, 111);
[$merged, $conflicts, $changed] = chess_progress_merge($left, $right, 1000);
$assert(!$conflicts && $changed, 'independent device changes merge without conflict: ' . json_encode($conflicts));
$assert($merged['progress']['p1']['attempts'] === 5 && $merged['progress']['p1']['solved'] === true, 'attempts use max and solved is sticky');
$assert($merged['favorites'] === ['p1', 'p2'], 'favorites union by record revision');
$assert($merged['sync']['dirty'] === false && $merged['sync']['revision'] === 1000, 'merged snapshot is clean and monotonic');
[$again, $againConflicts, $againChanged] = chess_progress_merge($merged, $right, 2000);
$assert(!$againConflicts && !$againChanged && $again === $merged, 'equal snapshot retry is idempotent');

$deleted = $right;
$remove($deleted, 'favorites', 'p1', 120);
[$merged, $conflicts] = chess_progress_merge($merged, $deleted, 2000);
$assert(!$conflicts && !in_array('p1', $merged['favorites'], true), 'newer favorite tombstone removes old favorite: ' . json_encode([$conflicts, $merged['favorites']]));
$assert($merged['sync']['deleted']['favorites']['p1'] === 120, 'favorite tombstone survives merge');
$stale = $left;
[$merged, $conflicts] = chess_progress_merge($merged, $stale, 2100);
$assert(!$conflicts && !in_array('p1', $merged['favorites'], true), 'stale device cannot resurrect a removed favorite');

$cleared = chess_progress_empty();
$cleared['sync']['clearRevision'] = 1100;
[$merged, $conflicts] = chess_progress_merge($merged, $cleared, 2000);
$assert(!$conflicts && $merged['progress'] === [] && $merged['favorites'] === [], 'clear revision removes older records');
$afterClear = chess_progress_empty();
$afterClear['sync']['clearRevision'] = 1100;
$put($afterClear, 'progress', 'p3', ['attempts' => 1, 'solved' => true, 'lastAttempt' => 1101], 1101);
[$merged, $conflicts] = chess_progress_merge($merged, $afterClear, 2000);
$assert(!$conflicts && isset($merged['progress']['p3']), 'post-clear record survives an older clear');

$conflictA = chess_progress_empty();
$conflictB = chess_progress_empty();
$put($conflictA, 'problemSets', 'A', ['name' => 'A', 'count' => 1, 'savedAt' => 10, 'problems' => [$problem('a')]], 400);
$put($conflictB, 'problemSets', 'A', ['name' => 'A', 'count' => 1, 'savedAt' => 10, 'problems' => [$problem('b')]], 400);
[$merged, $conflicts, $changed] = chess_progress_merge($conflictA, $conflictB, 2000);
$assert(count($conflicts) === 1 && $conflicts[0] === ['kind' => 'problemSets', 'id' => 'A'], 'equal revision divergence reports the record: ' . json_encode($conflicts));
$assert($merged['problemSets']['A']['problems'][0]['id'] === 'a', 'conflict keeps stored value');
$assert(chess_progress_validate($merged) !== null, 'conflict result remains a valid snapshot');

$ratingA = chess_progress_empty();
$ratingB = chess_progress_empty();
$ratingA['userRating'] = 1100;
$ratingB['userRating'] = 1200;
$ratingA['sync']['ratingRevision'] = 500;
$ratingB['sync']['ratingRevision'] = 500;
[, $conflicts] = chess_progress_merge($ratingA, $ratingB, 2000);
$assert($conflicts === [['kind' => 'rating', 'id' => 'userRating']], 'equal revision rating divergence is a conflict');
$ratingB['sync']['ratingRevision'] = 501;
[$merged, $conflicts] = chess_progress_merge($ratingA, $ratingB, 2000);
$assert(!$conflicts && $merged['userRating'] === 1200, 'newer rating wins');

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo "OK: {$checks} progress checks\n";
