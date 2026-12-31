import {
  MAX_MOMENTS,
  type Moment,
  momentActionSchema,
  type SaveMoment,
  type Target,
  whenSchema,
} from '@dsignos/contracts';
import type { Database, Prisma, PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { TARGETS, toTargets } from './schedule-row.js';
import { requireTargets, targetColumns } from './screens.js';

const MOMENT = { targets: TARGETS } satisfies Prisma.MomentInclude;

/** Hours with another volume or HDMI input. A change applies as soon as it is saved. */
@Injectable()
export class MomentsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string): Promise<Moment[]> {
    const rows = await this.db.moment.findMany({
      where: { tenantId },
      include: MOMENT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toMoment);
  }

  async create(context: TenantContext, input: SaveMoment): Promise<Moment> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      // The lock makes two people who add the last one at the same time wait for each other.
      await tx.$queryRaw`SELECT 1 FROM tenants WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
      if ((await tx.moment.count({ where: { tenantId } })) >= MAX_MOMENTS) {
        throw new ConflictException(`There can be at most ${MAX_MOMENTS} moments.`);
      }
      await requireTargets(tx, tenantId, input.targets);
      const { id } = await tx.moment.create({ data: { tenantId, ...toColumns(input) } });
      await saveTargets(tx, tenantId, id, input.targets);
      await this.record(tx, context, 'moment.created', id);
      return find(tx, tenantId, id);
    });
  }

  async update(context: TenantContext, id: string, input: SaveMoment): Promise<Moment> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      const { count } = await tx.moment.updateMany({
        where: { tenantId, id },
        // Also makes a second change at the same time wait. What it refers to is checked below.
        data: { updatedAt: new Date() },
      });
      if (count === 0) throw notFound();
      await requireTargets(tx, tenantId, input.targets);
      await tx.moment.update({
        where: { tenantId_id: { tenantId, id } },
        data: toColumns(input),
      });
      await tx.momentTarget.deleteMany({ where: { tenantId, momentId: id } });
      await saveTargets(tx, tenantId, id, input.targets);
      await this.record(tx, context, 'moment.updated', id);
      return find(tx, tenantId, id);
    });
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.moment.deleteMany({ where: { tenantId, id } });
      if (count === 0) throw notFound();
      await this.record(tx, context, 'moment.deleted', id);
    });
  }

  private record(
    tx: Database,
    context: TenantContext,
    action: `moment.${'created' | 'updated' | 'deleted'}`,
    resourceId: string,
  ) {
    return this.audit.record(tx, context, { action, resourceType: 'moment', resourceId });
  }
}

const toColumns = ({ name, action, when, enabled }: SaveMoment) => ({
  name,
  action,
  when,
  enabled,
});

async function saveTargets(tx: Database, tenantId: string, momentId: string, targets: Target[]) {
  await tx.momentTarget.createMany({
    data: targets.map((target) => ({ tenantId, momentId, ...targetColumns(target) })),
  });
}

async function find(tx: Database, tenantId: string, id: string): Promise<Moment> {
  const row = await tx.moment.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    include: MOMENT,
  });
  return toMoment(row);
}

function toMoment(row: Prisma.MomentGetPayload<{ include: typeof MOMENT }>): Moment {
  const { id, name, enabled, createdAt } = row;
  return {
    ...{ id, name, enabled, targets: toTargets(row), createdAt: createdAt.toISOString() },
    ...{ action: momentActionSchema.parse(row.action), when: whenSchema.parse(row.when) },
  };
}

/** Also the answer for a moment of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This moment does not exist.');
}
