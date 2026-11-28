<?php
declare(strict_types=1);
namespace Zg\Routes;

use Zg\{ApiError, Audit, Qa, Request, Response, Router};

/** Admin console API for the synthetic QA accounts. qa:read = look; qa:manage = change (step-up MFA required). Default-deny like every other route. */
final class QaRoutes
{
    public static function register(Router $r): void
    {
        $r->get('/admin/qa/summary', fn () => Qa::stats(), ['perm' => 'qa:read']);
        $r->get('/admin/qa/accounts', fn (Request $q) => Qa::listAccounts(array_map(fn ($v) => is_string($v) ? $v : '', $q->query), $q->queryInt('page', 1, 1, 100000), $q->queryInt('pageSize', 25, 1, 100)), ['perm' => 'qa:read']);
        $r->get('/admin/qa/export.csv', function (Request $q) {
            Audit::record(['actorUserId' => $q->auth->userId, 'actorRoles' => $q->auth->roles, 'action' => 'qa.export_csv', 'resourceType' => 'qa_accounts']);
            Response::binary(Qa::exportCsv(), 'text/csv; charset=utf-8');
        }, ['perm' => 'qa:read', 'throttle' => [10, 1]]);
        $r->get('/admin/qa/accounts/:id/image/:kind', function (Request $q) {
            $kind = $q->params['kind'] ?? '';
            if (!in_array($kind, ['avatar', 'banner'], true)) throw new ApiError(404, 'NOT_FOUND', 'Not found.');
            [$bytes, $mime] = Qa::image($q->uuidParam('id'), $kind);
            Response::binary($bytes, $mime);
        }, ['perm' => 'qa:read']);
        $r->get('/admin/qa/accounts/:key', fn (Request $q) => Qa::find($q->params['key']), ['perm' => 'qa:read']);
        $r->patch('/admin/qa/accounts/:id', fn (Request $q) => Qa::edit($q->auth, $q->uuidParam('id'), $q), ['perm' => 'qa:manage']);
        $r->post('/admin/qa/accounts/:id/deactivate', fn (Request $q) => Qa::setActive($q->auth, $q->uuidParam('id'), false), ['perm' => 'qa:manage']);
        $r->post('/admin/qa/accounts/:id/reactivate', fn (Request $q) => Qa::setActive($q->auth, $q->uuidParam('id'), true), ['perm' => 'qa:manage']);
        $r->delete('/admin/qa/accounts/:id', fn (Request $q) => Qa::delete($q->auth, $q->uuidParam('id'), (string) $q->str('confirm', 4, 20)), ['perm' => 'qa:manage']);
        $r->post('/admin/qa/seed', fn (Request $q) => Qa::seedFromAdmin($q->auth, $q), ['perm' => 'qa:manage', 'throttle' => [8, 10]]);
        $r->post('/admin/qa/bulk', function (Request $q) {
            $ids = array_values(array_filter((array) ($q->body['ids'] ?? []), 'is_string'));
            return ['results' => Qa::bulk($q->auth, (string) $q->enum('action', ['deactivate', 'reactivate', 'delete']), $ids, $q->str('confirm', 0, 40, false))];
        }, ['perm' => 'qa:manage']);
    }
}
