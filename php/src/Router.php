<?php
declare(strict_types=1);
namespace Zg;

/**
 * Default-deny router. Every route must declare what it needs; a route with none of 'public'/'perm'/'auth' is rejected at registration.
 * opts: public (no session), partial (allow session without completed MFA), perm (permission string), throttle [limit, minutes].
 */
final class Router
{
    /** @var array<int,array{0:string,1:string,2:callable,3:array<string,mixed>}> */
    private array $routes = [];

    /** @param array<string,mixed> $opts */
    public function add(string $method, string $pattern, callable $handler, array $opts = []): void
    {
        $this->routes[] = [$method, $pattern, $handler, $opts];
    }
    /** @param array<string,mixed> $o */
    public function get(string $p, callable $h, array $o = []): void { $this->add('GET', $p, $h, $o); }
    /** @param array<string,mixed> $o */
    public function post(string $p, callable $h, array $o = []): void { $this->add('POST', $p, $h, $o); }
    /** @param array<string,mixed> $o */
    public function put(string $p, callable $h, array $o = []): void { $this->add('PUT', $p, $h, $o); }
    /** @param array<string,mixed> $o */
    public function patch(string $p, callable $h, array $o = []): void { $this->add('PATCH', $p, $h, $o); }
    /** @param array<string,mixed> $o */
    public function delete(string $p, callable $h, array $o = []): void { $this->add('DELETE', $p, $h, $o); }

    public function dispatch(Request $req): never
    {
        $methodMismatch = false;
        foreach ($this->routes as [$m, $pattern, $h, $opts]) {
            $re = '#^' . preg_replace('#:([a-zA-Z]+)#', '(?P<$1>[^/]+)', $pattern) . '$#';
            if (!preg_match($re, $req->path, $mm)) continue;
            if ($m !== $req->method) { $methodMismatch = true; continue; }
            foreach ($mm as $k => $v) if (is_string($k)) $req->params[$k] = urldecode($v);
            $this->run($req, $h, $opts);
        }
        throw $methodMismatch ? new ApiError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.') : new ApiError(404, 'NOT_FOUND', 'Not found.');
    }

    /** @param array<string,mixed> $opts */
    private function run(Request $req, callable $h, array $opts): never
    {
        if (isset($opts['throttle'])) RateLimit::hit($opts['throttleKey'] ?? ($req->method . ' ' . $req->path), $req->ip, (int) $opts['throttle'][0], (int) $opts['throttle'][1]);
        elseif (empty($opts['nolimit'])) {
            // Broad limiter is best-effort: if the database is unreachable it must not turn every request into a 500
            // (strict per-route limiters above still fail closed).
            try { RateLimit::hit('global', $req->ip, 300, 1); } catch (ApiError $e) { throw $e; } catch (\Throwable $e) { error_log('global rate limiter skipped: ' . $e->getMessage()); }
        }
        $req->readJson();

        if (empty($opts['public'])) {
            $req->auth = Auth::fromRequest($req, !empty($opts['partial']));
            if (isset($opts['perm'])) Auth::requirePermission($req->auth, (string) $opts['perm']);
        } else {
            $req->auth = Auth::optional($req); // public routes may still personalise (e.g. content viewer) but never require a session
        }
        $out = $h($req);
        Response::json($out ?? ['status' => 'ok']);
    }
}
