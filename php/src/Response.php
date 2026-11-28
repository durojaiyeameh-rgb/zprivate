<?php
declare(strict_types=1);
namespace Zg;

final class Response
{
    /** @var array<int,string> */
    /** @var array<string,string|null> cookies set during this request (also read by tests) */
    public static array $cookiesSet = [];
    /** Last status sent (headers may already be flushed under CLI tests). */
    public static int $status = 200;

    public static function json(mixed $data, int $status = 200): never
    {
        self::$status = $status;
        if (!headers_sent()) {
            http_response_code($status);
            header('Content-Type: application/json; charset=utf-8');
            header('Cache-Control: no-store');
            header('X-Content-Type-Options: nosniff');
            $rid = Request::current()?->id;
            if ($rid) header("X-Request-Id: $rid");
        }
        echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR);
        throw new Halt();
    }

    /** Private, never-cached binary delivery. */
    public static function binary(string $data, string $mime): never
    {
        self::$status = 200;
        if (!headers_sent()) {
            http_response_code(200);
            header('Content-Type: ' . $mime);
            header('Content-Length: ' . strlen($data));
            header('Cache-Control: private, no-store');
            header('X-Content-Type-Options: nosniff');
            header('Content-Disposition: inline');
            header('Cross-Origin-Resource-Policy: same-site');
        }
        echo $data;
        throw new Halt();
    }

    public static function error(ApiError $e): never
    {
        $env = ['error' => ['code' => $e->errCode, 'message' => $e->getMessage(), 'requestId' => Request::current()?->id]];
        if ($e->details !== null) $env['error']['details'] = $e->details;
        self::json($env, $e->status);
    }

    public static function setSessionCookie(string $name, string $value, int $expiresSec): void
    {
        self::$cookiesSet[$name] = $value;
        @setcookie($name, $value, ['expires' => $expiresSec, 'path' => '/', 'secure' => Config::get()->isProd(), 'httponly' => true, 'samesite' => 'Lax']);
    }
    public static function clearSessionCookie(string $name): void
    {
        self::$cookiesSet[$name] = null;
        @setcookie($name, '', ['expires' => 1, 'path' => '/', 'secure' => Config::get()->isProd(), 'httponly' => true, 'samesite' => 'Lax']);
    }
}

/** Thrown after output so the front controller unwinds without a second response (also lets tests capture output). */
final class Halt extends \Exception {}
