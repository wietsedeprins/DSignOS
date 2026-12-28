import type { Page, PageQuery, StartSupport, SupportSession, Tenant } from '@dsignos/contracts';
import type { Prisma, PrismaClient } from '@dsignos/database';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { AuthenticatedUser } from '../identity/sessions.service.js';
import { inFuture, MINUTE } from '../identity/tokens.js';
import { toTenant } from '../tenants/tenants.service.js';
import { toPage } from '../validation.js';

@Injectable()
export class PlatformService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  /** Only what staff need to recognise a customer. Everything else requires support mode. */
  async listTenants({ cursor, limit }: PageQuery): Promise<Page<Tenant>> {
    const rows = await this.db.tenant.findMany({
      where: cursor === undefined ? {} : { id: { gt: cursor } },
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return toPage(rows, limit, (row) => row.id, toTenant);
  }

  async listSupport(user: AuthenticatedUser): Promise<SupportSession[]> {
    const rows = await this.db.supportSession.findMany({
      where: activeFor(user),
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toSupportSession);
  }

  async startSupport(
    user: AuthenticatedUser,
    { tenantId, reason, durationMinutes }: StartSupport,
  ): Promise<SupportSession> {
    return this.db.$transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
      if (!tenant) throw new NotFoundException('This organisation does not exist.');
      // One at a time per tenant, so it is always clear which reason applies.
      await tx.supportSession.updateMany({
        where: { ...activeFor(user), tenantId },
        data: { endedAt: new Date() },
      });
      const session = await tx.supportSession.create({
        data: {
          sessionId: user.sessionId,
          userId: user.id,
          tenantId,
          reason,
          expiresAt: inFuture(durationMinutes * MINUTE),
        },
      });
      await this.audit.record(
        tx,
        { userId: user.id, tenantId, supportReason: reason },
        {
          action: 'support.started',
          resourceType: 'support_session',
          resourceId: session.id,
          metadata: { expiresAt: session.expiresAt.toISOString() },
        },
      );
      return toSupportSession(session);
    });
  }

  async endSupport(user: AuthenticatedUser, id: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const [session] = await tx.supportSession.updateManyAndReturn({
        where: { ...activeFor(user), id },
        data: { endedAt: new Date() },
      });
      if (!session) throw new NotFoundException('This support session is not active.');
      await this.audit.record(
        tx,
        { userId: user.id, tenantId: session.tenantId, supportReason: session.reason },
        { action: 'support.ended', resourceType: 'support_session', resourceId: id },
      );
    });
  }
}

function activeFor(user: AuthenticatedUser) {
  return {
    sessionId: user.sessionId,
    userId: user.id,
    endedAt: null,
    expiresAt: { gt: new Date() },
  } satisfies Prisma.SupportSessionWhereInput;
}

function toSupportSession(row: Prisma.SupportSessionGetPayload<object>): SupportSession {
  return {
    id: row.id,
    tenantId: row.tenantId,
    reason: row.reason,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}
