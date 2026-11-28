<?php
declare(strict_types=1);
namespace Zg;

final class Users
{
    public static function addRole(string $userId, string $role): void
    {
        $db = Db::get();
        $u = $db->one('SELECT roles FROM users WHERE id = ?', [$userId]);
        $roles = (array) json_decode((string) ($u['roles'] ?? '[]'), true);
        if (!in_array($role, $roles, true)) { $roles[] = $role; $db->update('users', ['roles' => json_encode(array_values($roles)), 'updatedAt' => Db::now()], ['id' => $userId]); }
    }
    /** @return array<string,mixed> */
    public static function requireActive(string $userId): array
    {
        $u = Db::get()->one('SELECT * FROM users WHERE id = ?', [$userId]);
        if (!$u || $u['emailVerifiedAt'] === null || $u['status'] !== 'ACTIVE') throw new ApiError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email first.');
        return $u;
    }
    public static function consent(string $userId, string $kind, string $docVersion, ?string $contentId = null, ?string $ipHash = null): void
    {
        Db::get()->insert('consent_records', ['id' => Db::uuid(), 'subjectUserId' => $userId, 'kind' => $kind, 'documentVersion' => $docVersion, 'version' => 1, 'contentId' => $contentId, 'grantedAt' => Db::now(), 'ipHash' => $ipHash]);
    }
}
