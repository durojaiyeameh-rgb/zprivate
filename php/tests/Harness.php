<?php
declare(strict_types=1);

use Zg\{ApiError, Config, Db, Halt, Mailer, Migrator, Request, Response, App};

/** Test harness: in-memory SQLite + the real router; every test starts from a fresh, fully migrated database. */
final class T
{
    /** @var array<int,array{0:string,1:callable}> */
    public static array $tests = [];
    /** @var array<string,string> cookie jar */
    public static array $jar = [];
    public static string $csrf = '';

    public static function test(string $name, callable $fn): void { self::$tests[] = [$name, $fn]; }

    /** @param array<string,mixed> $cfg */
    public static function fresh(array $cfg = []): void
    {
        $pdo = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
        Db::set(new Db($pdo));
        Config::set(new Config(array_merge([
            'APP_ENV' => 'production', 'MAIL_MODE' => 'memory', 'MAIL_FROM' => 'noreply@test.local',
            'TERMS_VERSION' => 'terms-test-1', 'PRIVACY_VERSION' => 'privacy-test-1',
            'SESSION_SECRET' => str_repeat('s', 64), 'BLIND_INDEX_KEY' => str_repeat('b', 64),
            'DATA_ENCRYPTION_KEYS' => '1:' . base64_encode(str_repeat('k', 32)),
        ], $cfg)));
        Migrator::run(dirname(__DIR__) . '/migrations');
        Mailer::$outbox = [];
        self::$jar = []; self::$csrf = ''; Response::$cookiesSet = [];
        $_SERVER['REMOTE_ADDR'] = '203.0.113.' . random_int(1, 250);
    }

    /** @param array<string,mixed> $body @return array{0:int,1:array<string,mixed>} */
    public static function call(string $method, string $path, array $body = [], array $headers = [], bool $csrf = true): array
    {
        $h = $headers + ['content-type' => 'application/json'];
        if ($csrf && self::$csrf !== '' && $method !== 'GET') $h['x-csrf-token'] = self::$csrf;
        $query = [];
        if (str_contains($path, '?')) { [$path, $qs] = explode('?', $path, 2); parse_str($qs, $query); }
        $req = new Request($method, $path, $query, self::$jar, $h, $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1');
        $req->body = $body;
        Response::$cookiesSet = [];
        ob_start();
        Response::$status = 200;
        $status = 200;
        try {
            // Mirrors App::handle but with the body pre-set (php://input is empty in tests).
            $router = App::router();
            try { $router->dispatch($req); }
            catch (Halt) { /* output captured */ }
            catch (ApiError $e) { try { Response::error($e); } catch (Halt) {} }
            $status = Response::$status;
        } finally { $out = (string) ob_get_clean(); }
        foreach (Response::$cookiesSet as $k => $v) { if ($v === null) unset(self::$jar[$k]); else self::$jar[$k] = $v; }
        return [$status, (array) json_decode($out, true)];
    }

    /** Binary-body request (uploads). */
    public static function raw(string $method, string $path, string $body, string $contentType): array
    {
        $h = ['content-type' => $contentType] + (self::$csrf !== '' ? ['x-csrf-token' => self::$csrf] : []);
        $req = new Request($method, $path, [], self::$jar, $h, $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1');
        $req->raw = $body;
        return self::dispatch($req);
    }
    /** GET that returns the raw (non-JSON) body. */
    public static function rawGet(string $pathAndQuery): array
    {
        $query = [];
        [$path, $qs] = array_pad(explode('?', $pathAndQuery, 2), 2, '');
        parse_str($qs, $query);
        $req = new Request('GET', $path, $query, self::$jar, [], $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1');
        ob_start(); $status = 200;
        try { try { App::router()->dispatch($req); } catch (Halt) {} catch (ApiError $e) { try { Response::error($e); } catch (Halt) {} } $status = Response::$status; }
        finally { $out = (string) ob_get_clean(); }
        return [$status, $out];
    }
    /** @return array{0:int,1:array<string,mixed>} */
    private static function dispatch(Request $req): array
    {
        ob_start(); Response::$cookiesSet = []; Response::$status = 200;
        try { try { App::router()->dispatch($req); } catch (Halt) {} catch (ApiError $e) { try { Response::error($e); } catch (Halt) {} } $status = Response::$status; }
        finally { $out = (string) ob_get_clean(); }
        return [$status, (array) json_decode($out, true)];
    }

    public static function eq(mixed $a, mixed $b, string $msg = ''): void
    {
        if ($a !== $b) throw new RuntimeException(($msg ? "$msg: " : '') . 'expected ' . json_encode($b) . ', got ' . json_encode($a));
    }
    public static function ok(bool $c, string $msg = 'assertion failed'): void { if (!$c) throw new RuntimeException($msg); }
}
