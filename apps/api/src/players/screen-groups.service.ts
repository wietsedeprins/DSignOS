import type {
  GroupSync,
  Page,
  PageQuery,
  SaveScreenGroup,
  ScreenGroup,
  UpdateScreenGroup,
} from '@dsignos/contracts';
import type { Database, Prisma, PrismaClient } from '@dsignos/database';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE, isUniqueViolation } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { requireFeatures } from '../plan/features.js';
import { toPage } from '../validation.js';

const GROUP = {
  _count: { select: { players: true } },
  players: {
    where: { wallColumn: { not: null } },
    select: { id: true, wallColumn: true, wallRow: true },
    orderBy: [{ wallRow: 'asc' }, { wallColumn: 'asc' }],
  },
} satisfies Prisma.ScreenGroupInclude;

@Injectable()
export class ScreenGroupsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<ScreenGroup>> {
    const rows = await this.db.screenGroup.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
      include: GROUP,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return toPage(rows, limit, (row) => row.id, toScreenGroup);
  }

  async create(context: TenantContext, { name }: SaveScreenGroup): Promise<ScreenGroup> {
    const { tenantId } = context;
    const creation = this.db.$transaction(async (tx) => {
      const row = await tx.screenGroup.create({ data: { tenantId, name }, include: GROUP });
      await this.audit.record(tx, context, {
        action: 'screen_group.created',
        resourceType: 'screen_group',
        resourceId: row.id,
      });
      return toScreenGroup(row);
    });
    return creation.catch(refuseDuplicate);
  }

  async update(context: TenantContext, id: string, { name, sync }: UpdateScreenGroup) {
    const { tenantId } = context;
    const change = this.db.$transaction(async (tx): Promise<ScreenGroup> => {
      if (sync && sync.mode !== 'off') await requireFeatures(tx, tenantId, ['interactive']);
      const { count } = await tx.screenGroup.updateMany({
        where: { tenantId, id },
        data: { name, ...(sync && syncColumns(sync)) },
      });
      if (count === 0) throw notFound();
      if (sync) await hangScreens(tx, tenantId, id, sync);
      await this.audit.record(tx, context, {
        action: 'screen_group.updated',
        resourceType: 'screen_group',
        resourceId: id,
        ...(sync && { metadata: { sync: sync.mode } }),
      });
      const row = await tx.screenGroup.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id } },
        include: GROUP,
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
        data: { screenGroupId: null, wallColumn: null, wallRow: null },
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

function syncColumns(sync: GroupSync) {
  const wall = sync.mode === 'wall' ? sync : null;
  return {
    ...{ syncMode: sync.mode, wallColumns: wall?.columns ?? null, wallRows: wall?.rows ?? null },
    ...{ wallPictureMm: wall?.pictureWidthMm ?? null, wallGapMm: wall?.gapMm ?? null },
  };
}

/** Gives these screens their place in the wall, and takes it from the others. */
async function hangScreens(
  tx: Database,
  tenantId: string,
  screenGroupId: string,
  sync: GroupSync,
): Promise<void> {
  await tx.player.updateMany({
    where: { tenantId, screenGroupId, wallColumn: { not: null } },
    data: { wallColumn: null, wallRow: null },
  });
  for (const { playerId, column, row } of sync.mode === 'wall' ? sync.places : []) {
    const { count } = await tx.player.updateMany({
      where: { tenantId, screenGroupId, id: playerId },
      data: { wallColumn: column, wallRow: row },
    });
    if (count === 0) throw new BadRequestException('Some of these screens are not in this group.');
  }
}

function toSync(row: Prisma.ScreenGroupGetPayload<{ include: typeof GROUP }>): GroupSync {
  const { syncMode, wallColumns, wallRows, wallPictureMm, wallGapMm, players } = row;
  if (wallColumns === null || wallRows === null || wallPictureMm === null || wallGapMm === null) {
    return { mode: syncMode === 'together' ? 'together' : 'off' };
  }
  return {
    ...{ mode: 'wall', columns: wallColumns, rows: wallRows },
    ...{ pictureWidthMm: wallPictureMm, gapMm: wallGapMm },
    places: players.map(({ id, wallColumn, wallRow }) => ({
      ...{ playerId: id, column: wallColumn ?? 0, row: wallRow ?? 0 },
    })),
  };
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

function toScreenGroup(row: Prisma.ScreenGroupGetPayload<{ include: typeof GROUP }>): ScreenGroup {
  return {
    id: row.id,
    name: row.name,
    playerCount: row._count.players,
    sync: toSync(row),
    createdAt: row.createdAt.toISOString(),
  };
}
