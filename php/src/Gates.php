<?php
declare(strict_types=1);
namespace Zg;

/** Fail-closed activation gates: effective state = deployment approval AND runtime policy toggle. Overrides can only tighten. */
final class Gates
{
    /** @return array{liveTransactions:bool,restrictedContent:bool,explicitContent:bool,paymentProvider:string,reasons:array<int,string>} */
    public static function evaluate(Config $c, array $overrides = []): array
    {
        $reasons = [];
        $legal = trim($c->str('LEGAL_APPROVAL_REF')) !== '';
        $providerApproved = trim($c->str('PAYMENT_PROVIDER_APPROVAL_REF')) !== '' && $c->str('PAYMENT_PROVIDER') !== 'disabled';

        $live = $c->bool('LIVE_TRANSACTIONS_ENABLED') && $legal && $providerApproved;
        if (!$c->bool('LIVE_TRANSACTIONS_ENABLED')) $reasons[] = 'live transactions are disabled at deployment level';
        elseif (!$providerApproved) $reasons[] = 'no payment provider approval reference';
        elseif (!$legal) $reasons[] = 'no legal approval reference';
        if (($overrides['liveTransactions'] ?? null) === false && $live) { $live = false; $reasons[] = 'live transactions paused by policy setting'; }

        $restricted = $c->bool('RESTRICTED_CONTENT_ENABLED') && $legal;
        if (!$restricted) $reasons[] = 'restricted content is disabled (no legal approval or deployment toggle off)';
        if (($overrides['restrictedContent'] ?? null) === false && $restricted) { $restricted = false; $reasons[] = 'restricted content paused by policy setting'; }

        $explicit = $c->bool('EXPLICIT_CONTENT_ENABLED') && $restricted;
        if (!$explicit) $reasons[] = 'explicit content is disabled';
        if (($overrides['explicitContent'] ?? null) === false && $explicit) { $explicit = false; $reasons[] = 'explicit content paused by policy setting'; }

        return ['liveTransactions' => $live, 'restrictedContent' => $restricted, 'explicitContent' => $explicit, 'paymentProvider' => $c->str('PAYMENT_PROVIDER'), 'reasons' => $reasons];
    }

    private const KEYS = ['liveTransactions' => 'gates.live_transactions', 'restrictedContent' => 'gates.restricted_content', 'explicitContent' => 'gates.explicit_content'];

    /** Reads runtime policy; if it cannot be read, ALL gates close. */
    public static function state(): array
    {
        $c = Config::get();
        try {
            $ov = [];
            $rows = Db::get()->all('SELECT `key`, `value` FROM policy_settings WHERE `key` IN (?,?,?)', array_values(self::KEYS));
            foreach (self::KEYS as $name => $key) foreach ($rows as $r) if ($r['key'] === $key && json_decode((string) $r['value'], true) === false) $ov[$name] = false;
        } catch (\Throwable $e) {
            error_log('Gates: policy unreadable, closing all gates: ' . $e->getMessage());
            $ov = ['liveTransactions' => false, 'restrictedContent' => false, 'explicitContent' => false];
        }
        return self::evaluate($c, $ov);
    }

    public static function assertTransactions(): void
    {
        $s = self::state();
        if (!$s['liveTransactions']) throw new ApiError(503, 'ACTIVATION_GATE_CLOSED', 'Payments are not open yet.', ['gate' => 'transactions', 'reasons' => $s['reasons']]);
    }

    public static function classificationAllowed(array $s, string $cls): bool
    {
        return $cls === 'GENERAL' || ($cls === 'EXPLICIT' ? $s['explicitContent'] : $s['restrictedContent']);
    }

    public static function assertClassification(string $cls): void
    {
        $s = self::state();
        if (!self::classificationAllowed($s, $cls))
            throw new ApiError(503, 'ACTIVATION_GATE_CLOSED', 'This kind of content is not open yet.', ['gate' => $cls === 'EXPLICIT' ? 'explicit_content' : 'restricted_content', 'reasons' => $s['reasons']]);
    }
}
