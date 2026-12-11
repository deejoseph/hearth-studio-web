<?php
require_once __DIR__ . '/chess_guard.php';
require_once __DIR__ . '/chess_library_core.php';
require_once __DIR__ . '/chess_library_import_core.php';
require_once __DIR__ . '/chess_rating_core.php';

// 上传棋谱的入库通道。三个动作：
//   plan   —— 验收全部对局 + 算额度账（会挤掉哪几局、哪几局放不下），不写库
//   commit —— 再验收一遍，锁住这个账号的棋谱库，按用户确认过的账目执行
//   undo   —— 按批次号整批撤销（用户传错文件是常事）
//
// 和棋谱库其它端点一样只动自己账号的行；上传是「给自己库里添东西」，
// 跟开房/进房同一条门禁：邮箱验证过才准用。

$playerId = chess_require_verified();
$body = chess_read_body();
$action = $body['action'] ?? null;
if (!in_array($action, ['plan', 'commit', 'undo'], true)) {
    chess_err('bad_body');
}

$conn = chess_db();
chess_schema($conn);

// 撤销不带对局内容（按批次号删），所以放在 games 校验之前 —— 先处理它。
if ($action === 'undo') {
    $undoBatch = $body['batch'] ?? null;
    if (!is_string($undoBatch) || !preg_match(CHESS_LIBRARY_BATCH_PATTERN, $undoBatch)) {
        chess_err('bad_batch');
    }
    $conn->begin_transaction();
    $stmt = $conn->prepare('SELECT game_id, revision FROM chess_library WHERE player_id = ? AND import_batch = ? FOR UPDATE');
    if (!$stmt) {
        $conn->rollback();
        chess_err('service');
    }
    $stmt->bind_param('is', $playerId, $undoBatch);
    if (!$stmt->execute()) {
        $stmt->close();
        $conn->rollback();
        chess_err('service');
    }
    $result = $stmt->get_result();
    $ids = [];
    $maxRevision = 0;
    while ($row = $result->fetch_assoc()) {
        $ids[] = (string) $row['game_id'];
        $maxRevision = max($maxRevision, (int) $row['revision']);
    }
    $stmt->close();
    // 等级分点跟着批次走：棋谱撤了，那些点也该一起走，不然曲线里会留着
    // 一批已经不存在的对局带来的分数。
    $dropPoints = $conn->prepare('DELETE FROM chess_rating_history WHERE player_id = ? AND import_batch = ?');
    if (!$dropPoints) {
        $conn->rollback();
        chess_err('service');
    }
    $dropPoints->bind_param('is', $playerId, $undoBatch);
    if (!$dropPoints->execute()) {
        $dropPoints->close();
        $conn->rollback();
        chess_err('server');
    }
    $dropPoints->close();
    if (!$ids) {
        // 重试/重复点撤销都走这里：已经没了就是撤干净了
        $conn->commit();
        chess_json(['ok' => true, 'batch' => $undoBatch, 'removed' => 0, 'revision' => 0]);
    }
    $revision = chess_import_revision($conn, $playerId, $maxRevision);
    $tombstone = $conn->prepare('INSERT INTO chess_library_tombstones (player_id, game_id, revision) VALUES (?, ?, ?)'
        . ' ON DUPLICATE KEY UPDATE revision = VALUES(revision)');
    if (!$tombstone) {
        $conn->rollback();
        chess_err('service');
    }
    foreach ($ids as $id) {
        $tombstone->bind_param('isi', $playerId, $id, $revision);
        if (!$tombstone->execute()) {
            $tombstone->close();
            $conn->rollback();
            chess_err('server');
        }
    }
    $tombstone->close();
    $delete = $conn->prepare('DELETE FROM chess_library WHERE player_id = ? AND import_batch = ?');
    if (!$delete) {
        $conn->rollback();
        chess_err('service');
    }
    $delete->bind_param('is', $playerId, $undoBatch);
    if (!$delete->execute()) {
        $delete->close();
        $conn->rollback();
        chess_err('server');
    }
    $delete->close();
    $conn->commit();
    chess_json(['ok' => true, 'batch' => $undoBatch, 'removed' => count($ids), 'revision' => $revision]);
}

$games = $body['games'] ?? null;
if (!is_array($games) || count($games) === 0) {
    chess_err('bad_body');
}
if (count($games) > CHESS_LIBRARY_IMPORT_MAX) {
    chess_err('too_many_games');
}

$stmt = $conn->prepare('SELECT nickname FROM chess_players WHERE id = ?');
if (!$stmt) {
    chess_err('service');
}
$stmt->bind_param('i', $playerId);
if (!$stmt->execute()) {
    $stmt->close();
    chess_err('service');
}
$player = $stmt->get_result()->fetch_assoc();
$stmt->close();
$nickname = (string) ($player['nickname'] ?? '');

// 先整批验收，一局不过就整批不动：宁可让用户重挑文件，也不存半批进去。
$canonical = [];
$ratings = [];
$batch = null;
foreach ($games as $index => $raw) {
    $checked = chess_library_import_game($raw, $nickname);
    if ($checked === null) {
        chess_err('bad_body', ['game' => $index + 1]);
    }
    if (isset($checked['error'])) {
        $error = $checked['error'];
        chess_err($error['code'], [
            'game' => $index + 1,
            'ply' => $error['ply'] ?? null,
            'san' => $error['san'] ?? null,
            'detail' => $error['detail'] ?? null,
        ]);
    }
    if ($batch === null) {
        $batch = $checked['batch'];
    } elseif ($batch !== $checked['batch']) {
        chess_err('bad_batch', ['game' => $index + 1]);
    }
    $canonical[] = $checked['game'];
    $ratings[$checked['game']['id']] = $checked['ratings'];
}

$incoming = [];
foreach ($canonical as $game) {
    $incoming[] = ['id' => $game['id'], 'at' => $game['at'], 'white' => $game['white'], 'black' => $game['black']];
}

/** 这个账号现有的棋谱行，plan 与 commit 共用同一份读法。 */
function chess_import_rows($conn, $playerId, $lock) {
    $sql = 'SELECT game_id, finished_at, white_name, black_name, origin, revision FROM chess_library'
        . ' WHERE player_id = ? ORDER BY id ASC' . ($lock ? ' FOR UPDATE' : '');
    $stmt = $conn->prepare($sql);
    if (!$stmt) {
        chess_err('service');
    }
    $stmt->bind_param('i', $playerId);
    if (!$stmt->execute()) {
        $stmt->close();
        chess_err('service');
    }
    $result = $stmt->get_result();
    $rows = [];
    while ($row = $result->fetch_assoc()) {
        $rows[] = [
            'game_id' => (string) $row['game_id'],
            'at' => (int) $row['finished_at'],
            'white' => (string) $row['white_name'],
            'black' => (string) $row['black_name'],
            'origin' => (string) $row['origin'],
            'revision' => (int) $row['revision'],
        ];
    }
    $stmt->close();
    return $rows;
}

if ($action === 'plan') {
    chess_json(['ok' => true, 'plan' => chess_library_import_plan(chess_import_rows($conn, $playerId, false), $incoming)]);
}

// 用户确认过的挤掉名单必须一字不差地覆盖重算出来的名单：中途库里多出来
// 的旧局不在名单里就说明额度账变了，让用户重新确认，绝不自己加戏。
$confirmed = $body['evict'] ?? null;
if (!is_array($confirmed)) {
    chess_err('bad_body');
}
$confirmedIds = [];
foreach ($confirmed as $id) {
    if (!is_string($id)) {
        chess_err('bad_body');
    }
    $confirmedIds[$id] = true;
}
$dropOld = ($body['dropOld'] ?? false) === true;
// 等级分点要用户明确点头才写：这一栏是「我在别的平台上的等级分」，写进去会
// 出现在等级分曲线的上传那一栏里，不该是谁传个文件就悄悄发生的事。
$recordRatings = ($body['recordRatings'] ?? false) === true;

$conn->begin_transaction();
$rows = chess_import_rows($conn, $playerId, true);
$plan = chess_library_import_plan($rows, $incoming);
foreach ($plan['evict'] as $row) {
    if (!isset($confirmedIds[$row['gameId']])) {
        $conn->rollback();
        chess_err('plan_stale', ['plan' => $plan]);
    }
}
if ($plan['drop'] && !$dropOld) {
    $conn->rollback();
    chess_err('quota', ['plan' => $plan]);
}
$maxRevision = 0;
foreach ($rows as $row) {
    $maxRevision = max($maxRevision, (int) ($row['revision'] ?? 0));
}
$revision = chess_import_revision($conn, $playerId, $maxRevision);

$tombstone = $conn->prepare('INSERT INTO chess_library_tombstones (player_id, game_id, revision) VALUES (?, ?, ?)'
    . ' ON DUPLICATE KEY UPDATE revision = VALUES(revision)');
$delete = $conn->prepare('DELETE FROM chess_library WHERE player_id = ? AND game_id = ?');
if (!$tombstone || !$delete) {
    $conn->rollback();
    chess_err('service');
}
$evicted = [];
foreach ($plan['evict'] as $row) {
    $id = $row['gameId'];
    $tombstone->bind_param('isi', $playerId, $id, $revision);
    if (!$tombstone->execute()) {
        $tombstone->close();
        $delete->close();
        $conn->rollback();
        chess_err('server');
    }
    $delete->bind_param('is', $playerId, $id);
    if (!$delete->execute()) {
        $tombstone->close();
        $delete->close();
        $conn->rollback();
        chess_err('server');
    }
    $evicted[] = $id;
}
$tombstone->close();
$delete->close();

// 与 plan 同一套账：drop 里的不写；库里已有的（重试）不动；其余都写。
$existingIds = [];
foreach ($rows as $row) {
    $existingIds[$row['game_id']] = true;
}
$dropIds = [];
foreach ($plan['drop'] as $drop) {
    $dropIds[$drop['id']] = true;
}
$insert = $conn->prepare('INSERT INTO chess_library (player_id, game_id, finished_at, mode, level, sans, result, white_name, black_name, control_initial, control_increment, termination, payload, revision, ply_count, opening_eco, opening_name, accuracy, blunders, mistakes, inaccuracies, player_color, origin, import_batch, opponent_rating) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE finished_at=VALUES(finished_at), mode=VALUES(mode), level=VALUES(level), sans=VALUES(sans), result=VALUES(result), white_name=VALUES(white_name), black_name=VALUES(black_name), control_initial=VALUES(control_initial), control_increment=VALUES(control_increment), termination=VALUES(termination), payload=VALUES(payload), revision=VALUES(revision), ply_count=VALUES(ply_count), opening_eco=VALUES(opening_eco), opening_name=VALUES(opening_name), accuracy=VALUES(accuracy), blunders=VALUES(blunders), mistakes=VALUES(mistakes), inaccuracies=VALUES(inaccuracies), player_color=VALUES(player_color), origin=VALUES(origin), import_batch=VALUES(import_batch), opponent_rating=VALUES(opponent_rating)');
if (!$insert) {
    $conn->rollback();
    chess_err('service');
}
// 等级分点不走 chess_rating_record()：那条路是给进度同步用的（同一个来源的
// 末点没变、或时刻更旧就不写），而上传的棋谱是按文件里的历史时刻补点，
// 顺着那条规则大部分点都会被丢掉。
$ratingStmt = null;
if ($recordRatings) {
    $ratingStmt = $conn->prepare('INSERT INTO chess_rating_history (player_id, recorded_at, rating, source, origin, import_batch)'
        . ' VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE rating=VALUES(rating), origin=VALUES(origin), import_batch=VALUES(import_batch)');
    if (!$ratingStmt) {
        $conn->rollback();
        chess_err('service');
    }
}
$imported = 0;
$already = 0;
$skipped = 0;
$points = 0;
foreach ($canonical as $game) {
    if (isset($dropIds[$game['id']])) {
        $skipped++;
        continue;
    }
    if (isset($existingIds[$game['id']])) {
        $already++;
        continue;
    }
    $game['revision'] = $revision;
    $sansJson = json_encode($game['sans'], JSON_UNESCAPED_UNICODE);
    $payloadJson = json_encode($game, JSON_UNESCAPED_UNICODE);
    $controlInitial = $game['control'][0] ?? null;
    $controlIncrement = $game['control'][1] ?? null;
    $stats = chess_library_stats($game);
    $opponent = $ratings[$game['id']]['opponent'] ?? null;
    $insert->bind_param(
        'isissssssiissiissiiiisssi',
        $playerId,
        $game['id'],
        $game['at'],
        $game['mode'],
        $game['level'],
        $sansJson,
        $game['result'],
        $game['white'],
        $game['black'],
        $controlInitial,
        $controlIncrement,
        $game['termination'],
        $payloadJson,
        $game['revision'],
        $stats['plyCount'],
        $stats['openingEco'],
        $stats['openingName'],
        $stats['accuracy'],
        $stats['blunders'],
        $stats['mistakes'],
        $stats['inaccuracies'],
        $game['color'],
        'imported',
        $batch,
        $opponent
    );
    if (!$insert->execute()) {
        $insert->close();
        if ($ratingStmt) {
            $ratingStmt->close();
        }
        $conn->rollback();
        chess_err('server');
    }
    $imported++;
    if ($ratingStmt === null) {
        continue;
    }
    // 只记「我在那个平台上的等级分」；对手分进 opponent_rating 列，不进曲线。
    $point = chess_rating_point($game['at'], $ratings[$game['id']]['own'] ?? null, 'self');
    if ($point === null) {
        continue;
    }
    $ratingStmt->bind_param('iiisss', $playerId, $point['at'], $point['rating'], $point['source'], 'imported', $batch);
    if (!$ratingStmt->execute()) {
        $insert->close();
        $ratingStmt->close();
        $conn->rollback();
        chess_err('server');
    }
    $points++;
}
$insert->close();
if ($ratingStmt) {
    $ratingStmt->close();
}
$conn->commit();
chess_json([
    'ok' => true,
    'batch' => $batch,
    'imported' => $imported,
    'already' => $already,
    'evicted' => $evicted,
    'skipped' => $skipped,
    'ratings' => $points,
    'revision' => $revision,
]);

/** 这一批写入用的统一 revision：比库里、墓碑里所有旧值都大，也比客户端时钟稳。 */
function chess_import_revision($conn, $playerId, $floor) {
    $stmt = $conn->prepare('SELECT revision FROM chess_library_tombstones WHERE player_id = ? ORDER BY revision DESC LIMIT 1 FOR UPDATE');
    if (!$stmt) {
        chess_err('service');
    }
    $stmt->bind_param('i', $playerId);
    if (!$stmt->execute()) {
        $stmt->close();
        chess_err('service');
    }
    $row = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    $now = (int) round(microtime(true) * 1000);
    return max($now, $floor + 1, (int) ($row['revision'] ?? 0) + 1);
}
