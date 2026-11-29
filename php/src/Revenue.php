<?php
declare(strict_types=1);
namespace Zg;

/**
 * The single revenue-distribution rule for EVERY monetisation product (subscriptions, purchases, tips, collections, future products).
 * Default: creator 95%, platform 5%. Integer kobo and basis points only; no floats. The platform absorbs payment-processing costs out of its own share.
 * Rounding: the platform's share is rounded DOWN, so rounding can never take a kobo from the creator; the creator gets the exact remainder.
 */
final class Revenue
{
    public const TOTAL_BPS = 10_000;
    public const DEFAULT_PLATFORM_BPS = 500;
    public const MAX_PLATFORM_BPS = 2_000; // guard against a mistyped config silently taking a large share

    public static function platformBps(): int
    {
        $bps = Config::get()->int('PLATFORM_COMMISSION_BPS');
        if ($bps < 0 || $bps > self::MAX_PLATFORM_BPS) throw new \RuntimeException('PLATFORM_COMMISSION_BPS out of range');
        return $bps;
    }

    public static function creatorBps(): int { return self::TOTAL_BPS - self::platformBps(); }

    /** @return array{platform:int,creator:int} always sums to $distributableKobo */
    public static function split(int $distributableKobo, ?int $platformBps = null): array
    {
        if ($distributableKobo < 0) throw new \InvalidArgumentException('negative amount');
        $bps = $platformBps ?? self::platformBps();
        $platform = intdiv($distributableKobo * $bps, self::TOTAL_BPS);
        return ['platform' => $platform, 'creator' => $distributableKobo - $platform];
    }

    /** Public description used by the API and pages so every surface states the same rule. */
    public static function describe(): array
    {
        return ['creatorPercent' => self::creatorBps() / 100, 'platformPercent' => self::platformBps() / 100, 'creatorBps' => self::creatorBps(), 'platformBps' => self::platformBps(),
            'basis' => 'Share of the amount a member pays, after refunds and any legally required taxes. Payment-processing costs are paid from the platform share.'];
    }
}
