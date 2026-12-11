<?php
// 上传棋谱的规则层：把 pgnUpload 切出来的对局验收成能入库的 v2 存档。
// 纯函数、不碰数据库 —— 读档与事务都在 chess_library_import.php 里。
//
// 走法一律用仓库里这份 PHP 引擎重放判合法。上传文件里写着什么就走什么：
// 引擎认不出的记号、走不通的着法、不吃不行的 ambiguity 都整局退回并指出
// 第几手，不静默跳过 —— 静默跳过等于把一局残棋存进战绩。

require_once __DIR__ . '/chess_engine.php';
require_once __DIR__ . '/chess_library_core.php';

// 与棋盘 library.js 的 MAX_GAMES、chess_guard.php 里 too_many_games 的话术
// 是同一个数：三处一起改。
const CHESS_LIBRARY_IMPORT_MAX = 60;

// 批次号由客户端生成，只当「整批撤销」的钥匙。长度压到 24 是为了让
// 'imp-<batch>-<序号>' 放得进 game_id 的 40 字符里。
const CHESS_LIBRARY_BATCH_PATTERN = '/^[a-z0-9]{8,24}$/';

/**
 * 一条 SAN 记号 → 结构；认不出返回 null。
 *
 * 宽容度是给真实文件的：注释符 [!?]、NAG、粘连的回合号、0-0、没写 '=' 的升变、
 * 记在走法屁股后面的 e.p. —— lichess / chess.com 的旧导出里这些都见得到，
 * pgnParser 那边也会先归一，这里再兜一次底。
 */
function chess_import_san_shape($token) {
    if (!is_string($token)) {
        return null;
    }
    $san = trim($token);
    $san = preg_replace('/^\d+\.(\.\.)?/', '', $san);      // 1.e4 / 12...e5
    $san = preg_replace('/\$[0-9]+$/', '', $san);          // 紧贴走法的 NAG
    $san = preg_replace('/[!?]+$/', '', $san);             // !? 注解
    $san = preg_replace('/\s*e\.?p\.?$/i', '', $san);      // exd6e.p.
    if ($san === '' || strlen($san) > 12) {
        return null;
    }
    if (preg_match('/^[0oO]-[0oO](-[0oO])?[+#]*$/', $san, $m)) {
        return ['castle' => isset($m[1]) && $m[1] !== '' ? 'q' : 'k'];
    }
    // 王车易位只认 O-O 写法之外，普通的 Kg1 也算：它和易位是同一个合法走法，
    // 结构匹配自然会落到那一步上，写库时统一换成 to_san 的 O-O。
    if (!preg_match('/^([KQRBN])?([a-h][1-8]?|[1-8])?x?([a-h][1-8])(?:=?([QRBNqrbn]))?[+#]*$/', $san, $m)) {
        return null;
    }
    $fromFile = null;
    $fromRank = null;
    if ($m[2] !== '') {
        if ($m[2][0] >= 'a' && $m[2][0] <= 'h') {
            $fromFile = ord($m[2][0]) - 97;
            if (strlen($m[2]) === 2) {
                $fromRank = 8 - (int) $m[2][1];
            }
        } else {
            $fromRank = 8 - (int) $m[2][0];
        }
    }
    return [
        'castle' => null,
        'piece' => $m[1],
        'fromFile' => $fromFile,
        'fromRank' => $fromRank,
        'to' => chess_engine_square_to_index($m[3]),
        'promotion' => ($m[4] ?? '') === '' ? null : strtolower($m[4]),
    ];
}

/**
 * 在当前局面里找这条记号指向哪一步。0 个候选不合法，多个候选是写得不全
 * （该消歧没消歧），都算退回 —— 猜一个等于替用户改棋。
 * 返回 ['move'=>, 'legal'=>] 或 ['error'=>'illegal'|'ambiguous']。
 */
function chess_import_find_move($pos, $shape) {
    $legal = chess_engine_legal_moves($pos);
    $matches = [];
    foreach ($legal as $move) {
        if ($shape['castle'] !== null) {
            if ($move['flags'] !== $shape['castle']) {
                continue;
            }
        } else {
            $type = chess_engine_type($move['piece']);
            $pieceOk = $shape['piece'] === '' ? $type === 'p' : strtoupper($type) === $shape['piece'];
            if (!$pieceOk || $move['to'] !== $shape['to']) {
                continue;
            }
            if ($shape['fromFile'] !== null && ($move['from'] & 7) !== $shape['fromFile']) {
                continue;
            }
            if ($shape['fromRank'] !== null && ($move['from'] >> 3) !== $shape['fromRank']) {
                continue;
            }
            if ($shape['promotion'] === null ? $move['promotion'] !== null : $move['promotion'] !== $shape['promotion']) {
                continue;
            }
        }
        $matches[] = $move;
    }
    if (count($matches) === 0) {
        return ['error' => 'illegal'];
    }
    if (count($matches) > 1) {
        return ['error' => 'ambiguous'];
    }
    return ['move' => $matches[0], 'legal' => $legal];
}

/**
 * 重放一局的原始 SAN。
 *
 * 成功：['sans' => 规范 SAN 列表]（之后存库、给复盘用的都是这份）。
 * 失败：['error' => 'replay', 'ply' => 0 起的第几手, 'san' => 原始记号, ...]；
 * 起点 FEN 坏掉时 ply/san 为 null、detail 是 'start_fen'。
 */
function chess_import_replay($sans, $startFen) {
    $pos = $startFen === null ? chess_engine_parse_fen(CHESS_ENGINE_START_FEN) : chess_engine_parse_fen($startFen);
    if ($pos === null) {
        return ['error' => 'replay', 'ply' => null, 'san' => null, 'detail' => 'start_fen'];
    }
    $out = [];
    foreach ($sans as $ply => $raw) {
        $shape = chess_import_san_shape($raw);
        if ($shape === null) {
            return ['error' => 'replay', 'ply' => $ply, 'san' => $raw, 'detail' => 'notation'];
        }
        $found = chess_import_find_move($pos, $shape);
        if (isset($found['error'])) {
            return ['error' => 'replay', 'ply' => $ply, 'san' => $raw, 'detail' => $found['error']];
        }
        $out[] = chess_engine_to_san($pos, $found['move'], $found['legal']);
        $pos = chess_engine_move($pos, $found['move']);
    }
    return ['sans' => $out];
}

/**
 * 结果对账：存档结果和 PGN 头写的必须一致。头缺失不受约束；
 * 任一边是 '*'（未定）都不算矛盾 —— '*' 本身就是「不知道」。
 */
function chess_import_result_error($result, $header) {
    if ($header === null || $header === '' || $header === '*' || $result === '*') {
        return null;
    }
    return $result === $header ? null : 'result_mismatch';
}

// 昵称比对不看大小写和首尾空格。多字节昵称 strtolower 是安全空操作。
function chess_import_name_key($value) {
    return is_string($value) ? strtolower(trim($value)) : '';
}

/**
 * 「我」执哪边：表头 White/Black 跟账号昵称对得上才算。两边都像或都不像
 * 就返回 null —— 猜测成白方会把输棋记成赢棋。
 */
function chess_import_color($white, $black, $nickname) {
    $name = chess_import_name_key($nickname);
    if ($name === '') {
        return null;
    }
    $isWhite = chess_import_name_key($white) === $name;
    $isBlack = chess_import_name_key($black) === $name;
    if ($isWhite === $isBlack) {
        return null;
    }
    return $isWhite ? 'w' : 'b';
}

/**
 * PGN 头里的等级分：只认 100–3000 的整数。认不出就是 null —— 不补 0、不补 400
 * （12-03 摘掉初始 400 就是同一个理由），也不夹到边界上假装读懂了。
 * 界限跟 chess_rating_point()、统计端那边是同一套。
 */
function chess_import_elo($value) {
    if (!is_int($value) || $value < 100 || $value > 3000) {
        return null;
    }
    return $value;
}

/**
 * 表头两个等级分 → 「我的」和「对手的」。
 *
 * 只有认得出我执哪边才分得清；认不出就两个都留空 —— 猜错会把对手分记成我的分，
 * 那比没有数更糟（战绩那一栏也是同一个口径）。
 */
function chess_import_ratings($whiteElo, $blackElo, $color) {
    if ($color !== 'w' && $color !== 'b') {
        return ['own' => null, 'opponent' => null];
    }
    return [
        'own' => chess_import_elo($color === 'w' ? $whiteElo : $blackElo),
        'opponent' => chess_import_elo($color === 'w' ? $blackElo : $whiteElo),
    ];
}

/**
 * 上传的一局 → 规范存档。
 *
 * 返回：
 *   ['game' => 规范 v2 存档, 'batch' => 批次号, 'ratings' => ['own'=>, 'opponent'=>]]  验收通过
 *   ['error' => ['code'=>'result_mismatch'|'replay', 'ply'=>?, ...]]  走法/结果不过关
 *   null                                        请求形状不对（bad_body）
 *
 * 服务器说了算的字段都在这里钉死：origin=imported、mode/level=null、
 * sans 换成重放后的规范写法、color 只按表头推——客户端塞什么都不认。
 * 等级分同理：只按表头里那两个数和我执哪边推，不采信客户端报的口径。
 */
function chess_library_import_game($body, $nickname) {
    if (!is_array($body) || ($body['origin'] ?? null) !== 'imported' || ($body['mode'] ?? null) !== null) {
        return null;
    }
    $batch = $body['importBatch'] ?? null;
    if (!is_string($batch) || !preg_match(CHESS_LIBRARY_BATCH_PATTERN, $batch)) {
        return null;
    }
    $sans = chess_library_sans($body['sans'] ?? null);
    if ($sans === null) {
        return null;
    }
    $startFen = $body['startFen'] ?? null;
    if ($startFen !== null && (!is_string($startFen) || $startFen === '' || strlen($startFen) > 100)) {
        return null;
    }
    $header = $body['headerResult'] ?? null;
    if ($header !== null && !is_string($header)) {
        return null;
    }
    if (chess_import_result_error($body['result'] ?? null, $header) !== null) {
        return ['error' => ['code' => 'result_mismatch']];
    }
    $replay = chess_import_replay($sans, $startFen);
    if (isset($replay['error'])) {
        return ['error' => [
            'code' => 'replay',
            'ply' => $replay['ply'],
            'san' => $replay['san'],
            'detail' => $replay['detail'],
        ]];
    }
    $body['v'] = 2;
    $body['sans'] = $replay['sans'];
    $body['color'] = chess_import_color($body['white'] ?? null, $body['black'] ?? null, $nickname);
    $ratings = chess_import_ratings($body['whiteElo'] ?? null, $body['blackElo'] ?? null, $body['color']);
    // 等级分不进存档 payload：它只是表头里的两个数，存成列就够（统计端按列读）。
    unset($body['headerResult'], $body['whiteElo'], $body['blackElo']);
    $game = chess_library_validate($body);
    if ($game === null) {
        return null;
    }
    return ['game' => $game, 'batch' => $batch, 'ratings' => $ratings];
}

/**
 * 额度账：导入这批之后，哪些旧局会被挤掉、哪些新局根本放不下。
 *
 * 规则只有一条：并集（现有 + 新进）按 at 从新到旧留 CHESS_LIBRARY_IMPORT_MAX 局；
 * 同一时刻新进的排前面（用户刚选的这批算「更新」）。id 已在库里的算重试：
 * 原地不动，不参与竞争，也不会被挤掉 —— 但它占着的那一格要从额度里扣掉，
 * 不然重试加新局就能把库顶过 60。
 *
 * $rows 每行 {game_id, at, white, black, origin}；$incoming 每项 {id, at, index, white, black}。
 * 返回 {max, used, incoming, already, fit, evict[], drop[]}：
 *   evict —— 会被挤掉的现有对局（最旧在前，带展示用名字）
 *   drop  —— 放不下的新局：要用户明说要丢才丢（commit 的 dropOld）
 */
function chess_library_import_plan($rows, $incoming, $max = CHESS_LIBRARY_IMPORT_MAX) {
    $existing = [];
    foreach ($rows as $row) {
        $existing[(string) $row['game_id']] = $row;
    }
    $already = 0;
    $fresh = [];
    $incomingIds = [];
    foreach ($incoming as $index => $game) {
        $incomingIds[(string) $game['id']] = true;
        if (isset($existing[(string) $game['id']])) {
            $already++;
        } else {
            $game['index'] = $index + 1;
            $fresh[] = $game;
        }
    }
    $candidates = [];
    foreach ($existing as $id => $row) {
        if (isset($incomingIds[$id])) {
            continue;
        }
        $candidates[] = ['incoming' => false, 'id' => $id, 'at' => (int) $row['at'], 'row' => $row];
    }
    foreach ($fresh as $game) {
        $candidates[] = ['incoming' => true, 'id' => (string) $game['id'], 'at' => (int) $game['at'], 'game' => $game];
    }
    usort($candidates, static function ($a, $b) {
        if ($a['at'] !== $b['at']) {
            return $b['at'] <=> $a['at'];
        }
        if ($a['incoming'] !== $b['incoming']) {
            return $a['incoming'] ? -1 : 1;
        }
        return strcmp($a['id'], $b['id']);
    });
    // 重试的那几行已经在库里占着格子，先从额度里扣掉，剩下的才让新局去竞争
    $keep = array_slice($candidates, 0, max(0, $max - $already));
    $keptExisting = [];
    $keptIncoming = [];
    foreach ($keep as $entry) {
        if ($entry['incoming']) {
            $keptIncoming[(string) $entry['id']] = true;
        } else {
            $keptExisting[$entry['id']] = true;
        }
    }
    $evict = [];
    foreach ($existing as $id => $row) {
        // 重试的行原位留着，绝不能出现在挤掉名单里 —— commit 会照着名单删行
        if (isset($incomingIds[$id]) || isset($keptExisting[$id])) {
            continue;
        }
        $evict[] = [
            'gameId' => $id,
            'at' => (int) $row['at'],
            'white' => (string) ($row['white'] ?? ''),
            'black' => (string) ($row['black'] ?? ''),
            'origin' => (string) ($row['origin'] ?? 'played'),
        ];
    }
    usort($evict, static function ($a, $b) {
        return $a['at'] <=> $b['at'];
    });
    $drop = [];
    foreach ($fresh as $game) {
        if (!isset($keptIncoming[(string) $game['id']])) {
            $drop[] = [
                'index' => $game['index'],
                'id' => (string) $game['id'],
                'at' => (int) $game['at'],
                'white' => (string) ($game['white'] ?? ''),
                'black' => (string) ($game['black'] ?? ''),
            ];
        }
    }
    return [
        'max' => $max,
        'used' => count($existing),
        'incoming' => count($incoming),
        'already' => $already,
        'fit' => count($keptIncoming),
        'evict' => $evict,
        'drop' => $drop,
    ];
}
