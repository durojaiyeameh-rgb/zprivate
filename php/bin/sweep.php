<?php
declare(strict_types=1);
/**
 * Hourly cron (cPanel → Cron Jobs):
 *   /opt/cpanel/ea-php82/root/usr/bin/php /home/zeitgei1/zprivate-app/bin/sweep.php
 * Closes lapsed memberships, expires stale upload sessions, and malware-scans pending uploads when MEDIA_SCANNER_BIN is set.
 * Without a scanner, uploads stay UPLOADED (not publishable) — fail closed.
 */
require dirname(__DIR__) . '/bootstrap.php';

use Zg\{Billing, Config, Media};

$dir = Config::dir();
ini_set('error_log', $dir . '/sweep-error.log');
$secrets = "$dir/secrets.php";
if (!is_file("$dir/config.php") || !is_file($secrets)) { echo "Not configured yet.\n"; exit(0); }
Config::set(new Config(array_merge((array) require "$dir/config.php", (array) require $secrets)));
if (Config::get()->str('DB_DSN') === '') { echo "No DB_DSN.\n"; exit(0); }

$expired = Billing::sweepExpired();
[$clean, $bad, $skipped] = Media::scanPending();
// Community feed + Circle automation piggybacks on this hourly run as well (bin/feed-tick.php is the more frequent entry point).
try { \Zg\Lifecycle::tick(); $feed = \Zg\Feed::tick(true); if (!\Zg\Feed::paused()) \Zg\Circle::sync('cron'); } catch (\Throwable $e) { error_log('feed tick failed: ' . $e->getMessage()); $feed = ['error' => true]; }
echo date('c') . " expired=$expired scan_clean=$clean scan_infected=$bad scan_skipped=$skipped\n";
