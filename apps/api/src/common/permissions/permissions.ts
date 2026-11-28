/**
 * Role → permission matrix. Server-side authorisation is permission-based (not role-name based) and is
 * always combined with RESOURCE-LEVEL checks (ownership, studio authorisation, entitlement) in the
 * owning module. Visitors are unauthenticated and hold no permissions.
 */
export type Role =
  | 'SUBSCRIBER'
  | 'INDIVIDUAL_CREATOR'
  | 'STUDIO'
  | 'STUDIO_MANAGER'
  | 'MODERATOR'
  | 'FINANCE_ADMIN'
  | 'SUPPORT_ADMIN'
  | 'SUPER_ADMIN';

export const PERMISSIONS = [
  // consumer
  'subscription:manage:own',
  'purchase:create:own',
  'content:consume:entitled',
  'report:create',
  'studio:create',
  // creator
  'creator:apply',
  'creator:profile:write:own',
  'content:write:own',
  'content:submit:own',
  'tiers:write:own',
  'programmes:write:own',
  'analytics:creator:read:own',
  'earnings:read:own',
  'payout:request:own',
  // studio
  'studio:manage:own',
  'studio:creator:invite',
  'studio:act-for-creator', // further limited by the creator's explicit grant, see canStudioActForCreator
  // staff
  'users:read:limited',
  'users:read:full',
  'users:suspend',
  'creators:applications:review',
  'identity:read', // legal identity — privileged
  'identity:verification:review',
  'moderation:queue:read',
  'moderation:decide',
  'moderation:takedown',
  'moderation:appeals:decide',
  'messages:read:reported-only',
  'finance:ledger:read',
  'finance:payments:read',
  'finance:payment:confirm',
  'finance:refund:approve',
  'finance:payout:approve',
  'analytics:platform:read',
  'audit:read',
  'policy:write',
  'staff:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const consumer: Permission[] = ['subscription:manage:own', 'purchase:create:own', 'content:consume:entitled', 'report:create', 'creator:apply', 'studio:create'];

const creator: Permission[] = [
  'creator:apply',
  'creator:profile:write:own',
  'content:write:own',
  'content:submit:own',
  'tiers:write:own',
  'programmes:write:own',
  'analytics:creator:read:own',
  'earnings:read:own',
  'payout:request:own',
];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  SUBSCRIBER: new Set(consumer),
  INDIVIDUAL_CREATOR: new Set([...consumer, ...creator]),
  STUDIO: new Set<Permission>([...consumer, 'studio:manage:own', 'studio:creator:invite', 'studio:act-for-creator', 'earnings:read:own']),
  STUDIO_MANAGER: new Set<Permission>([...consumer, 'studio:act-for-creator']),

  MODERATOR: new Set<Permission>([
    'moderation:queue:read',
    'moderation:decide',
    'moderation:takedown',
    'messages:read:reported-only',
    'creators:applications:review',
    'users:read:limited',
  ]),
  // Support can help users but can NEVER see legal identity records or private messages.
  SUPPORT_ADMIN: new Set<Permission>(['users:read:limited', 'users:suspend']),
  FINANCE_ADMIN: new Set<Permission>([
    'finance:ledger:read',
    'finance:payments:read',
    'finance:payment:confirm',
    'finance:refund:approve',
    'finance:payout:approve',
    'analytics:platform:read',
    'users:read:limited',
  ]),
  SUPER_ADMIN: new Set<Permission>(PERMISSIONS),
};

/** Permissions that must always be audit-logged with a reason and require recent MFA (step-up). */
export const STEP_UP_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  'identity:read',
  'finance:payment:confirm',
  'finance:refund:approve',
  'finance:payout:approve',
  'policy:write',
  'staff:manage',
  'users:read:full',
  'moderation:takedown',
]);

/** Never grantable to anyone but SUPER_ADMIN, regardless of future role edits. */
export const SUPER_ADMIN_ONLY: ReadonlySet<Permission> = new Set<Permission>(['identity:read', 'policy:write', 'staff:manage', 'audit:read', 'users:read:full']);

export function permissionsFor(roles: readonly Role[]): Set<Permission> {
  const out = new Set<Permission>();
  for (const r of roles) ROLE_PERMISSIONS[r]?.forEach((p) => out.add(p));
  return out;
}

export function can(roles: readonly Role[], permission: Permission): boolean {
  return roles.some((r) => ROLE_PERMISSIONS[r]?.has(permission));
}

export const requiresStepUp = (p: Permission): boolean => STEP_UP_PERMISSIONS.has(p);

// ───────────────────────── Studio delegation ─────────────────────────

export const STUDIO_GRANTABLE = [
  'profile:write',
  'content:write',
  'content:publish',
  'programmes:write',
  'tiers:write',
  'members:read',
  'analytics:read',
  'earnings:read',
  'payouts:request',
] as const;
export type StudioGrant = (typeof STUDIO_GRANTABLE)[number];

export interface StudioMemberLike {
  userId: string;
  studioId: string;
  role: 'OWNER' | 'MANAGER';
  /** Permissions the studio owner gave this manager. Owners implicitly hold all studio-side grants. */
  permissions: readonly string[];
  revokedAt: Date | null;
}
export interface StudioRelationshipLike {
  studioId: string;
  creatorAccountId: string;
  status: 'INVITED' | 'ACTIVE' | 'DECLINED' | 'REVOKED';
  /** What the CREATOR has explicitly authorised the studio to do. */
  grantedPermissions: readonly string[];
  revokedAt: Date | null;
}

/**
 * A studio user may act for a creator only if ALL hold:
 *  1. their studio membership is live (not revoked) and in the same studio as the relationship,
 *  2. the relationship is ACTIVE and not revoked (creators can revoke at any time),
 *  3. the creator explicitly granted this capability to the studio,
 *  4. owners: allowed by (3); managers: additionally must hold the capability themselves.
 * Payout-destination changes are never delegable (not in STUDIO_GRANTABLE).
 */
export function canStudioActForCreator(member: StudioMemberLike, rel: StudioRelationshipLike, grant: StudioGrant): boolean {
  if (member.revokedAt) return false;
  if (member.studioId !== rel.studioId) return false;
  if (rel.status !== 'ACTIVE' || rel.revokedAt) return false;
  if (!rel.grantedPermissions.includes(grant)) return false;
  if (member.role === 'OWNER') return true;
  return member.permissions.includes(grant);
}
