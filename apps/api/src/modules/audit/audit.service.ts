import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditRecord, chainHash, sanitiseAuditMetadata } from './audit';

@Injectable()
export class AuditService {
  private readonly log = new Logger(AuditService.name);
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Append an audit record. Serialised with an advisory lock so the hash chain stays linear.
   * Privileged actions should `await` this and fail the request if it throws.
   */
  async record(rec: AuditRecord): Promise<void> {
    const metadata = sanitiseAuditMetadata(rec.metadata ?? {}) as Record<string, unknown>;
    const safe: AuditRecord = { ...rec, metadata };
    await this.prisma.$transaction(async (tx: PrismaService) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(727001)`;
      const last: Array<{ hash: string | null }> = await tx.$queryRaw`
        SELECT "hash" FROM public.audit_logs ORDER BY "occurredAt" DESC, "id" DESC LIMIT 1`;
      const occurredAt = new Date();
      const hash = chainHash(last[0]?.hash ?? null, safe, occurredAt.toISOString());
      await tx.auditLog.create({
        data: {
          actorUserId: safe.actorUserId ?? null,
          actorRoles: safe.actorRoles ?? [],
          action: safe.action,
          resourceType: safe.resourceType,
          resourceId: safe.resourceId ?? null,
          outcome: safe.outcome ?? 'SUCCESS',
          requestId: safe.requestId ?? null,
          ipHash: safe.ipHash ?? null,
          userAgent: safe.userAgent ?? null,
          metadata: metadata as never,
          prevHash: last[0]?.hash ?? null,
          hash,
          occurredAt,
        },
      });
    });
  }
}
