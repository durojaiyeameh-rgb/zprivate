<?php
declare(strict_types=1);

namespace Zg;

/** Public creator-interest form. Stores the minimum needed to follow up; one row per email; identical response whether or not it already existed. */
final class Leads
{
    private const AUDIENCE = ['UNDER_1K', '1K_10K', '10K_100K', 'OVER_100K'];

    /** @return array{status:string} */
    public static function submit(Request $q): array
    {
        if ($q->str('website', 0, 200, false) !== null) return ['status' => 'ok']; // honeypot: bots fill hidden fields
        $email = $q->email();
        $name = trim((string) $q->str('name', 1, 80));
        if ($name === '') throw new ApiError(400, 'VALIDATION_FAILED', 'Tell us your name.');
        if ($q->bool('consent', false) !== true) throw new ApiError(400, 'CONSENT_REQUIRED', 'Please agree to be contacted about creating on ZEITGEIST PRIVATE.');
        $aud = $q->str('audienceSize', 0, 20, false);
        if ($aud !== null && $aud !== '' && !in_array($aud, self::AUDIENCE, true)) throw new ApiError(400, 'VALIDATION_FAILED', 'Choose one of the audience sizes listed.');
        $db = Db::get();
        $new = false;
        if (!$db->one('SELECT id FROM creator_leads WHERE email = ?', [$email])) {
            $db->insert('creator_leads', [
                'id' => Db::uuid(), 'email' => $email, 'name' => $name, 'handle' => self::clean($q->str('handle', 0, 80, false)), 'audienceSize' => $aud ?: null,
                'note' => self::clean($q->str('note', 0, 500, false)), 'source' => self::clean($q->str('source', 0, 40, false)),
                'consentVersion' => Config::get()->str('PRIVACY_VERSION'), 'ipHash' => $q->ipHash(), 'createdAt' => Db::now(),
            ]);
            $new = true;
        }
        if ($new) {
            Audit::safe(['action' => 'lead.creator_interest', 'resourceType' => 'creator_lead', 'outcome' => 'SUCCESS', 'requestId' => $q->id, 'ipHash' => $q->ipHash()]);
            Mailer::send($email, 'lead-thanks', ['name' => $name, 'url' => rtrim(Config::get()->str('PUBLIC_WEB_URL'), '/') . '/register/']);
            $inbox = Config::get()->str('MAIL_FROM');
            if ($inbox !== '') Mailer::send($inbox, 'lead-alert', ['name' => $name, 'email' => $email]);
        }
        return ['status' => 'ok'];
    }

    /** @return array<int,array<string,mixed>> */
    public static function queue(): array
    {
        return array_map(fn ($r) => ['id' => $r['id'], 'name' => $r['name'], 'email' => $r['email'], 'handle' => $r['handle'], 'audienceSize' => $r['audienceSize'], 'note' => $r['note'], 'source' => $r['source'], 'status' => $r['status'], 'createdAt' => $r['createdAt']],
            Db::get()->all("SELECT * FROM creator_leads ORDER BY (status = 'NEW') DESC, createdAt DESC LIMIT 500"));
    }

    /** @return array{status:string} */
    public static function setStatus(Auth $a, string $id, Request $q): array
    {
        $s = (string) $q->str('status', 1, 12);
        if (!in_array($s, ['NEW', 'CONTACTED', 'JOINED', 'NOT_A_FIT'], true)) throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown status.');
        $n = Db::get()->update('creator_leads', ['status' => $s], ['id' => $id]);
        if (!$n) throw new ApiError(404, 'NOT_FOUND', 'Lead not found.');
        Audit::safe(['actorUserId' => $a->userId, 'action' => 'lead.status', 'resourceType' => 'creator_lead', 'resourceId' => $id, 'outcome' => 'SUCCESS', 'metadata' => ['status' => $s]]);
        return ['status' => $s];
    }

    private static function clean(?string $v): ?string
    {
        $v = trim((string) $v);
        return $v === '' ? null : $v;
    }
}
