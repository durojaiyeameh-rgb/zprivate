import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../common/crypto/password';

// Small embedded denylist of the most-abused passwords; a breached-password API check can be added later.
const COMMON = new Set([
  'password', 'password1', 'password123', '1234567890', '12345678910', 'qwertyuiop', 'qwerty12345', 'iloveyou12',
  'letmein1234', 'welcome1234', 'admin12345', 'zeitgeist', 'zeitgeist1', 'zeitgeistprivate', 'abcdefghij', '0123456789',
]);

// Bases that stay weak with digits/symbols appended (password1234, Welcome!2026, ...).
const COMMON_BASES = new Set(['password', 'passw0rd', 'welcome', 'letmein', 'iloveyou', 'qwerty', 'qwertyuiop', 'admin', 'administrator', 'zeitgeist', 'zeitgeistprivate', 'nigeria', 'naija', 'lagos', 'abcdefghij', 'changeme', 'football', 'monkey', 'dragon']);

export interface PolicyContext {
  email?: string;
  displayName?: string;
}

/** Returns a list of human-readable problems (empty = acceptable). Length over complexity (NIST 800-63B). */
export function checkPassword(pw: string, ctx: PolicyContext = {}): string[] {
  const problems: string[] = [];
  if (pw.length < PASSWORD_MIN_LENGTH) problems.push(`Use at least ${PASSWORD_MIN_LENGTH} characters.`);
  if (pw.length > PASSWORD_MAX_LENGTH) problems.push(`Use at most ${PASSWORD_MAX_LENGTH} characters.`);
  const lower = pw.toLowerCase();
  const base = lower.replace(/[\d\W_]+$/, '');
  if (COMMON.has(lower) || COMMON_BASES.has(base)) problems.push('That password is too common.');
  if (/^(.)\1+$/.test(pw)) problems.push('Avoid repeating a single character.');
  const local = ctx.email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) problems.push('Do not include your email name.');
  const dn = ctx.displayName?.toLowerCase().replace(/\s+/g, '');
  if (dn && dn.length >= 4 && lower.replace(/\s+/g, '').includes(dn)) problems.push('Do not include your display name.');
  return problems;
}
