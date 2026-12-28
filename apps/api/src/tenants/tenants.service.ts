import type { CreateTenant, Tenant, UpdateTenant } from '@dsignos/contracts';
import type { Prisma, PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE, isUniqueViolation } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { MembersService } from './members.service.js';

@Injectable()
export class TenantsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly members: MembersService,
    private readonly audit: AuditService,
  ) {}

  /** Creates a customer with its first owner, who gets an email. */
  async create({ owner, ...data }: CreateTenant, staffUserId: string): Promise<Tenant> {
    try {
      const { tenant, notify } = await this.db.$transaction(async (tx) => {
        const tenant = await tx.tenant.create({ data });
        const actor = { userId: staffUserId, tenantId: tenant.id };
        await this.audit.record(tx, actor, {
          action: 'tenant.created',
          resourceType: 'tenant',
          resourceId: tenant.id,
        });
        const added = await this.members.create(tx, actor, tenant.name, {
          ...owner,
          role: 'owner',
        });
        return { tenant, notify: added.notify };
      });
      notify();
      return toTenant(tenant);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('This slug is already in use.');
      throw error;
    }
  }

  async get(tenantId: string): Promise<Tenant> {
    return toTenant(await this.db.tenant.findUniqueOrThrow({ where: { id: tenantId } }));
  }

  async update(context: TenantContext, data: UpdateTenant): Promise<Tenant> {
    return this.db.$transaction(async (tx) => {
      const tenant = await tx.tenant.update({ where: { id: context.tenantId }, data });
      await this.audit.record(tx, context, {
        action: 'tenant.updated',
        resourceType: 'tenant',
        resourceId: tenant.id,
        metadata: { fields: Object.keys(data) },
      });
      return toTenant(tenant);
    });
  }
}

export function toTenant(row: Prisma.TenantGetPayload<object>): Tenant {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status as Tenant['status'],
    defaultTimezone: row.defaultTimezone,
    createdAt: row.createdAt.toISOString(),
  };
}
