<?php
/**
 * 反向验证：故意把上传规则层改坏十七处，看测试能不能各抓到一类问题。
 *
 *   D:/tmp/php81/php.exe tools/chess_library_import_core_mutate.php   （约 10 秒）
 *
 * 和 chess_room_core_mutate.php 同一个道理：断言全绿既可能说明规则层对，
 * 也可能说明测试压根没在看。每处变异只改一行，改的就是导入链上一条独立规则
 * （剥注解、易位方向、升变比对、消歧、结果对账、颜色推断、同刻排序、起点 FEN、
 * 重试行的去留与额度、规范 SAN、批次号格式、结果矛盾拦截，以及表头等级分的
 * 界限、我的分/对手分各取哪一栏、认不出我执哪边时两个都留空）。
 *
 * 规则层与测试各拷一份到系统临时目录，保持 v1/ 与 tools/ 的相对位置 —— 测试里
 * `require __DIR__ . '/../v1/chess_library_import_core.php'` 才会指向被改坏的
 * 那一份，仓库里的真文件一个字都不动。
 *
 * 退出码：0 = 十七处全变红且控制组全绿；1 = 有一处没抓到或控制组不干净。
 * 这文件不部署：它在 tools/ 下，而只有 v1/ 会同步到服务器的 /api/v1/。
 */

$root = dirname(__DIR__);
$core_src = $root . '/v1/chess_library_import_core.php';
$test_src = $root . '/tools/chess_library_import_core_test.php';
$scratch = sys_get_temp_dir() . '/chess_library_import_core_mutate';

foreach ([$core_src, $root . '/v1/chess_library_core.php', $root . '/v1/chess_engine.php', $test_src] as $path) {
    if (!is_readable($path)) {
        fwrite(STDERR, "missing: {$path}\n");
        exit(2);
    }
}
@mkdir($scratch . '/v1', 0777, true);
@mkdir($scratch . '/tools', 0777, true);
$core = $scratch . '/v1/chess_library_import_core.php';
$test = $scratch . '/tools/chess_library_import_core_test.php';
$clean = file_get_contents($core_src);
// 引擎、校验层和测试每轮从仓库重读：留着的旧副本会掩盖"改了规则但跑的是老测试"。
file_put_contents($scratch . '/v1/chess_library_core.php', file_get_contents($root . '/v1/chess_library_core.php'));
file_put_contents($scratch . '/v1/chess_engine.php', file_get_contents($root . '/v1/chess_engine.php'));
file_put_contents($test, file_get_contents($test_src));

/** 每处变异：找不到要改的那一行 = 规则层长过了这行，这条结论作废，脚本会报错。 */
$mutations = [
    'M1 注解不再剥' => [
        "preg_replace('/[!?]+$/', '', \$san)",
        "preg_replace('/^NEVER!?\$/', '', \$san)",
    ],
    'M2 易位方向写反' => [
        "isset(\$m[1]) && \$m[1] !== '' ? 'q' : 'k'",
        "isset(\$m[1]) && \$m[1] !== '' ? 'k' : 'q'",
    ],
    'M3 升变不再比对' => [
        "if (\$shape['promotion'] === null ? \$move['promotion'] !== null : \$move['promotion'] !== \$shape['promotion']) {",
        'if (false) {',
    ],
    'M4 文件消歧被忽略' => [
        "if (\$shape['fromFile'] !== null && (\$move['from'] & 7) !== \$shape['fromFile']) {",
        'if (false) {',
    ],
    'M5 表头 * 不再豁免' => [
        "if (\$header === null || \$header === '' || \$header === '*' || \$result === '*') {",
        "if (\$header === null || \$header === '') {",
    ],
    'M6 两边同名猜成白方' => [
        'if ($isWhite === $isBlack) {',
        'if ($isWhite === $isBlack && !$isWhite) {',
    ],
    'M7 同时刻旧局优先' => [
        "return \$a['incoming'] ? -1 : 1;",
        "return \$a['incoming'] ? 1 : -1;",
    ],
    'M8 起点 FEN 不认' => [
        '$pos = $startFen === null ? chess_engine_parse_fen(CHESS_ENGINE_START_FEN) : chess_engine_parse_fen($startFen);',
        '$pos = chess_engine_parse_fen(CHESS_ENGINE_START_FEN);',
    ],
    'M9 重试行进挤掉名单' => [
        'if (isset($incomingIds[$id]) || isset($keptExisting[$id])) {',
        'if (isset($keptExisting[$id])) {',
    ],
    'M10 重试不扣额度' => [
        'array_slice($candidates, 0, max(0, $max - $already))',
        'array_slice($candidates, 0, max(0, $max))',
    ],
    'M11 不换规范 SAN' => [
        "    \$body['sans'] = \$replay['sans'];",
        '    $body[\'sans\'] = $sans;',
    ],
    'M12 批次号格式不校验' => [
        "const CHESS_LIBRARY_BATCH_PATTERN = '/^[a-z0-9]{8,24}$/';",
        "const CHESS_LIBRARY_BATCH_PATTERN = '/^.*$/';",
    ],
    'M13 结果矛盾不拦' => [
        'if (chess_import_result_error($body[\'result\'] ?? null, $header) !== null) {',
        'if (false) {',
    ],
    'M14 等级分越界也收' => [
        'if (!is_int($value) || $value < 100 || $value > 3000) {',
        'if (!is_int($value)) {',
    ],
    'M15 我的分取了对手那一栏' => [
        '\'own\' => chess_import_elo($color === \'w\' ? $whiteElo : $blackElo),',
        '\'own\' => chess_import_elo($whiteElo),',
    ],
    'M16 对手分固定取黑方' => [
        '\'opponent\' => chess_import_elo($color === \'w\' ? $blackElo : $whiteElo),',
        '\'opponent\' => chess_import_elo($blackElo),',
    ],
    'M17 认不出我执哪边也硬分' => [
        'if ($color !== \'w\' && $color !== \'b\') {',
        'if (false) {',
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
        if ($line !== '' && !preg_match('/^(?:Warning|Deprecated|Notice|PHP|OK:)/', $line)) {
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

foreach ([$core, $test, $scratch . '/v1/chess_library_core.php', $scratch . '/v1/chess_engine.php'] as $path) {
    @unlink($path);
}
@rmdir($scratch . '/v1');
@rmdir($scratch . '/tools');
@rmdir($scratch);

if ($failures) {
    echo "\n反向验证不成立：" . implode('、', $failures) . "\n";
    exit(1);
}
echo "\n" . (count($mutations) - 1) . " 处变异全部变红，控制组全绿 —— 导入链上的规则确实逐条在被比对。\n";
exit(0);
