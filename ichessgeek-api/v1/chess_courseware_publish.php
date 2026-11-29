<?php
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_progress_core.php';

$playerId = chess_require_player();
header('Cache-Control: no-store, max-age=0');
$body = chess_read_body();
$name = $body['name'] ?? null;
$action = $body['action'] ?? null;
$expectedRevision = $body['revision'] ?? null;
if (!chess_progress_key($name) || !in_array($action, ['publish', 'rotate', 'revoke'], true)
    || !chess_progress_revision($expectedRevision, true)) {
    chess_err('bad_courseware');
}

$conn = chess_db();
chess_schema($conn);
chess_coach_standing_schema($conn);
try {
    $result = chess_transaction_retry($conn, static function () use ($conn, $playerId, $name, $action, $expectedRevision) {
        $eligibility = chess_lock_coach_eligibility($conn, $playerId);
        $problem = chess_locked_coach_problem($eligibility);
        if ($problem !== null) return ['error' => $problem];

        $stmt = $conn->prepare('SELECT payload, revision FROM chess_progress WHERE player_id = ? FOR UPDATE');
        if (!$stmt) throw new RuntimeException('courseware lock failed');
        $stmt->bind_param('i', $playerId);
        if (!$stmt->execute()) {
            $stmt->close();
            throw new RuntimeException('courseware lock failed');
        }
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        $snapshot = chess_progress_empty();
        if ($row !== null) {
            $payload = json_decode($row['payload'] ?? 'null', true);
            $snapshot = is_array($payload) ? chess_progress_validate($payload) : null;
            if ($snapshot === null) throw new RuntimeException('stored progress is invalid');
            $snapshot['sync']['revision'] = max($snapshot['sync']['revision'], (int) $row['revision']);
        }
        if ($snapshot['sync']['revision'] !== $expectedRevision) return ['error' => 'stale_progress'];
        if (!isset($snapshot['problemSets'][$name]) || !chess_progress_apply_share($snapshot, $name, $action)) {
            return ['error' => 'no_such_courseware'];
        }
        $snapshot['sync']['dirty'] = false;
        if (chess_progress_validate($snapshot) === null) throw new RuntimeException('shared progress is invalid');
        $json = json_encode(chess_progress_wire($snapshot), JSON_UNESCAPED_UNICODE);
        if ($json === false || strlen($json) > CHESS_PROGRESS_MAX_BYTES) {
            throw new RuntimeException('shared progress encode failed');
        }
        $stmt = $conn->prepare('INSERT INTO chess_progress (player_id, payload, revision) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE payload=VALUES(payload), revision=VALUES(revision)');
        if (!$stmt) throw new RuntimeException('courseware write failed');
        $stmt->bind_param('isi', $playerId, $json, $snapshot['sync']['revision']);
        if (!$stmt->execute()) {
            $stmt->close();
            throw new RuntimeException('courseware write failed');
        }
        $stmt->close();
        return ['progress' => $snapshot];
    });
} catch (Throwable $e) {
    error_log('chess courseware: ' . $e->getMessage());
    chess_err('service');
}
if (isset($result['error'])) chess_err($result['error']);
chess_json(['ok' => true, 'progress' => chess_progress_wire($result['progress'])]);
