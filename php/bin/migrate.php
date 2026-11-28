<?php
declare(strict_types=1);
/**
 * Run after every deploy (cPanel .cpanel.yml does this). Idempotent.
 *  1. Generates secrets.php once (session secret, encryption key, blind-index key) with mode 0600, outside the web root.
 *  2. Applies pending SQL migrations if config.php has database credentials.
 * Exits 0 (with a message) when config.php is missing so the first deploy never fails.
 */
require dirname(__DIR__) . '/bootstrap.php';

use Zg\{Config, Db, Migrator};

$dir = Config::dir();
if (!is_dir($dir)) @mkdir($dir, 0700, true);
// Never write logs into the git working tree (cPanel refuses to deploy when it has untracked files).
ini_set('error_log', $dir . '/migrate-error.log');
$secrets = "$dir/secrets.php";
if (!is_file($secrets)) {
    $b64 = fn (int $n) => base64_encode(random_bytes($n));
    $php = "<?php\n// Generated once by bin/migrate.php. NEVER commit or share. Losing DATA_ENCRYPTION_KEYS makes encrypted identity data unreadable.\nreturn " . var_export([
        'SESSION_SECRET' => bin2hex(random_bytes(32)),
        'BLIND_INDEX_KEY' => bin2hex(random_bytes(32)),
        'DATA_ENCRYPTION_KEYS' => '1:' . $b64(32),
    ], true) . ";\n";
    file_put_contents($secrets, $php);
    chmod($secrets, 0600);
    echo "Generated $secrets\n";
}
Config::set(new Config((function () use ($dir, $secrets) {
    $cfg = is_file("$dir/config.php") ? (array) require "$dir/config.php" : [];
    return array_merge($cfg, (array) require $secrets);
})()));
if (Config::get()->str('DB_DSN') === '') { echo "config.php has no DB_DSN yet; skipping migrations.\n"; exit(0); }
$applied = Migrator::run(dirname(__DIR__) . '/migrations');
echo $applied ? 'Applied: ' . implode(', ', $applied) . "\n" : "Schema up to date.\n";
$link = \Zg\Bootstrap::superAdmin($dir);
if ($link) echo "Owner setup link written to $link (read it in File Manager; valid 24 hours).\n";
$re = \Zg\Bootstrap::reissue($dir);
if ($re) echo "Fresh owner setup link written to $re (valid 24 hours).\n";
