import { Injectable } from '@nestjs/common';

type Tx = any; // Prisma interactive-transaction client (or the test double)
export type Leg = { code: string; direction: 'DEBIT' | 'CREDIT'; amountKobo: bigint };

const PLATFORM_ACCOUNTS: Record<string, { name: string; type: string; ownerType: string }> = {
  PLATFORM_BANK: { name: 'Platform bank account', type: 'ASSET', ownerType: 'PLATFORM' },
  PLATFORM_COMMISSION_REVENUE: { name: 'Platform commission revenue', type: 'REVENUE', ownerType: 'PLATFORM' },
};

/**
 * Double-entry posting. Every business event is one LedgerTransaction with a globally unique idempotency key, so replaying
 * an event cannot post twice. The database refuses to COMMIT an unbalanced or single-sided transaction (see
 * prisma/sql/integrity_constraints.sql); this service also checks before writing so bugs fail early with a clear message.
 * Always call inside prisma.$transaction so the business-state change and its postings commit or roll back together.
 */
@Injectable()
export class LedgerService {
  payableCode = (ownerType: 'CREATOR' | 'STUDIO', id: string) => `${ownerType}:${id}:PAYABLE`;

  async ensureAccount(tx: Tx, code: string, spec?: { name: string; type: string; ownerType: string; ownerId?: string }) {
    const existing = await tx.ledgerAccount.findUnique({ where: { code } });
    if (existing) return existing;
    const s: { name: string; type: string; ownerType: string; ownerId?: string } | undefined = spec ?? PLATFORM_ACCOUNTS[code];
    if (!s) throw new Error(`Unknown ledger account ${code}`);
    try {
      return await tx.ledgerAccount.create({ data: { code, name: s.name, type: s.type, ownerType: s.ownerType, ...(s.ownerId ? { ownerId: s.ownerId } : {}) } });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') return tx.ledgerAccount.findUnique({ where: { code } });
      throw e;
    }
  }

  async ensurePayable(tx: Tx, ownerType: 'CREATOR' | 'STUDIO', ownerId: string) {
    return this.ensureAccount(tx, this.payableCode(ownerType, ownerId), { name: `${ownerType.toLowerCase()} earnings payable`, type: 'LIABILITY', ownerType, ownerId });
  }

  /** Returns null (and posts nothing) if this idempotency key was already posted. */
  async post(tx: Tx, t: { kind: string; idempotencyKey: string; description: string; paymentId?: string; refundId?: string; payoutId?: string; legs: Leg[] }) {
    const legs = t.legs.filter((l) => l.amountKobo > 0n);
    const dr = legs.filter((l) => l.direction === 'DEBIT').reduce((a, l) => a + l.amountKobo, 0n);
    const cr = legs.filter((l) => l.direction === 'CREDIT').reduce((a, l) => a + l.amountKobo, 0n);
    if (legs.length < 2 || dr !== cr) throw new Error(`Refusing unbalanced ledger posting ${t.idempotencyKey}: debits ${dr} credits ${cr}`);
    if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: t.idempotencyKey } })) return null;
    const txn = await tx.ledgerTransaction.create({
      data: { kind: t.kind, idempotencyKey: t.idempotencyKey, description: t.description, paymentId: t.paymentId ?? null, refundId: t.refundId ?? null, payoutId: t.payoutId ?? null },
    });
    for (const l of legs) {
      const acct = await tx.ledgerAccount.findUnique({ where: { code: l.code } });
      if (!acct) throw new Error(`Ledger account ${l.code} does not exist`);
      await tx.ledgerEntry.create({ data: { transactionId: txn.id, accountId: acct.id, direction: l.direction, amountKobo: l.amountKobo } });
    }
    return txn;
  }

  /** Credit-normal balance (liabilities): credits − debits. */
  async payableBalance(tx: Tx, ownerType: 'CREATOR' | 'STUDIO', ownerId: string): Promise<bigint> {
    const acct = await tx.ledgerAccount.findUnique({ where: { code: this.payableCode(ownerType, ownerId) } });
    if (!acct) return 0n;
    const sum = async (direction: string): Promise<bigint> => (await tx.ledgerEntry.aggregate({ where: { accountId: acct.id, direction }, _sum: { amountKobo: true } }))._sum.amountKobo ?? 0n;
    return (await sum('CREDIT')) - (await sum('DEBIT'));
  }
}
