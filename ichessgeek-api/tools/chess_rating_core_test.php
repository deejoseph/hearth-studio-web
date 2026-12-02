<?php

require_once __DIR__ . '/../v1/chess_rating_core.php';

$checks = 0;
$failures = [];
$assert = static function ($condition, $label) use (&$checks, &$failures) {
    $checks++;
    if (!$condition) {
        $failures[] = $label;
    }
};

final class FakeResult {
    private $row;
    public function __construct($row) { $this->row = $row; }
    public function fetch_assoc() { return $this->row; }
}

final class FakeStatement {
    public $bound = null;
    public $executed = false;
    public $refused = false;
    private $row;
    public function __construct($row, $refused = false) { $this->row = $row; $this->refused = $refused; }
    public function bind_param($types, &...$vars) { $this->bound = $vars; return true; }
    public function execute() { $this->executed = !$this->refused; return $this->executed; }
    public function get_result() { return new FakeResult($this->row); }
    public function close() {}
}

class FakeConnection {
    public $statements = [];
    public $error = '';
    public $errno = 0;
    private $last;
    private $broken;
    public function __construct($last, $broken = false) { $this->last = $last; $this->broken = $broken; }
    public function prepare($sql) {
        if ($this->broken) {
            return false;
        }
        // 第一条 SELECT 读最后一个点，第二条 INSERT 写新点
        $stmt = new FakeStatement(str_starts_with($sql, 'SELECT') ? $this->last : null, str_starts_with($sql, 'INSERT') && $this->last === 'dup');
        $this->statements[] = [$sql, $stmt];
        return $stmt;
    }
}

$NOW = 1764720000000;

$assert(chess_rating_point($NOW, 1200, 'puzzle') === ['at' => $NOW, 'rating' => 1200, 'source' => 'puzzle', 'note' => null], 'a plain puzzle point is accepted');
$assert(chess_rating_point($NOW, 1500, 'self', 'Chess.com 快棋') === ['at' => $NOW, 'rating' => 1500, 'source' => 'self', 'note' => 'Chess.com 快棋'], 'a self reported point keeps its note');
foreach ([
    [$NOW, 1200, 'anonymous', 'unknown source'],
    [$NOW, 99, 'puzzle', 'rating below the floor'],
    [$NOW, 3001, 'puzzle', 'rating above the ceiling'],
    [(int) ($NOW / 1000), 1200, 'puzzle', 'timestamp in seconds'],
    [$NOW, '1200', 'puzzle', 'non-integer rating'],
    ['now', 1200, 'puzzle', 'non-integer timestamp'],
    [0, 1200, 'puzzle', 'epoch zero'],
] as [$at, $rating, $source, $label]) {
    $assert(chess_rating_point($at, $rating, $source) === null, $label . ' is rejected');
}
$assert(chess_rating_point($NOW, 1200, 'puzzle', str_repeat('x', 61)) === null, 'an overlong note is rejected');
$assert(chess_rating_point($NOW, 1200, 'puzzle', 'ok') !== null, 'a short note is kept');

// 追加：同分不写、旧时刻不写、变了才写
$point = chess_rating_point($NOW, 1250, 'puzzle');
$fresh = new FakeConnection(null);
$assert(chess_rating_record($fresh, 7, $point) === true, 'the first point of a source is written');
$insert = $fresh->statements[1][1];
$assert($insert->bound === [7, $NOW, 1250, 'puzzle', null], 'the insert carries player, time, rating, source and note');

$same = new FakeConnection(['rating' => '1250', 'recorded_at' => (string) ($NOW - 60000)]);
$assert(chess_rating_record($same, 7, $point) === false, 'a sync that repeats the last rating adds no point');
$assert(count($same->statements) === 1, 'the duplicate is refused before any insert is prepared');

$stale = new FakeConnection(['rating' => '1240', 'recorded_at' => (string) ($NOW + 1)]);
$assert(chess_rating_record($stale, 7, $point) === false, 'an out-of-order point older than the newest one is dropped');

$moved = new FakeConnection(['rating' => '1240', 'recorded_at' => (string) ($NOW - 60000)]);
$assert(chess_rating_record($moved, 7, $point) === true, 'a changed rating appends a new point');

$nullPoint = new FakeConnection(null);
$assert(chess_rating_record($nullPoint, 7, null) === false, 'an invalid point never reaches the database');
$assert($nullPoint->statements === [], 'no statement is prepared for an invalid point');

$selfSame = new FakeConnection(['rating' => '1250', 'recorded_at' => (string) ($NOW - 60000)]);
$assert(chess_rating_record($selfSame, 7, chess_rating_point($NOW, 1250, 'self')) === false, 'a repeated self point is refused too');
$assert(chess_rating_record(new FakeConnection(null), 7, chess_rating_point($NOW, 1250, 'coach')) === true, 'a source with no history yet gets its first point');

$broken = new FakeConnection(null, true);
$assert(chess_rating_record($broken, 7, $point) === false, 'a failed prepare is reported as not written');

// 唯一键撞车（两台设备同一毫秒送来同一个点）算没写，但不能抛
class CollidingConnection extends FakeConnection {
    public function prepare($sql) {
        $stmt = parent::prepare($sql);
        if ($stmt !== false && str_starts_with($sql, 'INSERT')) {
            $stmt->refused = true;
        }
        return $stmt;
    }
}
$assert(chess_rating_record(new CollidingConnection(null), 7, $point) === false, 'a unique key clash returns false instead of throwing');

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo "OK: {$checks} rating checks\n";
