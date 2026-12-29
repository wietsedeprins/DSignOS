import {
  type OutageSettings,
  ROLE_PERMISSIONS,
  type SaveOutageSettings,
  type TenantRole,
  tenantRoleSchema,
} from '@dsignos/contracts';
import type { Database, PrismaClient } from '@dsignos/database';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';

/** Others would get mail about screens that they cannot see. */
const ROLES = tenantRoleSchema.options.filter((role) =>
  ROLE_PERMISSIONS[role].includes('players:read'),
);

/** After how much silence there is an outage, and who gets an email. The worker does the rest. */
@Injectable()
export class OutagesService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  settings(tenantId: string): Promise<OutageSettings> {
    return settingsOf(this.db, tenantId);
  }

  async save(
    context: TenantContext,
    { offlineAfterMinutes, recipientIds }: SaveOutageSettings,
  ): Promise<OutageSettings> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      const wanted = [...new Set(recipientIds)];
      await tx.tenant.update({ where: { id: tenantId }, data: { offlineAfterMinutes } });
      await tx.tenantMembership.updateMany({
        where: { tenantId, userId: { notIn: wanted } },
        data: { outageMail: false },
      });
      const { count } = await tx.tenantMembership.updateMany({
        where: { tenantId, userId: { in: wanted }, role: { in: ROLES } },
        data: { outageMail: true },
      });
      if (count < wanted.length) {
        throw new BadRequestException('Only members who may see players can get these emails.');
      }
      await this.audit.record(tx, context, {
        action: 'outage_settings.changed',
        resourceType: 'tenant',
        resourceId: tenantId,
        metadata: { offlineAfterMinutes, recipients: wanted.length },
      });
      return settingsOf(tx, tenantId);
    });
  }
}

async function settingsOf(db: Database, tenantId: string): Promise<OutageSettings> {
  const { offlineAfterMinutes, memberships } = await db.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: {
      offlineAfterMinutes: true,
      memberships: {
        where: { role: { in: ROLES } },
        select: {
          ...{ userId: true, role: true, outageMail: true },
          user: { select: { displayName: true, email: true } },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  return {
    offlineAfterMinutes,
    members: memberships.map(({ userId, role, outageMail, user }) => ({
      ...{ userId, ...user, role: role as TenantRole, receivesMail: outageMail },
    })),
  };
}
