import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  SUPER_ADMIN_ONLY,
  STEP_UP_PERMISSIONS,
  can,
  canStudioActForCreator,
  permissionsFor,
  type Role,
  type StudioMemberLike,
  type StudioRelationshipLike,
} from './permissions';

describe('role permissions', () => {
  it('support staff can never read legal identity, finance or private messages', () => {
    for (const p of ['identity:read', 'finance:ledger:read', 'finance:payout:approve', 'messages:read:reported-only', 'moderation:decide'] as const)
      expect(can(['SUPPORT_ADMIN'], p)).toBe(false);
  });

  it('moderators cannot touch finance or identity documents', () => {
    expect(can(['MODERATOR'], 'identity:read')).toBe(false);
    expect(can(['MODERATOR'], 'finance:refund:approve')).toBe(false);
    expect(can(['MODERATOR'], 'moderation:takedown')).toBe(true);
  });

  it('finance admins cannot moderate or read identities', () => {
    expect(can(['FINANCE_ADMIN'], 'moderation:decide')).toBe(false);
    expect(can(['FINANCE_ADMIN'], 'identity:read')).toBe(false);
    expect(can(['FINANCE_ADMIN'], 'finance:payout:approve')).toBe(true);
  });

  it('only super admins hold super-admin-only permissions', () => {
    for (const [role, perms] of Object.entries(ROLE_PERMISSIONS) as Array<[Role, ReadonlySet<string>]>) {
      if (role === 'SUPER_ADMIN') continue;
      for (const p of SUPER_ADMIN_ONLY) expect(perms.has(p)).toBe(false);
    }
  });

  it('super admin holds every permission; all step-up permissions are real permissions', () => {
    expect(ROLE_PERMISSIONS.SUPER_ADMIN.size).toBe(PERMISSIONS.length);
    for (const p of STEP_UP_PERMISSIONS) expect(PERMISSIONS).toContain(p);
  });

  it('subscribers get consumer permissions only and visitors none', () => {
    expect(can(['SUBSCRIBER'], 'content:consume:entitled')).toBe(true);
    expect(can(['SUBSCRIBER'], 'content:write:own')).toBe(false);
    expect(permissionsFor([]).size).toBe(0);
  });

  it('studio managers cannot see studio finances or invite creators by role alone', () => {
    expect(can(['STUDIO_MANAGER'], 'studio:creator:invite')).toBe(false);
    expect(can(['STUDIO_MANAGER'], 'earnings:read:own')).toBe(false);
  });
});

describe('studio delegation', () => {
  const member = (o: Partial<StudioMemberLike> = {}): StudioMemberLike => ({
    userId: 'm1', studioId: 's1', role: 'MANAGER', permissions: ['content:write'], revokedAt: null, ...o,
  });
  const rel = (o: Partial<StudioRelationshipLike> = {}): StudioRelationshipLike => ({
    studioId: 's1', creatorAccountId: 'c1', status: 'ACTIVE', grantedPermissions: ['content:write', 'earnings:read'], revokedAt: null, ...o,
  });

  it('allows when creator granted it and the manager holds it', () => {
    expect(canStudioActForCreator(member(), rel(), 'content:write')).toBe(true);
  });
  it('denies anything the creator did not grant', () => {
    expect(canStudioActForCreator(member({ role: 'OWNER' }), rel(), 'payouts:request')).toBe(false);
    expect(canStudioActForCreator(member({ permissions: ['earnings:read'] }), rel(), 'earnings:read')).toBe(true);
  });
  it('denies managers lacking the capability even if the creator granted it', () => {
    expect(canStudioActForCreator(member({ permissions: [] }), rel(), 'content:write')).toBe(false);
  });
  it('is revocable by the creator at any time', () => {
    expect(canStudioActForCreator(member(), rel({ status: 'REVOKED', revokedAt: new Date() }), 'content:write')).toBe(false);
    expect(canStudioActForCreator(member(), rel({ status: 'INVITED' }), 'content:write')).toBe(false);
  });
  it('denies revoked members and members of other studios', () => {
    expect(canStudioActForCreator(member({ revokedAt: new Date() }), rel(), 'content:write')).toBe(false);
    expect(canStudioActForCreator(member({ studioId: 's2' }), rel(), 'content:write')).toBe(false);
  });
});
