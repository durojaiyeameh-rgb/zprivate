<?php
declare(strict_types=1);
namespace Zg\Routes;

use Zg\{Request, Router, SiteTexts};

/** Public read of the site notices; one staff endpoint saves all of them. */
final class SiteRoutes
{
    public static function register(Router $r): void
    {
        $r->get('/site/texts', fn () => SiteTexts::all(), ['public' => true, 'throttle' => [120, 1]]);
        $r->get('/admin/site/texts', fn () => SiteTexts::adminView(), ['perm' => 'site:manage']);
        $r->put('/admin/site/texts', fn (Request $q) => SiteTexts::save($q->auth, $q), ['perm' => 'site:manage']);
    }
}
