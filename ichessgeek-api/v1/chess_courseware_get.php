<?php
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_progress_core.php';

header('Cache-Control: no-store, max-age=0');
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') chess_err('method');
$owner = $_GET['owner'] ?? '';
$token = $_GET['token'] ?? '';
if (!is_string($owner) || !ctype_digit($owner) || (int) $owner < 1 || !chess_progress_share_token($token)) {
    chess_err('bad_courseware');
}
$ownerId = (int) $owner;
$conn = chess_db();
chess_schema($conn);
try {
    $stmt = $conn->prepare("SELECT JSON_CONTAINS(JSON_EXTRACT(payload, '$.\"problemSets\".*.\"shareToken\"'), JSON_QUOTE(?)) AS matched FROM chess_progress WHERE player_id = ?");
    if (!$stmt) throw new RuntimeException('courseware preflight failed');
    $stmt->bind_param('si', $token, $ownerId);
    if (!$stmt->execute()) {
        $stmt->close();
        throw new RuntimeException('courseware preflight failed');
    }
    $matched = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if ((int) ($matched['matched'] ?? 0) !== 1) chess_err('no_such_courseware');
    chess_coach_standing_schema($conn);
    $result = chess_transaction_retry($conn, static function () use ($conn, $ownerId, $token) {
        $eligibility = chess_lock_coach_eligibility($conn, $ownerId, false);
        if (chess_locked_coach_problem($eligibility) !== null) return ['error' => 'no_such_courseware'];
        $stmt = $conn->prepare('SELECT payload FROM chess_progress WHERE player_id = ?');
        if (!$stmt) throw new RuntimeException('courseware read failed');
        $stmt->bind_param('i', $ownerId);
        if (!$stmt->execute()) {
            $stmt->close();
            throw new RuntimeException('courseware read failed');
        }
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        $snapshot = chess_progress_empty();
        if ($row !== null) {
            $payload = json_decode($row['payload'] ?? 'null', true);
            $snapshot = is_array($payload) ? chess_progress_validate($payload) : null;
            if ($snapshot === null) throw new RuntimeException('stored progress is invalid');
        }
        $courseware = chess_progress_find_share($snapshot, $ownerId, $token);
        return $courseware === null ? ['error' => 'no_such_courseware'] : ['courseware' => $courseware];
    });
} catch (Throwable $e) {
    error_log('chess courseware: ' . $e->getMessage());
    chess_err('service');
}
if (isset($result['error'])) chess_err($result['error']);
chess_json(['ok' => true, 'courseware' => $result['courseware']]);
