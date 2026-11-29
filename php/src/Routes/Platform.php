<?php
declare(strict_types=1);
namespace Zg\Routes;

use Zg\{Config, Db, Gates, Router};

final class Platform
{
    public static function register(Router $r): void
    {
        $r->get('/health/live', fn () => ['status' => 'ok'], ['public' => true, 'nolimit' => true]);

        $r->get('/health/ready', function () {
            $c = Config::get();
            $checks = ['config' => $c->hasSecrets() ? 'up' : 'down', 'database' => 'down', 'schema' => 'down'];
            try {
                Db::get()->val('SELECT 1');
                $checks['database'] = 'up';
                $checks['schema'] = Db::get()->val('SELECT COUNT(*) FROM schema_migrations') > 0 ? 'up' : 'down';
            } catch (\Throwable $e) { /* reported below */ }
            if (in_array('down', $checks, true)) throw new \Zg\ApiError(503, 'NOT_READY', 'Dependencies unavailable', ['checks' => $checks]);
            return ['status' => 'ready', 'checks' => $checks];
        }, ['public' => true]);

        // Public capability flags so clients render safe disabled states.
        // Real community numbers for the public site. The page decides when a number is big enough to show.
        $r->get('/platform/revenue-rule', fn () => \Zg\Revenue::describe(), ['public' => true, 'throttle' => [60, 1]]);
        $r->get('/platform/stats', fn () => \Zg\PublicStats::get(), ['public' => true, 'throttle' => [60, 1]]);

        $r->get('/platform/status', function () {
            $g = Gates::state();
            return ['transactionsEnabled' => $g['liveTransactions'], 'restrictedContentEnabled' => $g['restrictedContent'], 'explicitContentEnabled' => $g['explicitContent'], 'currency' => 'NGN'];
        }, ['public' => true]);
    }
}
