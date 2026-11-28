<?php
declare(strict_types=1);
/** Tiny dependency-free test runner: php tests/run.php [filter] */
require dirname(__DIR__) . '/bootstrap.php';
require __DIR__ . '/Harness.php';

$filter = $argv[1] ?? '';
$pass = 0; $fail = 0;
foreach (glob(__DIR__ . '/*Test.php') ?: [] as $f) {
    if ($filter !== '' && !str_contains($f, $filter)) continue;
    require $f;
}
foreach (T::$tests as [$name, $fn]) {
    try { T::fresh(); $fn(); $pass++; echo "  ok   $name\n"; }
    catch (\Throwable $e) { $fail++; echo "  FAIL $name\n       " . get_class($e) . ': ' . $e->getMessage() . "\n       at " . basename($e->getFile()) . ':' . $e->getLine() . "\n"; }
}
echo "\n$pass passed, $fail failed\n";
exit($fail ? 1 : 0);
