import { FakePrisma } from './fake-prisma';

describe('FakePrisma schema guard (keeps the test double honest)', () => {
  it('rejects unknown columns, bad enums, missing required columns and null on required', async () => {
    const db = new FakePrisma();
    await expect(db.user.create({ data: { email: 'a@b.co', passwordHash: 'h', nope: 1 } })).rejects.toThrow(/not a scalar column/);
    await expect(db.user.create({ data: { email: 'a@b.co', passwordHash: 'h', status: 'WIZARD' } })).rejects.toThrow(/invalid enum/);
    await expect(db.user.create({ data: { passwordHash: 'h' } })).rejects.toThrow(/required on create/);
    await expect(db.user.findUnique({ where: { emial: 'x' } })).rejects.toThrow(/not a scalar column/);
    const u = await db.user.create({ data: { email: 'a@b.co', passwordHash: 'h', roles: ['SUBSCRIBER'] } });
    await expect(db.user.update({ where: { id: u.id }, data: { passwordHash: null } })).rejects.toThrow(/cannot be null/);
    await expect(db.user.create({ data: { email: 'a@b.co', passwordHash: 'h' } })).rejects.toMatchObject({ code: 'P2002' });
  });
});
