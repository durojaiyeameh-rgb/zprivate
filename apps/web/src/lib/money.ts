/** All money is integer kobo (NGN). Formatting only — never do arithmetic on floats. */
const nf = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', minimumFractionDigits: 0, maximumFractionDigits: 2 });

export function formatKobo(kobo: bigint | number | string): string {
  const k = typeof kobo === 'bigint' ? kobo : BigInt(kobo);
  const naira = k / 100n;
  const rem = k % 100n;
  // Integer split keeps precision beyond Number.MAX_SAFE_INTEGER.
  const whole = nf.format(Number(naira)).replace(/\.00$/, '');
  return rem === 0n ? whole : `${whole.replace(/\.\d+$/, '')}.${rem.toString().padStart(2, '0')}`;
}
