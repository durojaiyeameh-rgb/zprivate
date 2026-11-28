import { createHash } from 'crypto';

/** Metadata keys that must never be written to the audit trail (legal identity, secrets, message bodies). */
const FORBIDDEN_KEY = /(password|secret|token|legalname|dateofbirth|dob|address|idnumber|iddocument|accountnumber|body|cvv|pan)/i;

export function sanitiseAuditMetadata(input: unknown, depth = 0): unknown {
  if (depth > 4) return '[truncated]';
  if (Array.isArray(input)) return input.slice(0, 50).map((v) => sanitiseAuditMetadata(v, depth + 1));
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = FORBIDDEN_KEY.test(k) ? '[redacted]' : sanitiseAuditMetadata(v, depth + 1);
    }
    return out;
  }
  if (typeof input === 'bigint') return input.toString();
  if (typeof input === 'string' && input.length > 500) return `${input.slice(0, 500)}…`;
  return input;
}

/** Stable JSON (sorted keys) so the same record always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

export interface AuditRecord {
  actorUserId?: string | null;
  actorRoles?: string[];
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome?: 'SUCCESS' | 'DENIED' | 'FAILURE';
  requestId?: string | null;
  ipHash?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

/** Hash chain: each row commits to the previous row's hash, making silent edits/removals detectable. */
export function chainHash(prevHash: string | null, rec: AuditRecord, occurredAtIso: string): string {
  return createHash('sha256').update(`${prevHash ?? 'GENESIS'}|${occurredAtIso}|${canonicalJson(rec)}`).digest('hex');
}
