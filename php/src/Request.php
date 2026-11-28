<?php
declare(strict_types=1);
namespace Zg;

final class Request
{
    private static ?Request $cur = null;
    public string $id;
    /** @var array<string,mixed> */
    public array $body = [];
    /** @var array<string,mixed> */
    public array $params = [];
    public ?Auth $auth = null;
    public string $raw = '';

    /** @param array<string,string> $query @param array<string,string> $cookies @param array<string,string> $headers */
    public function __construct(public string $method, public string $path, public array $query, public array $cookies, public array $headers, public string $ip)
    {
        $this->id = bin2hex(random_bytes(8));
        self::$cur = $this;
    }

    public static function current(): ?Request { return self::$cur; }

    public static function fromGlobals(): Request
    {
        $uri = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
        $pos = strpos($uri, '/api/v1');
        $path = $pos === false ? $uri : (substr($uri, $pos + 7) ?: '/');
        $headers = [];
        foreach ($_SERVER as $k => $v) if (str_starts_with($k, 'HTTP_')) $headers[strtolower(str_replace('_', '-', substr($k, 5)))] = (string) $v;
        if (isset($_SERVER['CONTENT_TYPE'])) $headers['content-type'] = (string) $_SERVER['CONTENT_TYPE'];
        $r = new Request(strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET'), '/' . trim($path, '/'), $_GET, $_COOKIE, $headers, (string) ($_SERVER['REMOTE_ADDR'] ?? ''));
        return $r;
    }

    public function header(string $n): ?string { return $this->headers[strtolower($n)] ?? null; }
    public function userAgent(): ?string { return $this->header('user-agent'); }
    public function ipHash(): ?string { return $this->ip !== '' ? Crypto::hashToken($this->ip) : null; }

    /** Reads a JSON body (objects only). Raw uploads are read by the media routes themselves. */
    public function readJson(int $max = 1_000_000): void
    {
        if (!in_array($this->method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) return;
        $ct = strtolower((string) $this->header('content-type'));
        if (!str_contains($ct, 'application/json')) return;
        $this->raw = (string) file_get_contents('php://input', false, null, 0, $max + 1);
        if (strlen($this->raw) > $max) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
        if (trim($this->raw) === '') return;
        $d = json_decode($this->raw, true);
        if (!is_array($d) || array_is_list($d) && $d !== []) throw new ApiError(400, 'INVALID_JSON', 'Request body must be a JSON object.');
        $this->body = $d;
    }

    /** Raw (binary) body for uploads; bounded. */
    public function readRaw(int $max): string
    {
        if ($this->raw !== '') return $this->raw;
        $this->raw = (string) file_get_contents('php://input', false, null, 0, $max + 1);
        if (strlen($this->raw) > $max) throw new ApiError(413, 'TOO_LARGE', 'The file is too large.');
        return $this->raw;
    }

    /** Typed body getters — validation is explicit per route; unknown keys are ignored (never mass-assigned). */
    public function str(string $k, int $min = 0, int $max = 1000, bool $required = true): ?string
    {
        $v = $this->body[$k] ?? null;
        if ($v === null || $v === '') {
            if ($required) throw new ApiError(400, 'VALIDATION_FAILED', "$k is required.", ['field' => $k]);
            return null;
        }
        if (!is_string($v)) throw new ApiError(400, 'VALIDATION_FAILED', "$k must be text.", ['field' => $k]);
        $len = mb_strlen($v);
        if ($len < $min || $len > $max) throw new ApiError(400, 'VALIDATION_FAILED', "$k must be between $min and $max characters.", ['field' => $k]);
        return $v;
    }

    public function bool(string $k, bool $required = true): ?bool
    {
        $v = $this->body[$k] ?? null;
        if ($v === null) { if ($required) throw new ApiError(400, 'VALIDATION_FAILED', "$k is required.", ['field' => $k]); return null; }
        if (!is_bool($v)) throw new ApiError(400, 'VALIDATION_FAILED', "$k must be true or false.", ['field' => $k]);
        return $v;
    }

    public function int(string $k, int $min, int $max, bool $required = true): ?int
    {
        $v = $this->body[$k] ?? null;
        if ($v === null) { if ($required) throw new ApiError(400, 'VALIDATION_FAILED', "$k is required.", ['field' => $k]); return null; }
        if (!is_int($v) && !(is_string($v) && preg_match('/^-?\d{1,15}$/', $v))) throw new ApiError(400, 'VALIDATION_FAILED', "$k must be a whole number.", ['field' => $k]);
        $n = (int) $v;
        if ($n < $min || $n > $max) throw new ApiError(400, 'VALIDATION_FAILED', "$k must be between $min and $max.", ['field' => $k]);
        return $n;
    }

    /** @param array<int,string> $allowed */
    public function enum(string $k, array $allowed, bool $required = true): ?string
    {
        $v = $this->body[$k] ?? null;
        if ($v === null) { if ($required) throw new ApiError(400, 'VALIDATION_FAILED', "$k is required.", ['field' => $k]); return null; }
        if (!is_string($v) || !in_array($v, $allowed, true)) throw new ApiError(400, 'VALIDATION_FAILED', "$k is not an accepted value.", ['field' => $k]);
        return $v;
    }

    public function email(string $k = 'email'): string
    {
        $v = $this->str($k, 3, 254);
        $n = Auth::normaliseEmail((string) $v);
        if (!filter_var($n, FILTER_VALIDATE_EMAIL) || !preg_match('/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/', $n)) throw new ApiError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
        return $n;
    }

    public function uuidFrom(string $k): string
    {
        $v = $this->body[$k] ?? '';
        if (!is_string($v) || !preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/', $v)) throw new ApiError(400, 'VALIDATION_FAILED', "$k must be a valid id.");
        return $v;
    }

    public function uuidParam(string $k): string
    {
        $v = $this->params[$k] ?? '';
        if (!preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/', $v)) throw new ApiError(404, 'NOT_FOUND', 'Not found.');
        return $v;
    }

    public function queryInt(string $k, int $default, int $min, int $max): int
    {
        $v = $this->query[$k] ?? null;
        return $v !== null && preg_match('/^\d{1,9}$/', (string) $v) ? max($min, min($max, (int) $v)) : $default;
    }
}
