<?php
declare(strict_types=1);
namespace Zg;

/** Role → permission matrix (ported 1:1 from the NestJS API). Always combined with resource-level checks. */
final class Permissions
{
    public const ALL = [
        'subscription:manage:own', 'purchase:create:own', 'content:consume:entitled', 'report:create', 'studio:create',
        'creator:apply', 'creator:profile:write:own', 'content:write:own', 'content:submit:own', 'tiers:write:own', 'programmes:write:own',
        'analytics:creator:read:own', 'earnings:read:own', 'payout:request:own',
        'studio:manage:own', 'studio:creator:invite', 'studio:act-for-creator',
        'users:read:limited', 'users:read:full', 'users:suspend', 'creators:applications:review', 'identity:read', 'identity:verification:review',
        'moderation:queue:read', 'moderation:decide', 'moderation:takedown', 'moderation:appeals:decide', 'messages:read:reported-only',
        'finance:ledger:read', 'finance:payments:read', 'finance:payment:confirm', 'finance:refund:approve', 'finance:payout:approve',
        'analytics:platform:read', 'audit:read', 'policy:write', 'staff:manage', 'qa:read', 'qa:manage', 'site:manage', 'feed:manage',
    ];
    private const CONSUMER = ['subscription:manage:own', 'purchase:create:own', 'content:consume:entitled', 'report:create', 'creator:apply', 'studio:create'];
    private const CREATOR = ['creator:apply', 'creator:profile:write:own', 'content:write:own', 'content:submit:own', 'tiers:write:own', 'programmes:write:own', 'analytics:creator:read:own', 'earnings:read:own', 'payout:request:own'];
    public const STAFF = ['MODERATOR', 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'SUPER_ADMIN'];
    public const STEP_UP = ['identity:read', 'finance:payment:confirm', 'finance:refund:approve', 'finance:payout:approve', 'policy:write', 'staff:manage', 'users:read:full', 'moderation:takedown', 'qa:manage', 'site:manage'];

    /** @return array<string,array<int,string>> */
    public static function matrix(): array
    {
        return [
            'SUBSCRIBER' => self::CONSUMER,
            'INDIVIDUAL_CREATOR' => [...self::CONSUMER, ...self::CREATOR],
            'STUDIO' => [...self::CONSUMER, 'studio:manage:own', 'studio:creator:invite', 'studio:act-for-creator', 'earnings:read:own'],
            'STUDIO_MANAGER' => [...self::CONSUMER, 'studio:act-for-creator'],
            'MODERATOR' => ['moderation:queue:read', 'moderation:decide', 'moderation:takedown', 'messages:read:reported-only', 'creators:applications:review', 'users:read:limited'],
            // Support can help users but can NEVER see legal identity records or private messages.
            'SUPPORT_ADMIN' => ['users:read:limited', 'users:suspend'],
            'FINANCE_ADMIN' => ['finance:ledger:read', 'finance:payments:read', 'finance:payment:confirm', 'finance:refund:approve', 'finance:payout:approve', 'analytics:platform:read', 'users:read:limited'],
            'SUPER_ADMIN' => self::ALL,
        ];
    }

    /** @param array<int,string> $roles */
    public static function can(array $roles, string $perm): bool
    {
        $m = self::matrix();
        foreach ($roles as $r) if (in_array($perm, $m[$r] ?? [], true)) return true;
        return false;
    }
    public static function requiresStepUp(string $perm): bool { return in_array($perm, self::STEP_UP, true); }
    /** @param array<int,string> $roles */
    public static function isStaff(array $roles): bool { return (bool) array_intersect($roles, self::STAFF); }

    public const STUDIO_GRANTABLE = ['profile:write', 'content:write', 'content:publish', 'programmes:write', 'tiers:write', 'members:read', 'analytics:read', 'earnings:read', 'payouts:request'];

    /**
     * A studio user may act for a creator only if their membership is live and in the same studio, the relationship is ACTIVE and
     * not revoked, the creator explicitly granted the capability, and (for managers) the manager holds it too.
     * @param array{userId:string,studioId:string,role:string,permissions:array<int,string>,revokedAt:?string} $member
     * @param array{studioId:string,status:string,grantedPermissions:array<int,string>,revokedAt:?string} $rel
     */
    public static function canStudioActForCreator(array $member, array $rel, string $grant): bool
    {
        if ($member['revokedAt'] !== null) return false;
        if ($member['studioId'] !== $rel['studioId']) return false;
        if ($rel['status'] !== 'ACTIVE' || $rel['revokedAt'] !== null) return false;
        if (!in_array($grant, $rel['grantedPermissions'], true)) return false;
        return $member['role'] === 'OWNER' || in_array($grant, $member['permissions'], true);
    }
}
