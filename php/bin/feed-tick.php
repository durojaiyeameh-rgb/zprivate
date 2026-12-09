<?php
/**
 * Community feed + Zeitgeist Circle automation. Run every 15 minutes (cPanel → Cron Jobs):
 *   /opt/cpanel/ea-php82/root/usr/bin/php /home/zeitgei1/zprivate-app/bin/feed-tick.php
 * Publishes scheduled posts that are due, discovers newly published Circle issues and announces them. Also run hourly from sweep.php,
 * and publishing is additionally nudged (rate-limited) whenever a member opens the feed, so a missed cron never leaves a post unpublished.
 */
require dirname(__DIR__) . '/bootstrap.php';

use Zg\{Circle, Config, Feed};

$dir = Config::dir();
ini_set('error_log', $dir . '/feed-error.log');
$secrets = "$dir/secrets.php";
if (!is_file("$dir/config.php") || !is_file($secrets)) { echo "Not configured yet.\n"; exit(0); }
Config::set(new Config(array_merge((array) require "$dir/config.php", (array) require $secrets)));
if (Config::get()->str('DB_DSN') === '') { echo "No DB_DSN.\n"; exit(0); }

$t = Feed::tick(true);
$c = Feed::paused() ? ['status' => 'PAUSED'] : Circle::sync('cron');
$l = \Zg\Lifecycle::tick();
echo date('c') . ' mail=' . json_encode($l) . ' tick=' . json_encode($t) . ' circle=' . json_encode($c) . "\n";
