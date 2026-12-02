<?php
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_progress_core.php';
require_once __DIR__ . '/chess_rating_core.php';

$playerId = chess_player_id();
if ($playerId === 0) {
    chess_err('sign_in_required');
}
$incoming = chess_progress_validate(chess_read_body());
if ($incoming === null) {
    chess_err('bad_body');
}

$conn = chess_db();
chess_schema($conn);
try {
    $result = chess_transaction_retry($conn, static function () use ($conn, $playerId, $incoming) {
        $stmt = $conn->prepare('SELECT payload, revision FROM chess_progress WHERE player_id = ? FOR UPDATE');
        if (!$stmt) {
            throw new RuntimeException('progress lock failed');
        }
        $stmt->bind_param('i', $playerId);
        if (!$stmt->execute()) {
            $stmt->close();
            throw new RuntimeException('progress lock failed');
        }
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        $current = chess_progress_empty();
        if ($row !== null) {
            $payload = json_decode($row['payload'] ?? 'null', true);
            $current = is_array($payload) ? chess_progress_validate($payload) : null;
            if ($current === null) {
                throw new RuntimeException('stored progress is invalid');
            }
            $current['sync']['revision'] = max($current['sync']['revision'], (int) $row['revision']);
        }
        [$merged, $conflicts, $changed] = chess_progress_merge($current, $incoming);
        if ($merged === null) {
            throw new RuntimeException('merged progress is invalid');
        }
        if ($changed || $row === null) {
            $json = json_encode(chess_progress_wire($merged), JSON_UNESCAPED_UNICODE);
            if ($json === false) {
                throw new RuntimeException('progress encode failed');
            }
            $stmt = $conn->prepare('INSERT INTO chess_progress (player_id, payload, revision) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE payload=VALUES(payload), revision=VALUES(revision)');
            if (!$stmt) {
                throw new RuntimeException('progress write failed');
            }
            $stmt->bind_param('isi', $playerId, $json, $merged['sync']['revision']);
            if (!$stmt->execute()) {
                $stmt->close();
                throw new RuntimeException('progress write failed');
            }
            $stmt->close();
        }
        return [$merged, $conflicts, $changed];
    });
} catch (Throwable $e) {
    error_log('chess progress: ' . $e->getMessage());
    chess_err('service');
}

[$merged, $conflicts, $changed] = $result;
// 等级分曲线只能靠攒点，chess_players.rating 从来没人写。题库分是唯一在动的真实
// 分数，所以每次同步落一个点。记点失败不动同步本身：chess_rating_record 自己
// 把错误咽进 error_log 并返回 false，重复的分数由它按最后一个点挡掉。
if ($changed) {
    chess_rating_record($conn, $playerId, chess_rating_point(chess_now_ms(), $merged['userRating'], 'puzzle'));
}
if ($conflicts) {
    chess_json([
        'ok' => false,
        'code' => 'conflict',
        'conflicts' => $conflicts,
        'progress' => chess_progress_wire($merged),
    ], 409);
}
chess_json(['ok' => true, 'progress' => chess_progress_wire($merged)]);
