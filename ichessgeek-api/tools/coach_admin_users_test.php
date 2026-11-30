<?php
/**
 * 后台用户概览的离线契约测试，不连数据库、不发 HTTP。
 *
 *   D:/tmp/php81/php.exe tools/coach_admin_users_test.php
 */
require_once __DIR__ . '/../v1/coach_admin_users_core.php';

$checks = 0;
$failures = [];
$assert = static function ($condition, $label) use (&$checks, &$failures) {
    $checks++;
    if (!$condition) $failures[] = $label;
};

$assert(coach_admin_user_role('') === 'all', '空角色默认查全部真实用户');
$assert(coach_admin_user_role(' COACH ') === 'coach', '角色去除首尾空白并忽略大小写');
foreach (['all', 'coach', 'student', 'pref', 'pending'] as $role) {
    $assert(coach_admin_user_role($role) === $role, "接受角色 {$role}");
}
try {
    coach_admin_user_role('admin');
    $assert(false, '未知角色必须拒绝');
} catch (InvalidArgumentException $e) {
    $assert(true, '未知角色必须拒绝');
}

$assert(coach_admin_user_query("  青瓷\n 之家  ") === '青瓷 之家', '搜索词清理换行并合并空白');
$assert(coach_admin_user_query(str_repeat('棋', 100)) === str_repeat('棋', 80), '搜索词按字符截到 80 字');
$assert(coach_admin_user_query(" \t\n") === '', '纯空白搜索词视为不筛选');
$assert(coach_admin_user_like('a=%_b') === '%a===%=_b%', 'LIKE 通配符与转义符按字面搜索');
$assert(coach_admin_user_paging(0, 0) === [1, 1], '分页下限为 1');
$assert(coach_admin_user_paging(999999, 999) === [100000, 50], '分页上限固定');

[$where, $types, $params] = coach_admin_user_filters('all', '青瓷');
$assert(strpos($where, 'p.verified_at IS NOT NULL') !== false, '全部列表只含已确认邮箱账号');
$assert($types === 'sss' && count($params) === 3, '搜索三个值全部参数绑定');
$assert(strpos($where, 'CAST(p.id AS CHAR) = ?') !== false, '用户编号只做精确匹配');
[$coachWhere] = coach_admin_user_filters('coach', '');
$assert(strpos($coachWhere, "a.status = 'approved'") !== false
    && strpos($coachWhere, 'ad.id IS NOT NULL') !== false
    && strpos($coachWhere, 's.was_coach = 1') !== false, '教练列表含批准、管理员和历史教练');
[$studentWhere] = coach_admin_user_filters('student', '');
$assert(strpos($studentWhere, "cm.role = 'student'") !== false
    && strpos($studentWhere, 'EXISTS') !== false, '学员按课堂成员去重，不按成员记录计数');
[$prefWhere] = coach_admin_user_filters('pref', '');
$assert(strpos($prefWhere, 'pref.player_id IS NOT NULL') !== false,
    '偏好名单只含确实填写过找教练偏好的真实用户');
[$pendingWhere] = coach_admin_user_filters('pending', '');
$assert($pendingWhere === 'p.verified_at IS NULL', '待验证名单只含未确认邮箱账号');
[$pendingSearchWhere, $pendingTypes, $pendingParams] = coach_admin_user_filters('pending', '7');
$assert(strpos($pendingSearchWhere, 'p.verified_at IS NULL') !== false
    && $pendingTypes === 'sss' && $pendingParams === ['%7%', '%7%', '7'], '待验证搜索同样参数绑定');

$raw = [
    'id' => '7', 'nickname' => '青瓷', 'email' => 'q@example.com', 'rating' => '0',
    'created_at' => '2026-11-01 10:00:00', 'last_seen_at' => null,
    'verified_at' => null, 'verify_expires' => '2026-12-02 10:00:00',
    'is_admin' => '1', 'coach_status' => 'revoked', 'application_status' => 'approved',
    'title' => '教练', 'elo' => null, 'years' => '3', 'tagline' => '耐心讲解',
    'teaching_focus' => '开局', 'hourly_rate_cny' => '0', 'language' => 'zh', 'slots' => 'weekend',
    'pref_level' => 'zero', 'pref_goals' => 'basics,tactics', 'pref_language' => 'zh',
    'classes_taught' => '2', 'students_taught' => '4', 'classes_attended' => '3',
    'last_class_at' => '2026-11-20 10:00:00',
    'password_hash' => 'must-not-leak', 'verify_token_hash' => 'must-not-leak',
];
$public = coach_admin_user_public($raw);
$assert($public['rating'] === 0 && $public['profile']['hourly_rate_cny'] === 0, '零等级分与零费率保留为零');
$assert($public['profile']['elo'] === null, '未填教练 Elo 保持 null');
$assert($public['is_admin'] === true && $public['coach_status'] === 'revoked', '管理员与撤销状态正确输出');
$assert($public['activity']['students_taught'] === 4, '课堂统计转换为整数');
$encoded = json_encode($public);
$assert(strpos($encoded, 'must-not-leak') === false && strpos($encoded, 'password_hash') === false
    && strpos($encoded, 'verify_token_hash') === false, '输出白名单不泄露凭据');
$assert(coach_admin_user_public(['id' => 1, 'coach_status' => 'unexpected'])['coach_status'] === 'none',
    '未知教练状态降为 none');
$assert($public['coach_preference'] === null, '没有偏好记录时返回 null');
$assert($public['verified'] === false && $public['verify_expires'] === '2026-12-02 10:00:00',
    '待验证状态与到期时间供后台展示和代发使用');
$assert(coach_admin_user_public(['id' => 1, 'verified_at' => '2026-11-30 09:00:00'])['verified'] === true,
    '已确认邮箱输出 verified=true');

$preferenceRow = array_merge($raw, [
    'pref_player_id' => '7', 'pref_level' => 'zero', 'pref_goals' => 'basics,tactics',
    'pref_formats' => 'one,review', 'pref_slots' => 'wk_ev,wkend_am', 'pref_timezone' => 'Asia/Shanghai',
    'pref_language' => 'zh_en', 'pref_note' => '想学开局和战术', 'pref_contact_ok' => '1',
    'pref_budget_min_cny' => '0', 'pref_budget_max_cny' => '', 'pref_schedule_note' => '工作日晚上',
    'pref_updated_at' => '2026-11-30 09:00:00', 'pref_password_hash' => 'must-not-leak',
]);
$preference = coach_admin_user_public($preferenceRow)['coach_preference'];
$assert($preference['goals'] === ['basics', 'tactics']
    && $preference['formats'] === ['one', 'review']
    && $preference['slots'] === ['wk_ev', 'wkend_am'], '偏好多选字段转为数组');
$assert($preference['budget_min_cny'] === 0 && $preference['budget_max_cny'] === null,
    '零预算保留为零，空预算保持 null');
$assert($preference['contact_ok'] === true && $preference['language'] === 'zh_en'
    && $preference['note'] === '想学开局和战术' && $preference['schedule_note'] === '工作日晚上',
    '联系许可、语言与文字说明完整输出');
$assert(!array_key_exists('pref_password_hash', $preference)
    && strpos(json_encode($preference), 'must-not-leak') === false, '偏好输出不泄露额外凭据字段');
$assert(coach_admin_user_preference(['pref_player_id' => 7, 'pref_goals' => ''])['goals'] === [],
    '空多选字段返回空数组');

$counts = coach_admin_user_counts([
    'registered' => '10', 'verified' => '8', 'pending_verification' => '2',
    'active_30d' => '3', 'joined_30d' => '2', 'joined_all_30d' => '4',
    'coaches' => '1', 'revoked_coaches' => '1', 'students' => '4', 'with_preferences' => '5',
]);
$assert($counts === ['registered' => 10, 'verified' => 8, 'pending_verification' => 2,
    'active_30d' => 3, 'joined_30d' => 2, 'joined_all_30d' => 4,
    'coaches' => 1, 'revoked_coaches' => 1, 'students' => 4, 'with_preferences' => 5], '统计字段完整且转为整数');

$endpoint = (string) file_get_contents(__DIR__ . '/../v1/coach_admin_users.php');
$methodAt = strpos($endpoint, "REQUEST_METHOD");
$dbAt = strpos($endpoint, 'chess_db()');
$authAt = strpos($endpoint, 'gb_start_admin_session($conn)');
$assert($methodAt !== false && $authAt !== false && $dbAt !== false
    && $methodAt < $dbAt && $dbAt < $authAt, '先判 GET，再连接数据库回查管理员会话');
$assert(strpos($endpoint, 'gb_require_admin()') === false, '用户邮箱名录不接受接口密钥通道');
$assert(strpos($endpoint, "'success' => true") !== false && strpos($endpoint, "'pagination'") !== false,
    '端点返回成功标志与分页信息');

$resendEndpoint = (string) file_get_contents(__DIR__ . '/../v1/coach_admin_resend_verify.php');
$resendMethodAt = strpos($resendEndpoint, 'gb_require_post()');
$resendDbAt = strpos($resendEndpoint, 'chess_db()');
$resendAuthAt = strpos($resendEndpoint, 'gb_start_admin_session($conn)');
$assert($resendMethodAt !== false && $resendDbAt !== false && $resendAuthAt !== false
    && $resendMethodAt < $resendDbAt && $resendDbAt < $resendAuthAt, '代发先判 POST，再连接数据库回查管理员会话');
$assert(strpos($resendEndpoint, 'gb_require_admin()') === false, '代发不接受接口密钥通道');
$assert(strpos($resendEndpoint, "stripos(\$type, 'application/json')") !== false,
    '代发只收 JSON，挡住跨站表单触发');
$assert(strpos($resendEndpoint, "SELECT id, email, nickname, verified_at FROM chess_players WHERE id = ?") !== false
    && strpos($resendEndpoint, "\$stmt->bind_param('i', \$playerId)") !== false,
    '代发只按用户编号读取必要字段，不接受邮箱或密码');
$assert(strpos($resendEndpoint, "if (\$player['verified_at'] !== null)") !== false
    && strpos($resendEndpoint, "'admin_verify'") !== false
    && strpos($resendEndpoint, "'verify_one:' . \$playerId") !== false, '代发拒绝已验证账号并限流');
$assert(strpos($resendEndpoint, 'chess_new_token()') !== false
    && strpos($resendEndpoint, 'chess_send_verification(') !== false, '代发复用令牌轮换与统一发信');
$assert(strpos($resendEndpoint, 'verified_at = NOW()') === false
    && strpos($resendEndpoint, 'UPDATE verified_at') === false
    && strpos($resendEndpoint, "'token' =>") === false, '代发不跳过邮箱验证，也不返回令牌');

$core = (string) file_get_contents(__DIR__ . '/../v1/coach_admin_users_core.php');
$assert(strpos($core, 'SELECT p.*') === false && strpos($core, 'password_hash') === false
    && strpos($core, 'verify_token_hash') === false, '查询不读取密码或验证令牌');
$countQuery = substr($core, strpos($core, 'function coach_admin_user_total'),
    strpos($core, 'function coach_admin_user_rows') - strpos($core, 'function coach_admin_user_total'));
$assert(substr_count($countQuery, 'LEFT JOIN chess_coach_prefs pref ON pref.player_id = p.id') === 1,
    '偏好名单的总数查询也连接偏好表');
$assert(strpos($core, 'COUNT(DISTINCT cm.player_id)') !== false, '学员总数按 player_id 去重');
$assert(strpos($core, 's.restored_at IS NOT NULL') !== false,
    '恢复时间非空的撤销记录不再算有效撤销');
$assert(substr_count($core, 's.restored_at IS NULL') >= 2,
    '统计与名单都只把未恢复的撤销记录算作撤销');
$assert(strpos($core, "s.restored_at <> ''") === false
    && strpos($core, "s.restored_at = ''") === false,
    'DATETIME 列不与空字符串比较，避免 MySQL 严格模式整页 500');
$assert(strpos($core, 'LIMIT ? OFFSET ?') !== false && strpos($core, '$stmt->bind_param($types, ...$params)') !== false,
    '搜索与分页值均参数绑定');
$htaccess = (string) file_get_contents(__DIR__ . '/../v1/.htaccess');
$assert(strpos($htaccess, 'coach_admin_users_core') !== false, '内部核心文件禁止直接 URL 访问');

if ($failures) {
    fwrite(STDERR, "FAIL ({$checks} checks):\n - " . implode("\n - ", $failures) . "\n");
    exit(1);
}
echo "PASS: {$checks} checks\n";
