<?php
// 棋谱库回填：把「分析列」补到加列之前存进去的那些旧行上。
// 统计端点（chess_stats.php）只读这几列，旧行留空就会让面板报出假的空态。
// 这里是纯规则层：不碰数据库，读档与算数一律走 chess_library_core.php，不另写一套口径。

require_once __DIR__ . '/chess_library_core.php';

// 列名 → 绑定类型。回填只写这几列，revision / payload / sans 一概不动：
// 客户端拿 revision 判冲突，派生列不是它报的东西，改了它下次同步就该打架。
const CHESS_BACKFILL_COLUMNS = [
    'ply_count' => 'i',
    'opening_eco' => 's',
    'opening_name' => 's',
    'accuracy' => 'i',
    'blunders' => 'i',
    'mistakes' => 'i',
    'inaccuracies' => 'i',
    'player_color' => 's',
    'level' => 's',
];

// 引擎档位名（main.js 的 PGN_LEVEL）。列里存的不是这几个之一，就是当年按整型绑坏掉的
// '0' —— 'medium' 被压成 0 那个 bug，见 chess_library_save.php 的绑定串。
const CHESS_BACKFILL_LEVELS = ['easy', 'medium', 'hard'];

/**
 * 这一局该存的难度名。存档里带真名就用它；带不了就从对手名字里捞
 * （pgnNames 把难度写在 'Computer (Medium)' 里）。认不出来返回 null，宁可空着。
 */
function chess_backfill_level($game) {
    if (($game['mode'] ?? null) !== 'computer') {
        return null;
    }
    $level = $game['level'] ?? null;
    if (is_string($level) && in_array($level, CHESS_BACKFILL_LEVELS, true)) {
        return $level;
    }
    foreach ([$game['white'] ?? null, $game['black'] ?? null] as $name) {
        if (is_string($name) && preg_match('/^Computer \((Easy|Medium|Hard)\)$/', $name, $match)) {
            return strtolower($match[1]);
        }
    }
    return null;
}

/**
 * 本设备执哪一边。#449 之前的存档没记 color，但名字里有线索：
 * 跟电脑下是一边 'Player'、一边 'Computer (…)'；在线对局两边都是昵称，
 * 只有一边跟账号昵称对得上才算认出来，两边都像或都不像就当不知道。
 * 讲解（local）两边是同一个人，按设计留 null。
 */
function chess_backfill_color($game, $nickname) {
    $known = chess_library_color($game['color'] ?? null);
    if ($known !== null) {
        return $known;
    }
    $mode = $game['mode'] ?? null;
    if ($mode === 'computer') {
        $white = chess_backfill_is_engine((string) ($game['white'] ?? ''));
        $black = chess_backfill_is_engine((string) ($game['black'] ?? ''));
        return $white === $black ? null : ($white ? 'b' : 'w');
    }
    if ($mode === 'online') {
        $name = trim((string) $nickname);
        if ($name === '') {
            return null;
        }
        $white = $game['white'] === $name;
        $black = $game['black'] === $name;
        return $white === $black ? null : ($white ? 'w' : 'b');
    }
    return null;
}

function chess_backfill_is_engine($name) {
    // 带上括号：'Computer (Medium)' 才是引擎那一方，昵称里恰好以 Computer 开头的不算认出来
    return strpos($name, 'Computer (') === 0;
}

/**
 * 该补哪些列、补成什么。返回空数组表示这行已经对了；返回 null 表示读不出来。
 * 只列真不一样的，一遍跑完第二遍就是空更新 —— 幂等靠这里，不靠调用方记状态。
 */
function chess_backfill_patch($row, $nickname) {
    $game = chess_library_game($row);
    if ($game === null) {
        return null;
    }
    $stats = chess_library_stats($game);
    // 列里已经存着 w/b 就不覆盖：那是存档自己报的一方，比从名字推出来的更可信
    $storedColor = chess_library_color($row['player_color'] ?? null);
    $wanted = [
        'ply_count' => $stats['plyCount'],
        'opening_eco' => $stats['openingEco'],
        'opening_name' => $stats['openingName'],
        'accuracy' => $stats['accuracy'],
        'blunders' => $stats['blunders'],
        'mistakes' => $stats['mistakes'],
        'inaccuracies' => $stats['inaccuracies'],
        'player_color' => $storedColor ?? chess_backfill_color($game, $nickname),
        'level' => chess_backfill_level($game),
    ];
    $patch = [];
    foreach ($wanted as $column => $value) {
        if (chess_backfill_differs($value, $row[$column] ?? null, CHESS_BACKFILL_COLUMNS[$column] === 'i')) {
            $patch[$column] = $value;
        }
    }
    return $patch;
}

// mysqli 取回来的数字是字符串：'4' 跟 4 得算一样。空串是当年写坏的，NULL 才是「没有」，
// 所以 '' 一律算不一样，顺手归一。
function chess_backfill_differs($wanted, $stored, $isInt) {
    if ($wanted === null) {
        return $stored !== null;
    }
    if ($stored === null || $stored === '') {
        return true;
    }
    return $isInt ? (int) $stored !== (int) $wanted : (string) $stored !== (string) $wanted;
}
