/** Pseudonymous public handle rules. The DB CHECK enforces [a-z0-9_]{3,30}; these add product rules. */
export const USERNAME_RE = /^[a-z0-9_]{3,30}$/;

export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  'admin', 'administrator', 'root', 'support', 'help', 'staff', 'moderator', 'mod', 'official', 'security', 'trust', 'safety',
  'zeitgeist', 'zeitgeistprivate', 'private', 'api', 'www', 'app', 'login', 'logout', 'register', 'signup', 'signin', 'settings',
  'studio', 'studios', 'creator', 'creators', 'explore', 'discover', 'search', 'about', 'terms', 'privacy', 'legal', 'policy',
  'content', 'billing', 'payments', 'payouts', 'finance', 'press', 'media', 'abuse', 'report', 'null', 'undefined', 'me', 'new',
]);

export type UsernameProblem = 'FORMAT' | 'RESERVED' | 'EDGE_UNDERSCORE';

export function checkUsername(raw: string): UsernameProblem | null {
  const u = raw.trim().toLowerCase();
  if (!USERNAME_RE.test(u)) return 'FORMAT';
  if (u.startsWith('_') || u.endsWith('_')) return 'EDGE_UNDERSCORE';
  if (RESERVED_USERNAMES.has(u) || RESERVED_USERNAMES.has(u.replace(/_/g, ''))) return 'RESERVED';
  return null;
}

/** Stops contact details leaking into the public pseudonymous profile. */
export function containsContactDetails(text: string): boolean {
  return /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text) || /(?:\+?234|0)[789][01]\d[\s-]?\d{3}[\s-]?\d{4}/.test(text.replace(/\s{2,}/g, ' '));
}
