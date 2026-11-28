<?php
declare(strict_types=1);
namespace Zg;

/** Fixed-window per-IP throttle stored in the database (no Redis on shared hosting). */
final class RateLimit
{
    public static function hit(string $name, string $ip, int $limit, int $windowMinutes): void
    {
        if (!Config::get()->hasSecrets()) return; // unconfigured instance: nothing to protect yet, and no DB to count in
        $db = Db::get();
        $win = $windowMinutes * 60;
        $bucket = intdiv(time(), $win);
        $key = hash('sha256', $name . '|' . $ip . '|' . $bucket);
        $n = $db->exec('UPDATE rate_limits SET hits = hits + 1 WHERE k = ?', [$key]);
        if ($n === 0) {
            try { $db->insert('rate_limits', ['k' => $key, 'hits' => 1, 'expiresAt' => Db::now((($bucket + 1) * $win + 60) * 1000)]); }
            catch (\PDOException $e) { if (!$db->isDuplicate($e)) throw $e; $db->exec('UPDATE rate_limits SET hits = hits + 1 WHERE k = ?', [$key]); }
            if (random_int(1, 200) === 1) $db->exec('DELETE FROM rate_limits WHERE expiresAt < ?', [Db::now()]);
            return;
        }
        $hits = (int) $db->val('SELECT hits FROM rate_limits WHERE k = ?', [$key]);
        if ($hits > $limit) {
            if (!headers_sent()) header('Retry-After: ' . max(1, ($bucket + 1) * $win - time()));
            throw new ApiError(429, 'RATE_LIMITED', 'Too many requests. Try again shortly.');
        }
    }
}
