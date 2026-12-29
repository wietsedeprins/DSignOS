import type {
  AdPlacement,
  CreateAdPlacement,
  Orientation,
  Page,
  PageQuery,
  UpdateAdPlacement,
} from '@dsignos/contracts';
import type { Database, PrismaClient } from '@dsignos/database';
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
import { toPage } from '../validation.js';

const NAME = { id: true, name: true } as const;

/** Places for advertisements. A playlist says where they come, and a booking says what plays there. */
@Injectable()
export class PlacementsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<AdPlacement>> {
    const rows = await this.db.adPlacement.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
      include: { _count: { select: { bookings: true } } },
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    const usedIn = await playlistsWith(
      this.db,
      tenantId,
      rows.map(({ id }) => id),
    );
    return toPage(
      rows,
      limit,
      (row) => row.id,
      (row) => ({
        ...{ id: row.id, name: row.name, durationMs: row.durationMs },
        orientation: row.orientation as Orientation,
        playlists: usedIn(row.id),
        bookingCount: row._count.bookings,
      }),
    );
  }

  async create(context: TenantContext, input: CreateAdPlacement): Promise<AdPlacement> {
    const { tenantId } = context;
    const creation = this.db.$transaction(async (tx) => {
      const { id } = await tx.adPlacement.create({ data: { ...input, tenantId } });
      await this.audit.record(tx, context, {
        action: 'ad_placement.created',
        resourceType: 'ad_placement',
        resourceId: id,
      });
      return { id, ...input, playlists: [], bookingCount: 0 };
    });
    return creation.catch(refuseDuplicate);
  }

  /** Works at once: playlists only name the place. */
  async update(context: TenantContext, id: string, changes: UpdateAdPlacement): Promise<void> {
    const { tenantId } = context;
    const change = this.db.$transaction(async (tx) => {
      const { count } = await tx.adPlacement.updateMany({ where: { tenantId, id }, data: changes });
      if (count === 0) throw notFound();
      await this.audit.record(tx, context, {
        action: 'ad_placement.updated',
        resourceType: 'ad_placement',
        resourceId: id,
        metadata: { fields: Object.keys(changes) },
      });
    });
    await change.catch(refuseDuplicate);
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM ad_placements
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      if (rows.length === 0) throw notFound();
      const bookings = await tx.adBooking.count({ where: { tenantId, placementId: id } });
      const usedIn = await playlistsWith(tx, tenantId, [id]);
      if (bookings > 0 || usedIn(id).length > 0) {
        throw new ConflictException('This place is still in a playlist or booking.');
      }
      await tx.adPlacement.delete({ where: { tenantId_id: { tenantId, id } } });
      await this.audit.record(tx, context, {
        action: 'ad_placement.deleted',
        resourceType: 'ad_placement',
        resourceId: id,
      });
    });
  }
}

/** The playlists that hold these places, in the draft or in what screens show now. */
async function playlistsWith(db: Database, tenantId: string, ids: string[]) {
  const rows = await db.playlist.findMany({
    where: {
      tenantId,
      OR: [
        { items: { some: { placementId: { in: ids } } } },
        { published: { placementIds: { hasSome: ids } } },
      ],
    },
    select: {
      ...NAME,
      items: { where: { placementId: { not: null } }, select: { placementId: true } },
      published: { select: { placementIds: true } },
    },
    orderBy: { name: 'asc' },
  });
  return (id: string) =>
    rows
      .filter(
        ({ items, published }) =>
          items.some(({ placementId }) => placementId === id) ||
          published?.placementIds.includes(id),
      )
      .map(({ id, name }) => ({ id, name }));
}

/** Checks that these places exist, and keeps them from being deleted until this transaction ends. */
export async function requirePlacements(
  tx: Database,
  tenantId: string,
  ids: string[],
): Promise<void> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return;
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM ad_placements
    WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${wanted}::uuid[]) ORDER BY id FOR SHARE`;
  if (rows.length < wanted.length) {
    throw new BadRequestException('Some of these places for advertisements do not exist.');
  }
}

function refuseDuplicate(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new ConflictException('There is already a place with this name.');
  }
  throw error;
}

function notFound(): NotFoundException {
  return new NotFoundException('This place for advertisements does not exist.');
}
