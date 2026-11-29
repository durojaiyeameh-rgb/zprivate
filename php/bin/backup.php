<?php
declare(strict_types=1);
/**
 * Daily database backup. Cron (cPanel → Cron Jobs), e.g. 02:15 daily:
 *   /opt/cpanel/ea-php82/root/usr/bin/php /home/zeitgei1/zprivate-app/bin/backup.php
 * Writes a gzip'd dump OUTSIDE the web root and keeps the newest 14. Copy them off the server too (a backup on the same host is not a full backup).
 */
require dirname(__DIR__) . '/bootstrap.php';

use Zg\Config;

$dir = Config::dir();
$secrets = "$dir/secrets.php";
if (!is_file("$dir/config.php") || !is_file($secrets)) { echo "Not configured yet.\n"; exit(0); }
Config::set(new Config(array_merge((array) require "$dir/config.php", (array) require $secrets)));
$c = Config::get();
if (!preg_match('/host=([^;]+)/', $c->str('DB_DSN'), $h) || !preg_match('/dbname=([^;]+)/', $c->str('DB_DSN'), $n)) { fwrite(STDERR, "DB_DSN not understood\n"); exit(1); }

$out = dirname($dir) . '/zprivate-backups';
if (!is_dir($out) && !mkdir($out, 0700, true)) { fwrite(STDERR, "cannot create backup dir\n"); exit(1); }
$file = $out . '/db-' . gmdate('Ymd-His') . '.sql.gz';
putenv('MYSQL_PWD=' . $c->str('DB_PASS'));
$cmd = 'mysqldump --single-transaction --no-tablespaces -h ' . escapeshellarg($h[1]) . ' -u ' . escapeshellarg($c->str('DB_USER')) . ' ' . escapeshellarg($n[1]) . ' | gzip > ' . escapeshellarg($file);
passthru($cmd, $rc);
if ($rc !== 0 || !is_file($file) || filesize($file) < 200) { @unlink($file); fwrite(STDERR, "backup failed\n"); exit(1); }
chmod($file, 0600);
$all = glob($out . '/db-*.sql.gz') ?: [];
sort($all);
foreach (array_slice($all, 0, max(0, count($all) - 14)) as $old) unlink($old);
echo date('c') . ' backup ok ' . basename($file) . ' ' . filesize($file) . " bytes\n";
