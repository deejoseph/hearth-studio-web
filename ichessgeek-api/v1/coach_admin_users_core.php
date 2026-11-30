<?php

const COACH_ADMIN_USER_ROLES = ['all', 'coach', 'student', 'pref', 'pending'];

function coach_admin_user_role($value) {
    $role = strtolower(trim((string) $value));
    if ($role === '') return 'all';
    if (!in_array($role, COACH_ADMIN_USER_ROLES, true)) {
        throw new InvalidArgumentException('角色只能是 all / coach / student / pref / pending');
    }
    return $role;
}

function coach_admin_user_query($value) {
    $query = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', trim((string) $value));
    if (!is_string($query) || preg_match('/^\s*$/u', $query)) return '';
    $query = preg_replace('/\s+/u', ' ', $query);
    $chars = preg_split('//u', $query, -1, PREG_SPLIT_NO_EMPTY);
    return implode('', array_slice($chars ?: [], 0, 80));
}

function coach_admin_user_paging($page, $perPage) {
    $page = max(1, min(100000, (int) $page));
    $perPage = max(1, min(50, (int) $perPage));
    return [$page, $perPage];
}

function coach_admin_user_like($query) {
    $escaped = str_replace(['=', '%', '_'], ['==', '=%', '=_'], $query);
    return '%' . $escaped . '%';
}

function coach_admin_user_int($value) {
    return $value === null || $value === '' ? null : (int) $value;
}

function coach_admin_user_preference(array $row) {
    if (empty($row['pref_player_id'])) return null;
    $list = static function ($value) {
        $value = trim((string) ($value ?? ''));
        return $value === '' ? [] : explode(',', $value);
    };
    return [
        'level' => (string) ($row['pref_level'] ?? ''),
        'goals' => $list($row['pref_goals'] ?? ''),
        'formats' => $list($row['pref_formats'] ?? ''),
        'slots' => $list($row['pref_slots'] ?? ''),
        'timezone' => (string) ($row['pref_timezone'] ?? ''),
        'language' => (string) ($row['pref_language'] ?? ''),
        'note' => (string) ($row['pref_note'] ?? ''),
        'contact_ok' => (bool) ($row['pref_contact_ok'] ?? false),
        'budget_min_cny' => isset($row['pref_budget_min_cny']) && $row['pref_budget_min_cny'] !== ''
            ? (int) $row['pref_budget_min_cny'] : null,
        'budget_max_cny' => isset($row['pref_budget_max_cny']) && $row['pref_budget_max_cny'] !== ''
            ? (int) $row['pref_budget_max_cny'] : null,
        'schedule_note' => (string) ($row['pref_schedule_note'] ?? ''),
        'updated_at' => $row['pref_updated_at'] ?? null,
    ];
}

function coach_admin_user_public(array $row) {
    $coachStatus = in_array($row['coach_status'] ?? '', ['active', 'revoked'], true)
        ? $row['coach_status'] : 'none';
    return [
        'id' => (int) $row['id'],
        'nickname' => (string) ($row['nickname'] ?? ''),
        'email' => (string) ($row['email'] ?? ''),
        'rating' => coach_admin_user_int($row['rating'] ?? null),
        'joined_at' => $row['created_at'] ?? null,
        'last_seen_at' => $row['last_seen_at'] ?? null,
        'verified' => isset($row['verified_at']) && $row['verified_at'] !== null,
        'verify_expires' => $row['verify_expires'] ?? null,
        'is_admin' => (bool) ($row['is_admin'] ?? false),
        'coach_status' => $coachStatus,
        'application_status' => $row['application_status'] ?? null,
        'profile' => [
            'title' => (string) ($row['title'] ?? ''),
            'elo' => coach_admin_user_int($row['elo'] ?? null),
            'years' => coach_admin_user_int($row['years'] ?? null),
            'tagline' => (string) ($row['tagline'] ?? ''),
            'teaching_focus' => (string) ($row['teaching_focus'] ?? ''),
            'hourly_rate_cny' => coach_admin_user_int($row['hourly_rate_cny'] ?? null),
            'language' => (string) ($row['language'] ?? ''),
            'slots' => (string) ($row['slots'] ?? ''),
        ],
        'learning' => [
            'level' => (string) ($row['pref_level'] ?? ''),
            'goals' => (string) ($row['pref_goals'] ?? ''),
            'language' => (string) ($row['pref_language'] ?? ''),
        ],
        'coach_preference' => coach_admin_user_preference($row),
        'activity' => [
            'classes_taught' => (int) ($row['classes_taught'] ?? 0),
            'students_taught' => (int) ($row['students_taught'] ?? 0),
            'classes_attended' => (int) ($row['classes_attended'] ?? 0),
            'last_class_at' => $row['last_class_at'] ?? null,
        ],
    ];
}

function coach_admin_user_counts(array $row) {
    $keys = ['registered', 'verified', 'pending_verification', 'active_30d', 'joined_30d', 'joined_all_30d', 'coaches', 'revoked_coaches', 'students', 'with_preferences'];
    $counts = [];
    foreach ($keys as $key) $counts[$key] = (int) ($row[$key] ?? 0);
    return $counts;
}

function coach_admin_user_stats($conn) {
    $sql = "SELECT
        (SELECT COUNT(*) FROM chess_players) AS registered,
        (SELECT COUNT(*) FROM chess_players WHERE verified_at IS NOT NULL) AS verified,
        (SELECT COUNT(*) FROM chess_players WHERE verified_at IS NULL) AS pending_verification,
        (SELECT COUNT(*) FROM chess_players WHERE verified_at IS NOT NULL
            AND last_seen_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)) AS active_30d,
        (SELECT COUNT(*) FROM chess_players WHERE verified_at IS NOT NULL
            AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)) AS joined_30d,
        (SELECT COUNT(*) FROM chess_players
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)) AS joined_all_30d,
        (SELECT COUNT(*) FROM chess_players p
            LEFT JOIN chess_coach_apps a ON a.player_id = p.id
            LEFT JOIN chess_coach_standing s ON s.player_id = p.id
            LEFT JOIN admin_users ad ON ad.email = p.email
            WHERE p.verified_at IS NOT NULL
              AND (a.status = 'approved' OR ad.id IS NOT NULL)
              AND (s.status IS NULL OR s.status <> 'revoked'
                OR s.restored_at IS NOT NULL)) AS coaches,
        (SELECT COUNT(*) FROM chess_players p
            LEFT JOIN chess_coach_apps a ON a.player_id = p.id
            LEFT JOIN chess_coach_standing s ON s.player_id = p.id
            LEFT JOIN admin_users ad ON ad.email = p.email
            WHERE p.verified_at IS NOT NULL AND s.status = 'revoked'
              AND s.restored_at IS NULL
              AND (a.status = 'approved' OR ad.id IS NOT NULL OR s.was_coach = 1)) AS revoked_coaches,
        (SELECT COUNT(DISTINCT cm.player_id) FROM chess_class_members cm
            JOIN chess_players p ON p.id = cm.player_id
            WHERE cm.role = 'student' AND p.verified_at IS NOT NULL) AS students,
        (SELECT COUNT(*) FROM chess_coach_prefs pref
            JOIN chess_players p ON p.id = pref.player_id
            WHERE p.verified_at IS NOT NULL) AS with_preferences";
    $result = $conn->query($sql);
    if (!$result) throw new RuntimeException('admin user stats query failed: ' . $conn->error);
    $row = $result->fetch_assoc();
    $result->free();
    return coach_admin_user_counts($row ?: []);
}

function coach_admin_user_filters($role, $query) {
    $where = [$role === 'pending' ? 'p.verified_at IS NULL' : 'p.verified_at IS NOT NULL'];
    $types = '';
    $params = [];
    if ($role === 'coach') {
        $where[] = "(a.status = 'approved' OR ad.id IS NOT NULL OR s.was_coach = 1)";
    } elseif ($role === 'student') {
        $where[] = "EXISTS (SELECT 1 FROM chess_class_members cm
            WHERE cm.player_id = p.id AND cm.role = 'student')";
    } elseif ($role === 'pref') {
        $where[] = 'pref.player_id IS NOT NULL';
    }
    if ($query !== '') {
        $where[] = "(p.nickname LIKE ? ESCAPE '=' OR p.email LIKE ? ESCAPE '=' OR CAST(p.id AS CHAR) = ?)";
        $types = 'sss';
        $params = [coach_admin_user_like($query), coach_admin_user_like($query), $query];
    }
    return [implode(' AND ', $where), $types, $params];
}

function coach_admin_user_total($conn, $role, $query) {
    [$where, $types, $params] = coach_admin_user_filters($role, $query);
    $stmt = $conn->prepare("SELECT COUNT(*) AS total FROM chess_players p
        LEFT JOIN chess_coach_apps a ON a.player_id = p.id
        LEFT JOIN chess_coach_standing s ON s.player_id = p.id
        LEFT JOIN admin_users ad ON ad.email = p.email
        LEFT JOIN chess_coach_prefs pref ON pref.player_id = p.id
        WHERE {$where}");
    if (!$stmt) throw new RuntimeException('admin user count prepare failed: ' . $conn->error);
    if ($types !== '') $stmt->bind_param($types, ...$params);
    if (!$stmt->execute()) throw new RuntimeException('admin user count query failed: ' . $stmt->error);
    $row = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    return (int) ($row['total'] ?? 0);
}

function coach_admin_user_rows($conn, $role, $query, $page, $perPage) {
    [$where, $types, $params] = coach_admin_user_filters($role, $query);
    $params[] = $perPage;
    $params[] = ($page - 1) * $perPage;
    $types .= 'ii';
    $stmt = $conn->prepare("SELECT p.id, p.nickname, p.email, p.rating, p.created_at, p.last_seen_at,
            p.verified_at, p.verify_expires,
            a.status AS application_status,
            ad.id IS NOT NULL AS is_admin,
            CASE
                WHEN s.status = 'revoked' AND s.restored_at IS NULL
                    AND (a.status = 'approved' OR ad.id IS NOT NULL OR s.was_coach = 1) THEN 'revoked'
                WHEN (a.status = 'approved' OR ad.id IS NOT NULL)
                    AND (s.status IS NULL OR s.status <> 'revoked'
                        OR s.restored_at IS NOT NULL) THEN 'active'
                ELSE 'none'
            END AS coach_status,
            f.title, f.elo, f.years, f.tagline, f.teaching_focus, f.hourly_rate_cny, f.language, f.slots,
            pref.player_id AS pref_player_id, pref.level AS pref_level, pref.goals AS pref_goals,
            pref.formats AS pref_formats, pref.slots AS pref_slots, pref.timezone AS pref_timezone,
            pref.language AS pref_language, pref.note AS pref_note, pref.contact_ok AS pref_contact_ok,
            pref.budget_min_cny AS pref_budget_min_cny, pref.budget_max_cny AS pref_budget_max_cny,
            pref.schedule_note AS pref_schedule_note, pref.updated_at AS pref_updated_at,
            (SELECT COUNT(*) FROM chess_classes taught WHERE taught.teacher_id = p.id) AS classes_taught,
            (SELECT COUNT(DISTINCT taught_students.player_id) FROM chess_class_members taught_students
                JOIN chess_classes taught ON taught.id = taught_students.class_id
                WHERE taught.teacher_id = p.id AND taught_students.role = 'student') AS students_taught,
            (SELECT COUNT(*) FROM chess_class_members attended
                WHERE attended.player_id = p.id AND attended.role = 'student') AS classes_attended,
            (SELECT MAX(attended.joined_at) FROM chess_class_members attended
                WHERE attended.player_id = p.id AND attended.role = 'student') AS last_class_at
        FROM chess_players p
        LEFT JOIN chess_coach_apps a ON a.player_id = p.id
        LEFT JOIN chess_coach_standing s ON s.player_id = p.id
        LEFT JOIN admin_users ad ON ad.email = p.email
        LEFT JOIN chess_coach_profiles f ON f.player_id = p.id
        LEFT JOIN chess_coach_prefs pref ON pref.player_id = p.id
        WHERE {$where}
        ORDER BY p.created_at DESC, p.id DESC
        LIMIT ? OFFSET ?");
    if (!$stmt) throw new RuntimeException('admin users prepare failed: ' . $conn->error);
    $stmt->bind_param($types, ...$params);
    if (!$stmt->execute()) throw new RuntimeException('admin users query failed: ' . $stmt->error);
    $result = $stmt->get_result();
    $rows = [];
    while ($row = $result->fetch_assoc()) $rows[] = coach_admin_user_public($row);
    $result->free();
    $stmt->close();
    return $rows;
}
