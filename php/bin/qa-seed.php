<?php
declare(strict_types=1);
/**
 * Synthetic QA accounts: inspect, seed (INSERT-only, idempotent), validate.   Run on the server (SSH or cPanel Terminal):
 *
 *   php bin/qa-seed.php                         dry run (default): inspects the database and lists what WOULD be created
 *   php bin/qa-seed.php --apply [--credentials=/path/qa-credentials.csv]
 *                                               creates the accounts. On APP_ENV=production it also needs
 *                                               --confirm-production --backup-confirmed (you have a fresh database backup)
 *   php bin/qa-seed.php --validate [--credentials=FILE]
 *   php bin/qa-seed.php --owner-number-for=you@example.com
 *                                               gives the real owner account the reserved unique number 1 (sets one NULL column, nothing else)
 *   add --json for machine-readable output
 *
 * It never updates or deletes an existing row and aborts before writing anything if any username, number or email collides with a real record.
 * The generated passwords go ONLY to the credentials file (mode 0600, outside the web root). They are never printed or logged.
 */
require dirname(__DIR__) . '/bootstrap.php';

use Zg\{Config, Db, Qa};

$o = getopt('', ['apply', 'confirm-production', 'backup-confirmed', 'credentials:', 'dataset:', 'json', 'validate', 'owner-number-for:', 'help']);
if (isset($o['help'])) { echo "See the header of this file.\n"; exit(0); }
$say = fn (string $s) => isset($o['json']) ? null : print($s . "\n");

$dir = Config::dir();
ini_set('error_log', $dir . '/qa-seed-error.log');
if (!is_file("$dir/config.php") || !is_file("$dir/secrets.php")) { fwrite(STDERR, "Not configured: $dir/config.php or secrets.php missing. Run bin/migrate.php first.\n"); exit(1); }
Config::set(new Config(array_merge((array) require "$dir/config.php", (array) require "$dir/secrets.php")));
$c = Config::get();
if ($c->str('DB_DSN') === '') { fwrite(STDERR, "No DB_DSN in config.php.\n"); exit(1); }

try {
    $db = Db::get();
    $say('ENVIRONMENT  APP_ENV=' . $c->str('APP_ENV') . '  site=' . $c->str('PUBLIC_WEB_URL') . '  driver=' . $db->driver);
    if ($db->driver === 'mysql') $say('DATABASE     ' . $db->val('SELECT DATABASE()'));
    $say('MIGRATIONS   ' . implode(', ', array_column($db->all('SELECT name FROM schema_migrations ORDER BY name'), 'name')));
    $hasQa = true; try { $db->val('SELECT COUNT(*) FROM qa_accounts'); } catch (\Throwable) { $hasQa = false; }
    if (!$hasQa) { fwrite(STDERR, "Migration 005 is not applied yet. Run: php bin/migrate.php\n"); exit(1); }
    $say('GENUINE USERS ' . Qa::genuineUserCount() . '   existing QA accounts ' . (int) $db->val('SELECT COUNT(*) FROM qa_accounts'));

    if (isset($o['owner-number-for'])) {
        $r = Qa::assignOwnerNumber((string) $o['owner-number-for']);
        echo isset($o['json']) ? json_encode($r) . "\n" : "Owner number: {$r['status']} ({$r['publicNumber']})\n";
        exit(0);
    }
    if (isset($o['validate'])) {
        $res = Qa::validate(['credentialsFile' => $o['credentials'] ?? null]);
        $fail = 0;
        foreach ($res as $r) { if (!$r['pass']) $fail++; if (!isset($o['json'])) printf("  %s  %s%s\n", $r['pass'] ? 'PASS' : 'FAIL', $r['name'], $r['detail'] !== '' ? "  [{$r['detail']}]" : ''); }
        if (isset($o['json'])) echo json_encode($res, JSON_PRETTY_PRINT) . "\n"; else $say($fail ? "\n$fail check(s) FAILED" : "\nAll " . count($res) . ' checks passed');
        exit($fail ? 1 : 0);
    }

    $apply = isset($o['apply']);
    if ($apply && $c->isProd() && (!isset($o['confirm-production']) || !isset($o['backup-confirmed']))) {
        fwrite(STDERR, "REFUSED: this is a PRODUCTION database. Take a fresh backup (cPanel > Backup or phpMyAdmin export), then re-run with --confirm-production --backup-confirmed.\n");
        exit(2);
    }
    $opts = ['apply' => $apply, 'path' => $o['dataset'] ?? null, 'credentialsPath' => $o['credentials'] ?? ($dir . '/qa-credentials-' . gmdate('Ymd-His') . '.csv')];
    $rep = Qa::seed($opts);
    if (isset($o['json'])) { echo json_encode($rep, JSON_PRETTY_PRINT) . "\n"; }
    else {
        foreach ($rep['datasetProblems'] as $p) $say("DATASET PROBLEM: $p");
        $say('ALREADY SEEDED ' . count($rep['alreadySeeded']) . '   TO CREATE ' . count($rep['toCreate']) . '   CONFLICTS ' . count($rep['conflicts']) . '   CREATED ' . count($rep['created']));
        foreach ($rep['conflicts'] as $x) $say("  CONFLICT {$x['qaId']}: " . implode(', ', $x['reasons']));
        if (!$apply) $say("\nDRY RUN: nothing was written. Re-run with --apply to create the accounts.");
        elseif ($rep['credentialsFile']) $say("\nCredentials (admin only, mode 0600): {$rep['credentialsFile']}\nMove it somewhere safe and delete it from the server when you no longer need it.");
    }
    exit($rep['ok'] ? 0 : 1);
} catch (\Throwable $e) {
    fwrite(STDERR, 'FAILED: ' . $e->getMessage() . "\n");
    exit(1);
}
