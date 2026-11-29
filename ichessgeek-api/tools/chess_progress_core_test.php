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
        'fen' => 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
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
foreach ([
    '8/8/8/8/8/8/8/8 w - - 0 1',
    'not-a-fen',
    'P3k3/8/8/8/8/8/8/4K3 w - - 0 1',
] as $fen) {
    $invalidProblem = $problem();
    $invalidProblem['fen'] = $fen;
    $assert(chess_progress_problem($invalidProblem) === null, "invalid problem FEN rejected: {$fen}");
}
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

$shared = $full;
$shared['problemSets']['基础训练']['shareToken'] = str_repeat('a', 43);
$assert(chess_progress_validate($shared)['problemSets']['基础训练']['shareToken'] === str_repeat('a', 43), 'valid share token survives validation');
$bad = $shared;
$bad['problemSets']['基础训练']['shareToken'] = str_repeat('a', 42);
$assert(chess_progress_validate($bad) === null, 'short share token is rejected');
$bad = $shared;
$bad['problemSets']['基础训练']['shareToken'] = str_repeat('a', 43) . "\n";
$assert(chess_progress_validate($bad) === null, 'share token cannot contain a newline');
$found = chess_progress_find_share($shared, 7, str_repeat('a', 43));
$assert($found['ownerId'] === 7 && $found['name'] === '基础训练' && !isset($found['problemSet']['shareToken']), 'share lookup returns only the matching public set');
$assert(chess_progress_find_share($shared, 7, str_repeat('a', 43))['ownerId'] === 7, 'owner endpoint supplies the public owner id');
$assert(chess_progress_find_share($shared, 7, str_repeat('b', 43)) === null, 'wrong share token finds nothing');
$beforeShare = $shared['sync']['records']['problemSets']['基础训练'];
$assert(chess_progress_apply_share($shared, '基础训练', 'publish'), 'publishing an existing share applies');
$assert($shared['sync']['records']['problemSets']['基础训练'] === $beforeShare, 'publish is idempotent for an existing share');
$published = $full;
$beforePublish = $published['sync']['records']['problemSets']['基础训练'];
$assert(chess_progress_apply_share($published, '基础训练', 'publish'), 'publish action applies');
$assert($published['sync']['records']['problemSets']['基础训练'] > $beforePublish, 'publish creates a newer record revision');
$oldToken = $shared['problemSets']['基础训练']['shareToken'];
$assert(chess_progress_apply_share($shared, '基础训练', 'rotate'), 'rotate action applies');
$assert($shared['problemSets']['基础训练']['shareToken'] !== $oldToken, 'rotate replaces the token');
$assert(chess_progress_apply_share($shared, '基础训练', 'revoke'), 'revoke action applies');
$assert(!isset($shared['problemSets']['基础训练']['shareToken']), 'revoke removes the token');
$assert(chess_progress_find_share($shared, 7, $oldToken) === null, 'revoked token no longer resolves');
$assert(chess_progress_validate($shared) !== null, 'shared snapshot remains valid after publish rotate revoke');

$duplicate = $shared;
$put($duplicate, 'problemSets', '另一份', ['name' => '另一份', 'count' => 0, 'savedAt' => 1, 'problems' => []], 15);
$duplicate['problemSets']['基础训练']['shareToken'] = $oldToken;
$duplicate['problemSets']['另一份']['shareToken'] = $oldToken;
$assert(chess_progress_validate($duplicate) === null, 'one owner cannot reuse a share token');
$ambiguous = $duplicate;
$assert(chess_progress_find_share($ambiguous, 7, $oldToken) === null, 'ambiguous duplicate token resolves to nothing');

$authoritative = $full;
$assert(chess_progress_apply_share($authoritative, '基础训练', 'publish'), 'authoritative share publishes');
$serverToken = $authoritative['problemSets']['基础训练']['shareToken'];
[$merged, $conflicts] = chess_progress_merge($authoritative, $full, 2000);
$assert(!$conflicts && $merged['problemSets']['基础训练']['shareToken'] === $serverToken, 'ordinary sync keeps the server token');
$unpublished = $full;
$unpublished['sync']['dirty'] = false;
$injected = $unpublished;
$injected['problemSets']['基础训练']['shareToken'] = str_repeat('c', 43);
[$merged, $conflicts, $changed] = chess_progress_merge($unpublished, $injected, 2000);
$assert(!$conflicts && !$changed && !isset($merged['problemSets']['基础训练']['shareToken']), 'ordinary sync cannot publish an injected token');

$updated = $authoritative;
$updated['problemSets']['基础训练']['problems'] = [$problem('p2')];
$updated['problemSets']['基础训练']['count'] = 1;
$updated['sync']['records']['problemSets']['基础训练']++;
$updated['sync']['revision']++;
[$merged, $conflicts] = chess_progress_merge($authoritative, $updated, 2000);
$assert(!$conflicts && $merged['problemSets']['基础训练']['shareToken'] === $serverToken, 'newer set content keeps the server token');
$assert($merged['problemSets']['基础训练']['problems'][0]['id'] === 'p2', 'newer set content still merges normally');

$rotated = $authoritative;
$assert(chess_progress_apply_share($rotated, '基础训练', 'rotate'), 'authoritative share rotates');
$rotatedToken = $rotated['problemSets']['基础训练']['shareToken'];
[$merged, $conflicts] = chess_progress_merge($rotated, $authoritative, 2000);
$assert(!$conflicts && $merged['problemSets']['基础训练']['shareToken'] === $rotatedToken, 'old device cannot restore a rotated token');
$assert(chess_progress_find_share($merged, 7, $serverToken) === null, 'rotated token no longer resolves after ordinary sync');
$revoked = $rotated;
$assert(chess_progress_apply_share($revoked, '基础训练', 'revoke'), 'authoritative share revokes');
[$merged, $conflicts] = chess_progress_merge($revoked, $rotated, 2000);
$assert(!$conflicts && !isset($merged['problemSets']['基础训练']['shareToken']), 'old device cannot restore a revoked token');
$assert(chess_progress_find_share($merged, 7, $rotatedToken) === null, 'revoked token stays unavailable after ordinary sync');

$exhausted = $full;
$exhausted['sync']['revision'] = CHESS_PROGRESS_MAX_REVISION;
$exhausted['sync']['dirty'] = false;
$exhaustedIncoming = chess_progress_empty();
$put($exhaustedIncoming, 'favorites', 'p2', true, CHESS_PROGRESS_MAX_REVISION);
$exhaustedIncoming['sync']['revision'] = CHESS_PROGRESS_MAX_REVISION;
[$merged, $conflicts, $changed] = chess_progress_merge($exhausted, $exhaustedIncoming, 0);
$assert($merged === null && !$conflicts && !$changed, 'ordinary sync fails instead of reusing an exhausted revision');
[$merged, $conflicts, $changed] = chess_progress_merge($exhausted, $exhausted, 0);
$assert($merged !== null && !$conflicts && !$changed, 'idempotent sync still works at the revision ceiling');
$threw = false;
try {
    chess_progress_apply_share($exhausted, '基础训练', 'rotate');
} catch (RuntimeException $e) {
    $threw = true;
}
$assert($threw, 'share changes fail instead of reusing an exhausted revision');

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
