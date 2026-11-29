<?php

function chess_library_sans($value, $allowEmpty = false, $max = 1000) {
    if (!is_array($value) || count($value) > $max || (!$allowEmpty && count($value) === 0)) {
        return null;
    }
    $out = [];
    foreach ($value as $san) {
        if (!is_string($san) || $san === '' || strlen($san) > 12) {
            return null;
        }
        $out[] = $san;
    }
    return $out;
}

function chess_library_branches($value, &$budget, $depth = 0) {
    if ($value === null) {
        return [];
    }
    if (!is_array($value) || $depth > 12) {
        return null;
    }
    $out = [];
    foreach ($value as $branch) {
        if (!is_array($branch) || !isset($branch['branchIndex']) || !is_int($branch['branchIndex'])) {
            return null;
        }
        if ($branch['branchIndex'] < 0 || $branch['branchIndex'] > 1000) {
            return null;
        }
        $moves = chess_library_sans($branch['moves'] ?? null);
        if ($moves === null) {
            return null;
        }
        $budget['nodes']++;
        $budget['moves'] += count($moves);
        if ($budget['nodes'] > 500 || $budget['moves'] > 10000) {
            return null;
        }
        $children = chess_library_branches($branch['children'] ?? [], $budget, $depth + 1);
        if ($children === null) {
            return null;
        }
        $out[] = ['branchIndex' => $branch['branchIndex'], 'moves' => $moves, 'children' => $children];
    }
    return $out;
}

function chess_library_review($value, $sans) {
    if ($value === null) {
        return null;
    }
    if (!is_array($value)) {
        return false;
    }
    $reviewSans = chess_library_sans($value['sans'] ?? null, true);
    if ($reviewSans === null || $reviewSans !== $sans || !isset($value['fens']) || !is_array($value['fens'])) {
        return false;
    }
    if (count($value['fens']) !== count($sans) + 1 || count($value['fens']) > 1001) {
        return false;
    }
    $fens = [];
    foreach ($value['fens'] as $fen) {
        if (!is_string($fen) || $fen === '' || strlen($fen) > 100) {
            return false;
        }
        $fens[] = $fen;
    }
    if (!isset($value['results']) || !is_array($value['results']) || count($value['results']) !== count($sans)) {
        return false;
    }
    $classes = ['best', 'good', 'inaccuracy', 'mistake', 'blunder'];
    $results = [];
    foreach ($value['results'] as $index => $result) {
        if (!is_array($result) || !in_array($result['classification'] ?? null, $classes, true)) {
            return false;
        }
        $row = ['classification' => $result['classification']];
        foreach (['loss', 'evalBefore', 'evalAfter'] as $key) {
            if (array_key_exists($key, $result)) {
                if (!is_int($result[$key]) && !is_float($result[$key])) {
                    return false;
                }
                if (!is_finite((float) $result[$key])) {
                    return false;
                }
                $row[$key] = $result[$key];
            }
        }
        foreach (['fen', 'fenBefore'] as $key) {
            if (array_key_exists($key, $result)) {
                if (!is_string($result[$key]) || strlen($result[$key]) > 100) {
                    return false;
                }
                $row[$key] = $result[$key];
            }
        }
        foreach (['move', 'bestMove', 'topLine'] as $key) {
            if (array_key_exists($key, $result)) {
                if (!is_string($result[$key]) || strlen($result[$key]) > 12) {
                    return false;
                }
                $row[$key] = $result[$key];
            }
        }
        if (array_key_exists('ply', $result)) {
            if (!is_int($result['ply']) || $result['ply'] !== $index) {
                return false;
            }
            $row['ply'] = $result['ply'];
        }
        $results[] = $row;
    }
    return ['results' => $results, 'sans' => $reviewSans, 'fens' => $fens];
}

function chess_library_validate($body) {
    if (!is_array($body)) {
        return null;
    }
    $version = $body['v'] ?? 1;
    if (!in_array($version, [1, 2], true)) {
        return null;
    }
    if (array_key_exists('legacy', $body) && !is_bool($body['legacy'])) {
        return null;
    }
    $legacy = $version === 1 || ($body['legacy'] ?? false);
    $gameId = $body['id'] ?? null;
    $at = $body['at'] ?? null;
    $mode = $body['mode'] ?? null;
    $result = $body['result'] ?? null;
    $white = $body['white'] ?? null;
    $black = $body['black'] ?? null;
    $termination = $body['termination'] ?? null;
    $sans = chess_library_sans($body['sans'] ?? null);
    if (!is_string($gameId) || $gameId === '' || strlen($gameId) > 40
        || !is_int($at) || $at <= 0
        || !in_array($mode, ['computer', 'local', 'online'], true)
        || !in_array($result, ['1-0', '0-1', '1/2-1/2', '*'], true)
        || !is_string($white) || $white === '' || strlen($white) > 120
        || !is_string($black) || $black === '' || strlen($black) > 120
        || !is_string($termination) || $termination === '' || strlen($termination) > 24
        || $sans === null) {
        return null;
    }
    $level = null;
    if ($mode === 'computer') {
        $level = $body['level'] ?? null;
        if ($level !== null && (!is_string($level) || strlen($level) > 12)) {
            return null;
        }
    }
    $control = $body['control'] ?? null;
    $controlInitial = null;
    $controlIncrement = null;
    if ($control !== null) {
        if (!is_array($control) || count($control) !== 2) {
            return null;
        }
        [$controlInitial, $controlIncrement] = $control;
        if (!is_int($controlInitial) || $controlInitial < 0 || !is_int($controlIncrement) || $controlIncrement < 0) {
            return null;
        }
        $control = [$controlInitial, $controlIncrement];
    }
    $revision = $body['revision'] ?? $at;
    if (!is_int($revision) || $revision <= 0) {
        return null;
    }
    $startFen = null;
    $variations = [];
    $review = null;
    if ($version === 2) {
        $startFen = $body['startFen'] ?? null;
        if ($startFen !== null && (!is_string($startFen) || $startFen === '' || strlen($startFen) > 100)) {
            return null;
        }
        $budget = ['nodes' => 0, 'moves' => 0];
        $variations = chess_library_branches($body['variations'] ?? [], $budget);
        if ($variations === null) {
            return null;
        }
        $review = chess_library_review($body['review'] ?? null, $sans);
        if ($review === false) {
            return null;
        }
    }
    $game = [
        'v' => 2,
        'id' => $gameId,
        'at' => $at,
        'mode' => $mode,
        'level' => $level,
        'sans' => $sans,
        'result' => $result,
        'white' => $white,
        'black' => $black,
        'control' => $control,
        'termination' => $termination,
        'startFen' => $startFen,
        'variations' => $variations,
        'review' => $review,
        'revision' => $revision,
        'legacy' => $legacy,
    ];
    $json = json_encode($game, JSON_UNESCAPED_UNICODE);
    if ($json === false || strlen($json) > 1048576) {
        return null;
    }
    return $game;
}

function chess_library_game($row) {
    $payload = json_decode($row['payload'] ?? 'null', true);
    $game = is_array($payload) ? chess_library_validate($payload) : null;
    if ($game !== null) {
        return $game;
    }
    $body = [
        'v' => 1,
        'id' => $row['game_id'],
        'at' => (int) $row['finished_at'],
        'mode' => $row['mode'],
        'level' => $row['level'],
        'sans' => json_decode($row['sans'], true),
        'result' => $row['result'],
        'white' => $row['white_name'],
        'black' => $row['black_name'],
        'control' => $row['control_initial'] === null || $row['control_increment'] === null
            ? null
            : [(int) $row['control_initial'], (int) $row['control_increment']],
        'termination' => $row['termination'],
        'revision' => (int) ($row['revision'] ?? $row['finished_at']),
    ];
    return chess_library_validate($body);
}
