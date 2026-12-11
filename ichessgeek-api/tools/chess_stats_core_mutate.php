<?php
/**
 * 反向验证：故意把统计规则层改坏十四处，看测试能不能各抓到一类问题。
 *
 *   D:/tmp/php81/php.exe tools/chess_stats_core_mutate.php   （约 10 秒）
 *
 * 断言全绿既可能说明规则层对，也可能说明测试压根没在看。每处变异只改一行，
 * 改的就是分账链上一条独立规则 —— 来源过滤、认不出的来源归哪边、空态码跟不跟
 * 来源走、上传那一栏的准确率空态、等级分点的来源过滤、两档曲线的分账、顶层还
 * 放不放那六个版块、截断标记、三档是否都发、趋势里的错着按不按手数折算。
 *
 * 规则层与测试各拷一份到系统临时目录，保持 v1/ 与 tools/ 的相对位置 —— 测试里
 * `require __DIR__ . '/../v1/chess_stats_core.php'` 才会指向被改坏的那一份，
 * 仓库里的真文件一个字都不动。
 *
 * 退出码：0 = 十三处全变红且控制组全绿；1 = 有一处没抓到或控制组不干净。
 * 这文件不部署：它在 tools/ 下，而只有 v1/ 会同步到服务器的 /api/v1/。
 */

$root = dirname(__DIR__);
$core_src = $root . '/v1/chess_stats_core.php';
$test_src = $root . '/tools/chess_stats_core_test.php';
$scratch = sys_get_temp_dir() . '/chess_stats_core_mutate';

foreach ([$core_src, $test_src] as $path) {
    if (!is_readable($path)) {
        fwrite(STDERR, "missing: {$path}\n");
        exit(2);
    }
}
@mkdir($scratch . '/v1', 0777, true);
@mkdir($scratch . '/tools', 0777, true);
$core = $scratch . '/v1/chess_stats_core.php';
$test = $scratch . '/tools/chess_stats_core_test.php';
$clean = file_get_contents($core_src);
// 测试每轮从仓库重读：留着的旧副本会掩盖"改了规则但跑的是老测试"。
file_put_contents($test, file_get_contents($test_src));

/** 每处变异：找不到要改的那一行 = 规则层长过了这行，这条结论作废，脚本会报错。 */
$mutations = [
    'M1 来源过滤失效' => [
        'if (chess_stats_in_origin($game[\'origin\'], $origin)) {',
        'if (true) {',
    ],
    'M2 合起来那一档被清空' => [
        '        return $games;',
        '        return [];',
    ],
    'M3 认不出的来源归上传' => [
        'return in_array($value, CHESS_STATS_ORIGINS, true) ? $value : CHESS_STATS_ORIGIN_PLAYED;',
        'return in_array($value, CHESS_STATS_ORIGINS, true) ? $value : CHESS_STATS_ORIGIN_IMPORTED;',
    ],
    'M4 空态码不跟来源走' => [
        '$reason = $origin === CHESS_STATS_ORIGIN_IMPORTED ? \'no_imported_games\' : \'no_games\';',
        '$reason = \'no_games\';',
    ],
    'M5 上传那栏报成没复盘过' => [
        '$reason = $origin === CHESS_STATS_ORIGIN_IMPORTED ? \'imported_not_analyzed\' : \'no_analyzed_games\';',
        '$reason = \'no_analyzed_games\';',
    ],
    'M6 趋势的空态不跟来源走' => [
        '$trend[\'reason\'] = $origin === CHESS_STATS_ORIGIN_IMPORTED ? \'imported_not_analyzed\' : \'no_analyzed_games\';',
        '$trend[\'reason\'] = \'no_analyzed_games\';',
    ],
    'M7 等级分点不按来源过滤' => [
        'if (!chess_stats_in_origin($raw[\'origin\'] ?? null, $origin)) {',
        'if (false) {',
    ],
    'M8 曲线空态不跟来源走' => [
        '$reason = $origin === CHESS_STATS_ORIGIN_IMPORTED ? \'no_imported_rating_points\' : \'no_rating_points\';',
        '$reason = \'no_rating_points\';',
    ],
    'M9 行的来源写死平台' => [
        '\'origin\' => chess_stats_origin($raw[\'origin\'] ?? null),',
        '\'origin\' => CHESS_STATS_ORIGIN_PLAYED,',
    ],
    'M10 只发合起来那一档' => [
        'const CHESS_STATS_SOURCES = [CHESS_STATS_ORIGIN_PLAYED, CHESS_STATS_ORIGIN_IMPORTED, CHESS_STATS_ORIGIN_ALL];',
        'const CHESS_STATS_SOURCES = [CHESS_STATS_ORIGIN_ALL];',
    ],
    'M11 顶层又把版块放回去' => [
        '        \'sources\' => $sources,',
        '        \'sources\' => $sources, \'totals\' => $sources[CHESS_STATS_ORIGIN_ALL][\'totals\'],',
    ],
    'M12 截断标记丢了' => [
        '\'truncated\' => $truncated === true,',
        '\'truncated\' => false,',
    ],
    'M13 曲线不分账' => [
        '\'ratings\' => chess_stats_ratings($rawPoints, $origin),',
        '\'ratings\' => chess_stats_ratings($rawPoints),',
    ],
    'M14 失误率不按手数折算' => [
        '\'errorsPer10\' => $bucket[\'plies\'] > 0 ? round($bucket[\'errors\'] / $bucket[\'plies\'] * 10, 1) : null,',
        '\'errorsPer10\' => $bucket[\'errors\'] > 0 ? $bucket[\'errors\'] : null,',
    ],
    '控制：一个字都不改' => [null, null],
];

/** 从测试输出里抠结论：控制组的 OK 行、第一条失败样本、有没有直接崩掉。 */
function read_verdict(array $lines): array
{
    $verdict = ['ok' => false, 'samples' => [], 'crash' => null];
    foreach ($lines as $line) {
        if (preg_match('/^(?:PHP )?(?:Parse error|Fatal error)/', $line)) {
            $verdict['crash'] = trim($line);
        }
        if (preg_match('/^OK: /', $line)) {
            $verdict['ok'] = true;
        }
        if ($line !== '' && $line !== 'FAIL:' && !preg_match('/^(?:Warning|Deprecated|Notice|PHP|OK:)/', $line)) {
            $verdict['samples'][] = $line;
        }
    }
    return $verdict;
}

$failures = [];
foreach ($mutations as $label => [$needle, $replacement]) {
    if ($needle === null) {
        file_put_contents($core, $clean);
    } elseif (strpos($clean, $needle) === false) {
        echo "!! {$label}: 规则层里找不到要改的那一行，这条结论作废\n";
        $failures[] = $label . '（改不动）';
        continue;
    } else {
        file_put_contents($core, str_replace($needle, $replacement, $clean));
    }

    $out = [];
    $code = 0;
    exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($test) . ' 2>&1', $out, $code);
    $verdict = read_verdict($out);

    $isControl = $needle === null;
    if ($isControl) {
        $green = $code === 0 && $verdict['ok'];
        $answer = $green ? '全绿' : '不干净：' . ($verdict['crash'] ?? ($verdict['samples'][0] ?? '没跑到结论那一行'));
        if (!$green) {
            $failures[] = $label . '（控制组不干净）';
        }
    } elseif ($code !== 0) {
        $answer = '抓到：' . ($verdict['samples'][0] ?? $verdict['crash'] ?? '?');
    } else {
        $answer = '没抓到 —— 用例里没有能暴露它的输入';
        $failures[] = $label . '（漏了）';
    }
    printf("%-24s %s\n", $label, $answer);

    if (!$isControl && $code === 0) {
        foreach (array_slice($out, 0, 4) as $line) {
            echo "    (原始输出) {$line}\n";
        }
    }
}

foreach ([$core, $test] as $path) {
    @unlink($path);
}
@rmdir($scratch . '/v1');
@rmdir($scratch . '/tools');
@rmdir($scratch);

if ($failures) {
    echo "\n反向验证不成立：" . implode('、', $failures) . "\n";
    exit(1);
}
echo "\n" . (count($mutations) - 1) . " 处变异全部变红，控制组全绿 —— 分账链上的规则确实逐条在被比对。\n";
exit(0);
