<?php
declare(strict_types=1);
namespace Zg;

/** Site-wide disclaimers, editable in one place by staff with site:manage. Defaults are in code, so the site reads correctly before anything is saved. */
final class SiteTexts
{
    /** key => [label, default, minLength]. minLength > 0 means the notice cannot be blanked (it labels fictional profiles as samples). */
    public const DEFS = [
        'sampleStrip' => ['Sample profiles strip (homepage)', 'Illustrations only. These are not real people or accounts. Real creators appear here once they join and choose to be featured.', 30],
        'samplePage' => ['Banner on every sample profile page', 'Sample profile. Illustration only: this is not a real person or account.', 20],
        'featuredNote' => ['Note under featured creators', 'Everything on Private is for adults aged 18 and over. Creators are identity-verified before they can publish.', 0],
        'footerNote' => ['Footer notice', 'For adults aged 18 and over.', 0],
        'earningsNote' => ['Earnings calculator disclaimer', 'An illustration of the arithmetic only, not a forecast or a promise of earnings. Results depend entirely on your audience and what you publish. Payouts start at ₦100,000.', 0],
    ];

    /** @return array<string,string> */
    public static function all(): array
    {
        $out = array_map(fn (array $d) => $d[1], self::DEFS);
        try { foreach (Db::get()->all('SELECT textKey, textValue FROM site_texts') as $r) if (isset($out[$r['textKey']])) $out[$r['textKey']] = $r['textValue']; }
        catch (\Throwable) { /* table not migrated yet: defaults */ }
        return $out;
    }

    /** @return array<string,mixed> */
    public static function adminView(): array
    {
        $cur = self::all();
        $items = [];
        foreach (self::DEFS as $k => [$label, $def, $min]) $items[] = ['key' => $k, 'label' => $label, 'value' => $cur[$k], 'default' => $def, 'required' => $min > 0];
        return ['items' => $items];
    }

    /** Saves every submitted notice at once (one button). `reset: true` restores the defaults. @return array<string,mixed> */
    public static function save(Auth $a, Request $req): array
    {
        $db = Db::get();
        if (($req->body['reset'] ?? false) === true) {
            $db->exec('DELETE FROM site_texts');
            Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'site.texts_reset', 'resourceType' => 'site_texts']);
            return self::adminView();
        }
        $in = $req->body['texts'] ?? null;
        if (!is_array($in) || !$in) throw new ApiError(400, 'VALIDATION_FAILED', 'texts is required.');
        $clean = [];
        foreach ($in as $k => $v) {
            if (!isset(self::DEFS[$k])) throw new ApiError(400, 'VALIDATION_FAILED', "Unknown notice: $k.");
            if (!is_string($v)) throw new ApiError(400, 'VALIDATION_FAILED', "$k must be text.");
            $v = trim($v); $min = self::DEFS[$k][2];
            if (mb_strlen($v) > 1000) throw new ApiError(400, 'VALIDATION_FAILED', "$k is too long (1000 characters).");
            if ($min > 0 && mb_strlen($v) < $min) throw new ApiError(400, 'NOTICE_REQUIRED', self::DEFS[$k][0] . ' must stay in place (at least ' . $min . ' characters). It tells visitors the sample profiles are fictional.');
            $clean[$k] = $v;
        }
        $changed = [];
        foreach ($clean as $k => $v) {
            $cur = self::all()[$k];
            if ($v === $cur) continue;
            $changed[] = $k;
            if ($v === '' || $v === self::DEFS[$k][1]) { $db->exec('DELETE FROM site_texts WHERE textKey = ?', [$k]); continue; }
            if ($db->val('SELECT COUNT(*) FROM site_texts WHERE textKey = ?', [$k])) $db->exec('UPDATE site_texts SET textValue = ?, updatedAt = ?, updatedBy = ? WHERE textKey = ?', [$v, Db::now(), $a->userId, $k]);
            else $db->exec('INSERT INTO site_texts (textKey, textValue, updatedAt, updatedBy) VALUES (?,?,?,?)', [$k, $v, Db::now(), $a->userId]);
        }
        if ($changed) Audit::record(['actorUserId' => $a->userId, 'actorRoles' => $a->roles, 'action' => 'site.texts_save', 'resourceType' => 'site_texts', 'metadata' => ['keys' => $changed]]);
        return self::adminView();
    }
}
