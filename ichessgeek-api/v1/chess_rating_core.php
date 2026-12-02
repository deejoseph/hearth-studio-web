<?php

// 等级分历史：只做「记一个点」，不猜分数、不做排名。
// 来源必须写清楚 —— 题库分和棋手在场外拿到的分不是一条曲线，界面得分开画。
const CHESS_RATING_SOURCES = ['puzzle', 'self', 'coach'];

// 一条待记录点。时间戳按毫秒收，落到秒（10 位）会被这个下限挡掉：
// 那种传错的点会静默把曲线拉回 1970 年。
function chess_rating_point($recordedAt, $rating, $source, $note = null) {
    if (!is_int($recordedAt) || $recordedAt < 1000000000000 || $recordedAt > 4102444800000) {
        return null;
    }
    if (!is_int($rating) || $rating < 100 || $rating > 3000) {
        return null;
    }
    if (!in_array($source, CHESS_RATING_SOURCES, true)) {
        return null;
    }
    if ($note !== null && (!is_string($note) || strlen($note) > 60)) {
        return null;
    }
    return ['at' => $recordedAt, 'rating' => $rating, 'source' => $source, 'note' => $note];
}

// 幂等追加：同一个来源的最后一个点分数没变、或者送来的是旧时刻，都不写。
// 进度同步每隔几十秒就会带着同一个等级分来一次，不挡的话曲线会被一堆重复点压平。
function chess_rating_record($conn, $playerId, $point) {
    if ($point === null) {
        return false;
    }
    $stmt = $conn->prepare('SELECT rating, recorded_at FROM chess_rating_history WHERE player_id = ? AND source = ? ORDER BY recorded_at DESC LIMIT 1');
    if (!$stmt) {
        error_log('chess rating: lock failed: ' . $conn->error);
        return false;
    }
    $stmt->bind_param('is', $playerId, $point['source']);
    if (!$stmt->execute()) {
        $stmt->close();
        error_log('chess rating: read failed: ' . $conn->error);
        return false;
    }
    $last = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if ($last !== null && ((int) $last['rating'] === $point['rating'] || (int) $last['recorded_at'] >= $point['at'])) {
        return false;
    }
    $stmt = $conn->prepare('INSERT INTO chess_rating_history (player_id, recorded_at, rating, source, note) VALUES (?, ?, ?, ?, ?)');
    if (!$stmt) {
        error_log('chess rating: insert failed: ' . $conn->error);
        return false;
    }
    $note = $point['note'];
    $stmt->bind_param('iisss', $playerId, $point['at'], $point['rating'], $point['source'], $note);
    // 唯一键 (player_id, source, recorded_at) 兜住并发重复：撞上了就算没写。
    $written = $stmt->execute();
    $stmt->close();
    if (!$written) {
        error_log('chess rating: insert refused: ' . $conn->error);
    }
    return $written;
}
