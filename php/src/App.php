<?php
declare(strict_types=1);
namespace Zg;

final class App
{
    public static function router(): Router
    {
        $r = new Router();
        Routes\Platform::register($r);
        Routes\AuthRoutes::register($r);
        Routes\PeopleRoutes::register($r);
        Routes\CommerceRoutes::register($r);
        Routes\SafetyRoutes::register($r);
        Routes\QaRoutes::register($r);
        Routes\SiteRoutes::register($r);
        Routes\FeedRoutes::register($r);
        return $r;
    }

    /** Front controller: never leaks internals; unexpected errors become a generic 500 with a request id. */
    public static function handle(): void
    {
        $req = Request::fromGlobals();
        try {
            header_remove('X-Powered-By');
            self::router()->dispatch($req);
        } catch (Halt) {
            return;
        } catch (ApiError $e) {
            try { Response::error($e); } catch (Halt) { return; }
        } catch (\Throwable $e) {
            error_log("[{$req->id}] " . get_class($e) . ': ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
            try { Response::error(new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.')); } catch (Halt) { return; }
        }
    }
}
