<?php
declare(strict_types=1);
namespace Zg;

/** Admin overview, user directory/suspension, and platform settings (gate pauses, read-only config summary, audit tail). */
final class AdminOps
{
    /** @return array<string,mixed> */
    public static function overview(Auth $a): array
    {
        $db = Db::get();
        $c = fn (string $sql, array $p = []) => (int) $db->val($sql, $p);
        $out = [
            'users' => ['total' => $c("SELECT COUNT(*) FROM users"), 'active' => $c("SELECT COUNT(*) FROM users WHERE status = 'ACTIVE'"), 'suspended' => $c("SELECT COUNT(*) FROM users WHERE status = 'SUSPENDED'")],
            'creators' => ['approved' => $c("SELECT COUNT(*) FROM creator_accounts WHERE status = 'APPROVED'"), 'awaitingReview' => $c("SELECT COUNT(*) FROM creator_accounts WHERE status IN ('SUBMITTED','UNDER_REVIEW')")],
            'queues' => ['content' => $c("SELECT COUNT(*) FROM content WHERE status = 'PENDING_MODERATION'"), 'reports' => $c("SELECT COUNT(*) FROM reports WHERE status = 'OPEN'"), 'urgentReports' => $c("SELECT COUNT(*) FROM reports WHERE status = 'OPEN' AND priority > 0"), 'appeals' => $c("SELECT COUNT(*) FROM appeals WHERE status = 'OPEN'"), 'newLeads' => $c("SELECT COUNT(*) FROM creator_leads WHERE status = 'NEW'")],
        ];
        $out['funnel'] = ['leads' => $c('SELECT COUNT(*) FROM creator_leads'), 'applied' => $c("SELECT COUNT(*) FROM creator_accounts WHERE status <> 'DRAFT'"), 'approved' => $out['creators']['approved'],
            'published' => $c("SELECT COUNT(DISTINCT creatorAccountId) FROM content WHERE status = 'PUBLISHED'"), 'earning' => $c("SELECT COUNT(DISTINCT creatorAccountId) FROM payments WHERE status = 'SUCCEEDED'")];
        if (Permissions::can($a->roles, 'finance:payments:read')) {
            $out['finance'] = ['paymentsAwaitingConfirmation' => $c("SELECT COUNT(*) FROM payments WHERE status IN ('INITIATED','PENDING')"), 'paymentsOverdue' => $c("SELECT COUNT(*) FROM payments WHERE status IN ('INITIATED','PENDING') AND createdAt < ?", [Db::now((int) (microtime(true) * 1000) - 2 * 3600_000)]), 'payoutsAwaitingApproval' => $c("SELECT COUNT(*) FROM payouts WHERE status = 'REQUESTED'"),
                'receivedKobo' => $c("SELECT COALESCE(SUM(amountKobo),0) FROM payments WHERE status = 'SUCCEEDED'")];
        }
        return $out;
    }

    /** @return array<int,array<string,mixed>> */
    public static function users(Request $q): array
    {
        $term = trim((string) ($q->query['q'] ?? ''));
        if (mb_strlen($term) > 100) throw new ApiError(400, 'VALIDATION_FAILED', 'Search is too long.');
        $like = '%' . str_replace(['|', '%', '_'], ['||', '|%', '|_'], mb_strtolower($term)) . '%';
        $rows = Db::get()->all("SELECT u.id, u.email, u.roles, u.status, u.mfaEnabled, u.createdAt, u.lastLoginAt, s.displayName, ca.status AS creatorStatus
            FROM users u LEFT JOIN subscriber_profiles s ON s.userId = u.id LEFT JOIN creator_accounts ca ON ca.userId = u.id
            WHERE (? = '' OR LOWER(u.email) LIKE ? ESCAPE '|' OR LOWER(COALESCE(s.displayName,'')) LIKE ? ESCAPE '|') ORDER BY u.createdAt DESC LIMIT 50", [$term, $like, $like]);
        return array_map(fn ($r) => ['id' => $r['id'], 'email' => $r['email'], 'displayName' => $r['displayName'], 'roles' => json_decode((string) $r['roles'], true), 'status' => $r['status'], 'mfaEnabled' => (bool) $r['mfaEnabled'], 'creatorStatus' => $r['creatorStatus'], 'createdAt' => $r['createdAt'], 'lastLoginAt' => $r['lastLoginAt']], $rows);
    }

    /** @return array<string,string> */
    public static function setSuspended(Auth $a, string $id, Request $q, bool $suspend): array
    {
        $reason = trim((string) $q->str('reason', 5, 300));
        $db = Db::get();
        $u = $db->one('SELECT id, status, roles FROM users WHERE id = ?', [$id]) ?? throw new ApiError(404, 'NOT_FOUND', 'User not found.');
        if ($u['id'] === $a->userId) throw new ApiError(403, 'SELF_ACTION', 'You cannot change your own account status.');
        $roles = (array) json_decode((string) $u['roles'], true);
        if (in_array('SUPER_ADMIN', $roles, true)) throw new ApiError(403, 'PROTECTED', 'Owner accounts cannot be suspended here.');
        if (array_intersect($roles, Permissions::STAFF) && !Permissions::can($a->roles, 'staff:manage')) throw new ApiError(403, 'PROTECTED', 'Only a super admin can suspend staff.');
        if ($suspend) {
            if ($u['status'] !== 'ACTIVE') throw new ApiError(409, 'INVALID_STATE', 'Only active accounts can be suspended.');
            $db->tx(function () use ($db, $id): void {
                $db->update('users', ['status' => 'SUSPENDED', 'updatedAt' => Db::now()], ['id' => $id]);
                $db->exec('UPDATE sessions SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL', [Db::now(), $id]);
            });
        } else {
            if ($u['status'] !== 'SUSPENDED') throw new ApiError(409, 'INVALID_STATE', 'This account is not suspended.');
            $db->update('users', ['status' => 'ACTIVE', 'updatedAt' => Db::now()], ['id' => $id]);
        }
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => $suspend ? 'user.suspended' : 'user.reinstated', 'resourceType' => 'user', 'resourceId' => $id, 'metadata' => ['reason' => $reason]]);
        return ['status' => $suspend ? 'SUSPENDED' : 'ACTIVE'];
    }

    /** @return array<string,mixed> */
    public static function settings(): array
    {
        $c = Config::get(); $g = Gates::state(); $db = Db::get();
        $min = $db->one('SELECT `value` FROM policy_settings WHERE `key` = ?', ['payout.minimum_kobo']);
        return [
            'gates' => ['liveTransactions' => $g['liveTransactions'], 'restrictedContent' => $g['restrictedContent'], 'explicitContent' => $g['explicitContent'], 'reasons' => $g['reasons']],
            'config' => ['paymentProvider' => $c->str('PAYMENT_PROVIDER'), 'bank' => $c->str('BANK_TRANSFER_BANK_NAME'), 'accountName' => $c->str('BANK_TRANSFER_ACCOUNT_NAME'), 'commissionPercent' => $c->int('PLATFORM_COMMISSION_BPS') / 100,
                'payoutMinimumKobo' => $min ? (int) json_decode((string) $min['value'], true) : 10_000_000, 'legalVersion' => $c->str('TERMS_VERSION'), 'legalApproval' => $c->str('LEGAL_APPROVAL_REF') !== '' ? 'recorded' : 'missing', 'mailMode' => $c->str('MAIL_MODE')],
            'recentActivity' => array_map(fn ($r) => ['action' => $r['action'], 'resourceType' => $r['resourceType'], 'outcome' => $r['outcome'], 'at' => $r['occurredAt']],
                $db->all('SELECT action, resourceType, outcome, occurredAt FROM audit_logs ORDER BY seq DESC LIMIT 25')),
        ];
    }

    /** Pause (false) or restore (true) a runtime gate. Can only narrow what deployment config already allows. @return array<string,mixed> */
    public static function setGate(Auth $a, Request $q): array
    {
        $map = ['liveTransactions' => 'gates.live_transactions', 'restrictedContent' => 'gates.restricted_content', 'explicitContent' => 'gates.explicit_content'];
        $gate = (string) $q->enum('gate', array_keys($map));
        $on = (bool) $q->bool('enabled');
        $db = Db::get(); $now = Db::now();
        $n = $db->update('policy_settings', ['value' => json_encode($on), 'updatedById' => $a->userId, 'updatedAt' => $now], ['key' => $map[$gate]]);
        if ($n === 0) $db->insert('policy_settings', ['key' => $map[$gate], 'value' => json_encode($on), 'description' => 'Runtime pause for ' . $gate, 'updatedById' => $a->userId, 'updatedAt' => $now]);
        Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'policy.gate_changed', 'resourceType' => 'policy', 'resourceId' => $map[$gate], 'metadata' => ['gate' => $gate, 'enabled' => $on]]);
        return self::settings()['gates'];
    }
}
