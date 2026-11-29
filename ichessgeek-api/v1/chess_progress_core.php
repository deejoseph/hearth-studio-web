<?php
require_once __DIR__ . '/chess_engine.php';

const CHESS_PROGRESS_MAX_REVISION = 9007199254740991;
const CHESS_PROGRESS_MAX_BYTES = 2097152;
const CHESS_PROGRESS_KINDS = ['favorites', 'progress', 'problemSets', 'reviewProblems', 'readTopics'];
const CHESS_PROGRESS_SHARE_TOKEN_BYTES = 32;

function chess_progress_share_token($value) {
    return is_string($value) && preg_match('/^[A-Za-z0-9_-]{43}$/D', $value) === 1;
}

function chess_progress_new_share_token($snapshot) {
    $used = [];
    foreach ($snapshot['problemSets'] as $set) {
        if (isset($set['shareToken'])) $used[$set['shareToken']] = true;
    }
    do {
        $token = rtrim(strtr(base64_encode(random_bytes(CHESS_PROGRESS_SHARE_TOKEN_BYTES)), '+/', '-_'), '=');
    } while (isset($used[$token]));
    return $token;
}

function chess_progress_empty() {
    $maps = [];
    foreach (CHESS_PROGRESS_KINDS as $kind) {
        $maps[$kind] = [];
    }
    return [
        'v' => 1,
        'favorites' => [],
        'progress' => [],
        'problemSets' => [],
        'reviewProblems' => [],
        'userRating' => 1000,
        'readTopics' => [],
        'sync' => [
            'revision' => 0,
            'clearRevision' => 0,
            'ratingRevision' => 0,
            'dirty' => false,
            'records' => $maps,
            'deleted' => $maps,
        ],
    ];
}

function chess_progress_key($key) {
    if ((!is_string($key) && !is_int($key)) || (string) $key === '' || strlen((string) $key) > 512) {
        return false;
    }
    return preg_match('//u', (string) $key) === 1;
}

function chess_progress_map($value, $max) {
    if (!is_array($value) || count($value) > $max) {
        return null;
    }
    $out = [];
    foreach ($value as $key => $item) {
        if (!chess_progress_key($key)) {
            return null;
        }
        $out[(string) $key] = $item;
    }
    return $out;
}

function chess_progress_revision($value, $allowZero = false) {
    return is_int($value) && $value >= ($allowZero ? 0 : 1) && $value <= CHESS_PROGRESS_MAX_REVISION;
}

function chess_progress_ids($value, $max) {
    if (!is_array($value) || count($value) > $max) {
        return null;
    }
    $out = [];
    $seen = [];
    foreach ($value as $id) {
        if (!is_string($id) || $id === '' || strlen($id) > 512 || preg_match('//u', $id) !== 1 || isset($seen[$id])) {
            return null;
        }
        $seen[$id] = true;
        $out[] = $id;
    }
    return $out;
}

function chess_progress_review($value) {
    if ($value === null) {
        return null;
    }
    if (!is_array($value)) {
        return false;
    }
    $out = [];
    foreach (['playedMove', 'playedSan', 'bestMove'] as $key) {
        if (array_key_exists($key, $value) && $value[$key] !== null
            && (!is_string($value[$key]) || strlen($value[$key]) > 100)) {
            return false;
        }
        if (array_key_exists($key, $value)) {
            $out[$key] = $value[$key];
        }
    }
    foreach (['evalBefore', 'evalAfter', 'loss'] as $key) {
        if (array_key_exists($key, $value) && $value[$key] !== null
            && ((!is_int($value[$key]) && !is_float($value[$key])) || !is_finite((float) $value[$key]))) {
            return false;
        }
        if (array_key_exists($key, $value)) {
            $out[$key] = $value[$key];
        }
    }
    if (array_key_exists('ply', $value) && $value['ply'] !== null && (!is_int($value['ply']) || $value['ply'] < 0)) {
        return false;
    }
    if (array_key_exists('ply', $value)) {
        $out['ply'] = $value['ply'];
    }
    if (array_key_exists('classification', $value)) {
        if (!in_array($value['classification'], ['best', 'good', 'inaccuracy', 'mistake', 'blunder'], true)) {
            return false;
        }
        $out['classification'] = $value['classification'];
    }
    return $out;
}

function chess_progress_problem($value) {
    if (!is_array($value) || !isset($value['id'], $value['fen'], $value['solution'])
        || !is_string($value['id']) || $value['id'] === '' || strlen($value['id']) > 512
        || !is_string($value['fen']) || $value['fen'] === '' || strlen($value['fen']) > 100
        || chess_engine_parse_fen($value['fen']) === null
        || !is_array($value['solution']) || count($value['solution']) === 0 || count($value['solution']) > 100) {
        return null;
    }
    $solution = [];
    foreach ($value['solution'] as $move) {
        if (!is_string($move) || $move === '' || strlen($move) > 12) {
            return null;
        }
        $solution[] = $move;
    }
    $out = ['id' => $value['id'], 'fen' => $value['fen'], 'solution' => $solution];
    if (array_key_exists('difficulty', $value) && $value['difficulty'] !== null) {
        if ((!is_int($value['difficulty']) && !is_float($value['difficulty']))
            || !is_finite((float) $value['difficulty']) || $value['difficulty'] < 0 || $value['difficulty'] > 5000) {
            return null;
        }
        $out['difficulty'] = $value['difficulty'];
    }
    if (array_key_exists('tags', $value) && $value['tags'] !== null) {
        if (!is_array($value['tags']) || count($value['tags']) > 30) {
            return null;
        }
        $tags = [];
        foreach ($value['tags'] as $tag) {
            if (!is_string($tag) || strlen($tag) > 100) {
                return null;
            }
            $tags[] = $tag;
        }
        $out['tags'] = $tags;
    }
    foreach (['title', 'prompt', 'source', 'sourceName', 'sourceUrl', 'sourceId', 'license', 'attribution'] as $key) {
        if (array_key_exists($key, $value) && $value[$key] !== null) {
            if (!is_string($value[$key]) || strlen($value[$key]) > ($key === 'attribution' ? 2000 : 1000)) {
                return null;
            }
            $out[$key] = $value[$key];
        }
    }
    if (array_key_exists('review', $value) && $value['review'] !== null) {
        $review = chess_progress_review($value['review']);
        if ($review === false) {
            return null;
        }
        $out['review'] = $review;
    }
    return $out;
}

function chess_progress_problems($value, $max = 1000) {
    if (!is_array($value) || count($value) > $max) {
        return null;
    }
    $out = [];
    $seen = [];
    foreach ($value as $problem) {
        $row = chess_progress_problem($problem);
        if ($row === null || isset($seen[$row['id']])) {
            return null;
        }
        $seen[$row['id']] = true;
        $out[] = $row;
    }
    return $out;
}

function chess_progress_validate($body) {
    if (!is_array($body) || ($body['v'] ?? null) !== 1) {
        return null;
    }
    $favorites = chess_progress_ids($body['favorites'] ?? null, 5000);
    $readTopics = chess_progress_ids($body['readTopics'] ?? null, 5000);
    $progress = chess_progress_map($body['progress'] ?? null, 5000);
    $problemSets = chess_progress_map($body['problemSets'] ?? null, 200);
    $reviewProblems = chess_progress_problems($body['reviewProblems'] ?? null, 5000);
    $rating = $body['userRating'] ?? null;
    if ($favorites === null || $readTopics === null || $progress === null || $problemSets === null
        || $reviewProblems === null || !is_int($rating) || $rating < 100 || $rating > 3000) {
        return null;
    }
    $cleanProgress = [];
    foreach ($progress as $id => $value) {
        if (!is_array($value) || !isset($value['attempts'], $value['solved'])
            || !is_int($value['attempts']) || $value['attempts'] < 0 || $value['attempts'] > 1000000
            || !is_bool($value['solved'])
            || ($value['lastAttempt'] !== null && (!is_int($value['lastAttempt']) || $value['lastAttempt'] < 0))) {
            return null;
        }
        $cleanProgress[$id] = [
            'attempts' => $value['attempts'],
            'solved' => $value['solved'],
            'lastAttempt' => $value['lastAttempt'],
        ];
    }
    $cleanSets = [];
    $shareTokens = [];
    foreach ($problemSets as $name => $value) {
        if (!is_array($value)) {
            return null;
        }
        $problems = chess_progress_problems($value['problems'] ?? null, 500);
        if (($value['name'] ?? null) !== (string) $name || $problems === null
            || !is_int($value['count'] ?? null) || $value['count'] !== count($problems)
            || !is_int($value['savedAt'] ?? null) || $value['savedAt'] <= 0
            || (array_key_exists('shareToken', $value) && !chess_progress_share_token($value['shareToken']))) {
            return null;
        }
        $cleanSets[$name] = [
            'name' => $name,
            'count' => count($problems),
            'savedAt' => $value['savedAt'],
            'problems' => $problems,
        ];
        if (array_key_exists('shareToken', $value)) {
            if (isset($shareTokens[$value['shareToken']])) return null;
            $shareTokens[$value['shareToken']] = true;
            $cleanSets[$name]['shareToken'] = $value['shareToken'];
        }
    }
    $sync = $body['sync'] ?? null;
    if (!is_array($sync) || !chess_progress_revision($sync['revision'] ?? null, true)
        || !chess_progress_revision($sync['clearRevision'] ?? null, true)
        || !chess_progress_revision($sync['ratingRevision'] ?? null, true)
        || !is_bool($sync['dirty'] ?? null)
        || !is_array($sync['records'] ?? null) || !is_array($sync['deleted'] ?? null)) {
        return null;
    }
    $live = [
        'favorites' => array_fill_keys($favorites, true),
        'progress' => $cleanProgress,
        'problemSets' => $cleanSets,
        'reviewProblems' => array_fill_keys(array_column($reviewProblems, 'id'), true),
        'readTopics' => array_fill_keys($readTopics, true),
    ];
    $records = chess_progress_map($sync['records'], 5000);
    $deleted = chess_progress_map($sync['deleted'], 5000);
    if ($records === null || $deleted === null) {
        return null;
    }
    $cleanRecords = [];
    $cleanDeleted = [];
    foreach (CHESS_PROGRESS_KINDS as $kind) {
        $recordMap = chess_progress_map($records[$kind] ?? null, count($live[$kind]) + 5000);
        $deletedMap = chess_progress_map($deleted[$kind] ?? null, 5000);
        if ($recordMap === null || $deletedMap === null || count($recordMap) !== count($live[$kind])) {
            return null;
        }
        $cleanRecords[$kind] = [];
        foreach ($recordMap as $id => $revision) {
            if (!isset($live[$kind][$id]) || !chess_progress_revision($revision)) {
                return null;
            }
            $cleanRecords[$kind][$id] = $revision;
        }
        $cleanDeleted[$kind] = [];
        foreach ($deletedMap as $id => $revision) {
            if (!chess_progress_revision($revision) || isset($cleanRecords[$kind][$id]) && $revision >= $cleanRecords[$kind][$id]) {
                return null;
            }
            $cleanDeleted[$kind][$id] = $revision;
        }
    }
    $out = [
        'v' => 1,
        'favorites' => $favorites,
        'progress' => $cleanProgress,
        'problemSets' => $cleanSets,
        'reviewProblems' => $reviewProblems,
        'userRating' => $rating,
        'readTopics' => $readTopics,
        'sync' => [
            'revision' => $sync['revision'],
            'clearRevision' => $sync['clearRevision'],
            'ratingRevision' => $sync['ratingRevision'],
            'dirty' => $sync['dirty'],
            'records' => $cleanRecords,
            'deleted' => $cleanDeleted,
        ],
    ];
    $json = json_encode(chess_progress_wire($out), JSON_UNESCAPED_UNICODE);
    return $json !== false && strlen($json) <= CHESS_PROGRESS_MAX_BYTES ? $out : null;
}

function chess_progress_apply_share(&$snapshot, $name, $action) {
    if (!chess_progress_key($name) || !isset($snapshot['problemSets'][$name])
        || !in_array($action, ['publish', 'rotate', 'revoke'], true)) {
        return false;
    }
    $set = &$snapshot['problemSets'][$name];
    if ($action === 'publish' && isset($set['shareToken'])) return true;
    if ($action === 'revoke' && !isset($set['shareToken'])) return true;
    if ($action === 'revoke') unset($set['shareToken']);
    else $set['shareToken'] = chess_progress_new_share_token($snapshot);
    $set['savedAt'] = max(time() * 1000, (int) $set['savedAt']);

    $latest = $snapshot['sync']['revision'];
    foreach (['records', 'deleted'] as $group) {
        foreach (CHESS_PROGRESS_KINDS as $kind) {
            foreach ($snapshot['sync'][$group][$kind] as $revision) $latest = max($latest, $revision);
        }
    }
    $revision = max(time() * 1000, $latest + 1);
    if (!chess_progress_revision($revision, true)) {
        throw new RuntimeException('progress revision exhausted');
    }
    $snapshot['sync']['records']['problemSets'][$name] = $revision;
    unset($snapshot['sync']['deleted']['problemSets'][$name]);
    $snapshot['sync']['revision'] = $revision;
    $snapshot['sync']['dirty'] = true;
    return true;
}

function chess_progress_find_share($snapshot, $ownerId, $token) {
    if (!is_int($ownerId) || $ownerId < 1 || !chess_progress_share_token($token)) return null;
    $found = null;
    foreach ($snapshot['problemSets'] as $set) {
        if (isset($set['shareToken']) && hash_equals($set['shareToken'], $token)) {
            if ($found !== null) return null;
            unset($set['shareToken']);
            $found = ['ownerId' => $ownerId, 'name' => $set['name'], 'problemSet' => $set];
        }
    }
    return $found;
}

function chess_progress_wire($snapshot) {
    $out = $snapshot;
    foreach (['progress', 'problemSets'] as $key) {
        $out[$key] = (object) $out[$key];
    }
    foreach (['records', 'deleted'] as $group) {
        foreach (CHESS_PROGRESS_KINDS as $kind) {
            $out['sync'][$group][$kind] = (object) $out['sync'][$group][$kind];
        }
    }
    return $out;
}

function chess_progress_same($left, $right) {
    return $left == $right;
}

function chess_progress_merge_progress($left, $right) {
    return [
        'attempts' => max($left['attempts'], $right['attempts']),
        'solved' => $left['solved'] || $right['solved'],
        'lastAttempt' => max($left['lastAttempt'] ?? 0, $right['lastAttempt'] ?? 0) ?: null,
    ];
}

function chess_progress_has($snapshot, $kind, $id) {
    if ($kind === 'favorites' || $kind === 'readTopics') {
        return in_array($id, $snapshot[$kind], true);
    }
    if ($kind === 'reviewProblems') {
        foreach ($snapshot[$kind] as $problem) {
            if ($problem['id'] === $id) {
                return true;
            }
        }
        return false;
    }
    return array_key_exists($id, $snapshot[$kind]);
}

function chess_progress_value($snapshot, $kind, $id) {
    if ($kind === 'favorites' || $kind === 'readTopics') {
        return $id;
    }
    if ($kind === 'reviewProblems') {
        foreach ($snapshot[$kind] as $problem) {
            if ($problem['id'] === $id) {
                return $problem;
            }
        }
        return null;
    }
    return $snapshot[$kind][$id];
}

function chess_progress_preserve_shares($current, $incoming) {
    foreach ($incoming['problemSets'] as $name => &$set) {
        if (isset($current['problemSets'][$name]['shareToken'])) {
            $set['shareToken'] = $current['problemSets'][$name]['shareToken'];
        } else {
            unset($set['shareToken']);
        }
    }
    return $incoming;
}

function chess_progress_merge($current, $incoming, $now = null) {
    $current = chess_progress_validate($current) ?? chess_progress_empty();
    $incoming = chess_progress_validate($incoming);
    if ($incoming === null) {
        return [null, [], false];
    }
    // 只有发布接口能改 token；普通同步不得发布或恢复已撤销的分享。
    $incoming = chess_progress_preserve_shares($current, $incoming);
    $now = $now ?? (int) (microtime(true) * 1000);
    $out = chess_progress_empty();
    $clearRevision = max($current['sync']['clearRevision'], $incoming['sync']['clearRevision']);
    $out['sync']['clearRevision'] = $clearRevision;
    $conflicts = [];
    $changed = false;

    foreach (CHESS_PROGRESS_KINDS as $kind) {
        $listKind = $kind === 'favorites' || $kind === 'readTopics' || $kind === 'reviewProblems';
        $leftIds = $listKind ? $current[$kind] : array_keys($current[$kind]);
        if ($kind === 'reviewProblems') {
            $leftIds = array_column($leftIds, 'id');
        }
        $rightIds = $listKind ? $incoming[$kind] : array_keys($incoming[$kind]);
        if ($kind === 'reviewProblems') {
            $rightIds = array_column($rightIds, 'id');
        }
        $ids = array_unique(array_merge(
            $leftIds,
            $rightIds,
            array_keys($current['sync']['deleted'][$kind]),
            array_keys($incoming['sync']['deleted'][$kind])
        ));
        foreach ($ids as $id) {
            $id = (string) $id;
            $leftLive = chess_progress_has($current, $kind, $id);
            $rightLive = chess_progress_has($incoming, $kind, $id);
            $leftRevision = $leftLive ? $current['sync']['records'][$kind][$id] : (int) ($current['sync']['deleted'][$kind][$id] ?? 0);
            $rightRevision = $rightLive ? $incoming['sync']['records'][$kind][$id] : (int) ($incoming['sync']['deleted'][$kind][$id] ?? 0);
            $leftDeleted = !$leftLive && $leftRevision > 0;
            $rightDeleted = !$rightLive && $rightRevision > 0;
            if ($leftRevision === 0 && $rightRevision === 0) {
                continue;
            }
            $takeRight = $rightRevision > $leftRevision;
            $revision = max($leftRevision, $rightRevision);
            $deleted = $takeRight ? $rightDeleted : $leftDeleted;
            $value = $takeRight ? ($rightLive ? chess_progress_value($incoming, $kind, $id) : null) : ($leftLive ? chess_progress_value($current, $kind, $id) : null);
            if ($leftRevision === $rightRevision && $leftRevision > 0) {
                $same = $leftDeleted === $rightDeleted && ($leftDeleted || chess_progress_same(
                    $leftLive ? chess_progress_value($current, $kind, $id) : null,
                    $rightLive ? chess_progress_value($incoming, $kind, $id) : null
                ));
                if (!$same) {
                    $conflicts[] = ['kind' => $kind, 'id' => $id];
                    $takeRight = false;
                    $revision = $leftRevision;
                    $deleted = $leftDeleted;
                    $value = $leftLive ? chess_progress_value($current, $kind, $id) : null;
                }
            } elseif ($kind === 'progress' && $leftLive && $rightLive) {
                $value = chess_progress_merge_progress($current[$kind][$id], $incoming[$kind][$id]);
                if ($value != chess_progress_value($takeRight ? $incoming : $current, $kind, $id)) {
                    $revision = max($revision, $now);
                }
            }
            if (!$deleted && $revision <= $clearRevision) {
                $deleted = true;
            }
            if ($deleted) {
                if ($revision > $clearRevision) {
                    $out['sync']['deleted'][$kind][$id] = $revision;
                }
            } elseif ($kind === 'favorites' || $kind === 'readTopics') {
                $out[$kind][] = $id;
                $out['sync']['records'][$kind][$id] = $revision;
            } elseif ($kind === 'progress') {
                $out[$kind][$id] = $value;
                $out['sync']['records'][$kind][$id] = $revision;
            } elseif ($kind === 'reviewProblems') {
                $out[$kind][] = $value;
                $out['sync']['records'][$kind][$id] = $revision;
            } else {
                $out[$kind][$id] = $value;
                $out['sync']['records'][$kind][$id] = $revision;
            }
        }
    }

    $leftRatingRevision = $current['sync']['ratingRevision'];
    $rightRatingRevision = $incoming['sync']['ratingRevision'];
    if ($leftRatingRevision === $rightRatingRevision && $current['userRating'] !== $incoming['userRating']) {
        $conflicts[] = ['kind' => 'rating', 'id' => 'userRating'];
    }
    if ($rightRatingRevision > $leftRatingRevision) {
        $out['userRating'] = $incoming['userRating'];
        $out['sync']['ratingRevision'] = $rightRatingRevision;
    } else {
        $out['userRating'] = $current['userRating'];
        $out['sync']['ratingRevision'] = $leftRatingRevision;
    }
    if ($out['sync']['ratingRevision'] > 0 && $out['sync']['ratingRevision'] <= $clearRevision) {
        $out['userRating'] = 1000;
        $out['sync']['ratingRevision'] = 0;
    }

    $out['sync']['revision'] = max($current['sync']['revision'], $incoming['sync']['revision']);
    $candidate = chess_progress_validate($out);
    if ($candidate === null) {
        return [null, [], false];
    }
    $changed = $candidate != $current;
    if ($changed) {
        $revision = max($now, $candidate['sync']['revision'] + 1);
        if (!chess_progress_revision($revision, true)) {
            return [null, [], false];
        }
        $candidate['sync']['revision'] = $revision;
    }
    $candidate['sync']['dirty'] = false;
    return [$candidate, $conflicts, $changed];
}
