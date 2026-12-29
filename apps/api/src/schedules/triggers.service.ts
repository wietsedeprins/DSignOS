import {
  MAX_TRIGGERS,
  type SaveTrigger,
  type Target,
  type Trigger,
  triggerInputSchema,
} from '@dsignos/contracts';
import type { Database, Prisma, PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { contentColumns, requirePublished } from '../content/usage.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { SCHEDULE, toContent, toTargets } from './schedule-row.js';
import { requireTargets, targetColumns } from './screens.js';

const TRIGGER = SCHEDULE satisfies Prisma.TriggerInclude;

/** Like an app, it has no draft: a change applies as soon as it is saved. */
@Injectable()
export class TriggersService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string): Promise<Trigger[]> {
    const rows = await this.db.trigger.findMany({
      where: { tenantId },
      include: TRIGGER,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toTrigger);
  }

  async create(context: TenantContext, input: SaveTrigger): Promise<Trigger> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      // The lock makes two people who add the last one at the same time wait for each other.
      await tx.$queryRaw`SELECT 1 FROM tenants WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
      if ((await tx.trigger.count({ where: { tenantId } })) >= MAX_TRIGGERS) {
        throw new ConflictException(`There can be at most ${MAX_TRIGGERS} buttons and sensors.`);
      }
      await requireAll(tx, tenantId, input);
      const { id } = await tx.trigger.create({ data: { tenantId, ...toColumns(input) } });
      await saveTargets(tx, tenantId, id, input.targets);
      await this.record(tx, context, 'trigger.created', id);
      return find(tx, tenantId, id);
    });
  }

  async update(context: TenantContext, id: string, input: SaveTrigger): Promise<Trigger> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      const { count } = await tx.trigger.updateMany({
        where: { tenantId, id },
        // Also makes a second change at the same time wait. What it refers to is checked below.
        data: { updatedAt: new Date() },
      });
      if (count === 0) throw notFound();
      await requireAll(tx, tenantId, input);
      await tx.trigger.update({
        where: { tenantId_id: { tenantId, id } },
        data: toColumns(input),
      });
      await tx.triggerTarget.deleteMany({ where: { tenantId, triggerId: id } });
      await saveTargets(tx, tenantId, id, input.targets);
      await this.record(tx, context, 'trigger.updated', id);
      return find(tx, tenantId, id);
    });
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.trigger.deleteMany({ where: { tenantId, id } });
      if (count === 0) throw notFound();
      await this.record(tx, context, 'trigger.deleted', id);
    });
  }

  private record(
    tx: Database,
    context: TenantContext,
    action: `trigger.${'created' | 'updated' | 'deleted'}`,
    resourceId: string,
  ) {
    return this.audit.record(tx, context, { action, resourceType: 'trigger', resourceId });
  }
}

async function requireAll(tx: Database, tenantId: string, input: SaveTrigger): Promise<void> {
  await requirePublished(tx, tenantId, input.content);
  await requireTargets(tx, tenantId, input.targets);
}

const toColumns = ({ name, input, content, seconds, enabled }: SaveTrigger) => ({
  ...{ name, input, seconds, enabled },
  ...contentColumns(content),
});

async function saveTargets(tx: Database, tenantId: string, triggerId: string, targets: Target[]) {
  await tx.triggerTarget.createMany({
    data: targets.map((target) => ({ tenantId, triggerId, ...targetColumns(target) })),
  });
}

async function find(tx: Database, tenantId: string, id: string): Promise<Trigger> {
  const row = await tx.trigger.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    include: TRIGGER,
  });
  return toTrigger(row);
}

function toTrigger(row: Prisma.TriggerGetPayload<{ include: typeof TRIGGER }>): Trigger {
  const { id, name, input, seconds, enabled, createdAt } = row;
  return {
    ...{ id, name, input: triggerInputSchema.parse(input), content: toContent(row) },
    ...{ seconds, enabled, targets: toTargets(row), createdAt: createdAt.toISOString() },
  };
}

/** Also the answer for a button of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This button or sensor does not exist.');
}
