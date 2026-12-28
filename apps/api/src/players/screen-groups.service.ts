import type { Page, PageQuery, SaveScreenGroup, ScreenGroup } from '@dsignos/contracts';
import type { Prisma, PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE, isUniqueViolation } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { toPage } from '../validation.js';

const WITH_COUNT = { _count: { select: { players: true } } } satisfies Prisma.ScreenGroupInclude;

@Injectable()
export class ScreenGroupsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<ScreenGroup>> {
    const rows = await this.db.screenGroup.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
      include: WITH_COUNT,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return toPage(rows, limit, (row) => row.id, toScreenGroup);
  }

  async create(context: TenantContext, { name }: SaveScreenGroup): Promise<ScreenGroup> {
    const { tenantId } = context;
    const creation = this.db.$transaction(async (tx) => {
      const row = await tx.screenGroup.create({ data: { tenantId, name }, include: WITH_COUNT });
      await this.audit.record(tx, context, {
        action: 'screen_group.created',
        resourceType: 'screen_group',
        resourceId: row.id,
      });
      return toScreenGroup(row);
    });
    return creation.catch(refuseDuplicate);
  }

  async rename(context: TenantContext, id: string, { name }: SaveScreenGroup) {
    const { tenantId } = context;
    const change = this.db.$transaction(async (tx): Promise<ScreenGroup> => {
      const { count } = await tx.screenGroup.updateMany({
        where: { tenantId, id },
        data: { name },
      });
      if (count === 0) throw notFound();
      await this.audit.record(tx, context, {
        action: 'screen_group.updated',
        resourceType: 'screen_group',
        resourceId: id,
      });
      const row = await tx.screenGroup.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id } },
        include: WITH_COUNT,
      });
      return toScreenGroup(row);
    });
    return change.catch(refuseDuplicate);
  }

  /** The players stay, without a group. */
  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      await tx.player.updateMany({
        where: { tenantId, screenGroupId: id },
        data: { screenGroupId: null },
      });
      const { count } = await tx.screenGroup.deleteMany({ where: { tenantId, id } });
      if (count === 0) throw notFound();
      await this.audit.record(tx, context, {
        action: 'screen_group.deleted',
        resourceType: 'screen_group',
        resourceId: id,
      });
    });
  }
}

function refuseDuplicate(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new ConflictException('There is already a screen group with this name.');
  }
  throw error;
}

function notFound(): NotFoundException {
  return new NotFoundException('This screen group does not exist.');
}

function toScreenGroup(
  row: Prisma.ScreenGroupGetPayload<{ include: typeof WITH_COUNT }>,
): ScreenGroup {
  return {
    id: row.id,
    name: row.name,
    playerCount: row._count.players,
    createdAt: row.createdAt.toISOString(),
  };
}
