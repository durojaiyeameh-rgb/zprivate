<?php
declare(strict_types=1);
namespace Zg;

/** Emails that follow a member's first hours: scheduled at sign-up, sent by the 15-minute tick once the address is verified. */
final class Lifecycle
{
    public const STORY_DELAY_HOURS = 7;
    private const GIVE_UP_HOURS = 48; // an address still unverified two days after the send time is skipped, never mailed

    /** At registration: queue the welcome story and leave a short in-app note about the invite bonus. Never throws. */
    public static function onRegistered(string $userId): void
    {
        try {
            $db = Db::get(); $now = (int) (microtime(true) * 1000);
            try { $db->insert('scheduled_emails', ['id' => Db::uuid(), 'userId' => $userId, 'kind' => 'welcome_story', 'sendAt' => Db::now($now + self::STORY_DELAY_HOURS * 3_600_000), 'createdAt' => Db::now($now)]); }
            catch (\PDOException $e) { if (!$db->isDuplicate($e)) throw $e; }
            Notify::to($userId, 'referral', 'Invite a friend, earn ₦100', 'When someone you invite joins and follows a creator within 24 hours, we credit ₦100 to you. Your invite link is on the Community page.', '/feed');
        } catch (\Throwable $e) { error_log('lifecycle schedule skipped: ' . $e->getMessage()); }
    }

    /** @return array{sent:int,skipped:int} */
    public static function tick(): array
    {
        $out = ['sent' => 0, 'skipped' => 0];
        if (!Mailer::configured()) return $out;
        $db = Db::get(); $now = (int) (microtime(true) * 1000);
        foreach ($db->all("SELECT id, userId, sendAt FROM scheduled_emails WHERE sentAt IS NULL AND skippedReason IS NULL AND kind = 'welcome_story' AND sendAt <= ? ORDER BY sendAt LIMIT 50", [Db::now($now)]) as $s) {
            $u = $db->one('SELECT id, email, status, emailVerifiedAt, isSynthetic FROM users WHERE id = ?', [$s['userId']]);
            $skip = fn (string $why) => $db->exec('UPDATE scheduled_emails SET skippedReason = ? WHERE id = ?', [$why, $s['id']]) && ++$out['skipped'];
            if (!$u || in_array($u['status'], ['DELETED', 'SUSPENDED', 'DELETION_REQUESTED'], true)) { $skip('account'); continue; }
            if ((int) $u['isSynthetic'] === 1) { $skip('synthetic'); continue; }
            if ($u['emailVerifiedAt'] === null) { if ($now - Db::ts($s['sendAt']) > self::GIVE_UP_HOURS * 3_600_000) $skip('unverified'); continue; }
            if ((int) ($db->val('SELECT storyEmails FROM email_prefs WHERE userId = ?', [$u['id']]) ?? 1) === 0) { $skip('opted_out'); continue; }
            $name = (string) ($db->val('SELECT displayName FROM subscriber_profiles WHERE userId = ?', [$u['id']]) ?: 'there');
            if ($db->exec('UPDATE scheduled_emails SET sentAt = ? WHERE id = ? AND sentAt IS NULL', [Db::now(), $s['id']]) < 1) continue; // claimed first, so a slow send can never double up
            $code = Referrals::ensureCode((string) $u['id']);
            $web = rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/');
            Mailer::send((string) $u['email'], 'welcome-story', ['name' => $name, 'link' => "$web/register/?ref=$code", 'feed' => "$web/feed/", 'unsubscribe' => self::unsubscribeUrl((string) $u['id'])]);
            $out['sent']++;
        }
        return $out;
    }

    public static function unsubscribeUrl(string $userId): string
    {
        $mac = Crypto::hashToken('unsub:' . $userId);
        return rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/') . '/unsubscribe/?u=' . rawurlencode($userId) . '&t=' . rawurlencode($mac);
    }

    /** @return array<string,bool> */
    public static function unsubscribe(string $userId, string $token): array
    {
        if (!preg_match('/^[0-9a-f-]{36}$/', $userId) || !Crypto::safeEqual(Crypto::hashToken('unsub:' . $userId), $token)) throw new ApiError(400, 'INVALID_LINK', 'This link is not valid.');
        $db = Db::get();
        if ($db->one('SELECT userId FROM email_prefs WHERE userId = ?', [$userId])) $db->exec('UPDATE email_prefs SET storyEmails = 0, updatedAt = ? WHERE userId = ?', [Db::now(), $userId]);
        else $db->insert('email_prefs', ['userId' => $userId, 'storyEmails' => 0, 'updatedAt' => Db::now()]);
        return ['unsubscribed' => true];
    }
}
