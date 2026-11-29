/** Display-side mirror of the server's revenue rule (GET /platform/revenue-rule is authoritative). Integer basis points only. */
export const PLATFORM_BPS = 500;
export const CREATOR_BPS = 10_000 - PLATFORM_BPS;
export const CREATOR_PERCENT = CREATOR_BPS / 100; // 95
export const PLATFORM_PERCENT = PLATFORM_BPS / 100; // 5
/** Platform share rounds down, creator gets the exact remainder (same as the server). Amounts in kobo. */
export function splitKobo(kobo: number): { platform: number; creator: number } {
  const platform = Math.floor((kobo * PLATFORM_BPS) / 10_000);
  return { platform, creator: kobo - platform };
}
