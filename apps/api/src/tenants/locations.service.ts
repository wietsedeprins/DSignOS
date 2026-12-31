import {
  type CreateLocation,
  type Location,
  nightHoursSchema,
  openingHoursSchema,
  type Page,
  type PageQuery,
  type UpdateLocation,
} from '@dsignos/contracts';
import { Prisma, type PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE, isForeignKeyViolation } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { toPage } from '../validation.js';

@Injectable()
export class LocationsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<Location>> {
    const rows = await this.db.location.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return toPage(rows, limit, (row) => row.id, toLocation);
  }

  async get(tenantId: string, id: string): Promise<Location> {
    const row = await this.db.location.findUnique({ where: { tenantId_id: { tenantId, id } } });
    if (!row) throw notFound();
    return toLocation(row);
  }

  async create(context: TenantContext, input: CreateLocation): Promise<Location> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      const row = await tx.location.create({
        data: { ...input, timezone: input.timezone ?? tenant.defaultTimezone, tenantId },
      });
      await this.audit.record(tx, context, {
        action: 'location.created',
        resourceType: 'location',
        resourceId: row.id,
      });
      return toLocation(row);
    });
  }

  async update(context: TenantContext, id: string, data: UpdateLocation): Promise<Location> {
    const { openingHours, downloadHours, ...rest } = data;
    return this.db.$transaction(async (tx) => {
      const [row] = await tx.location.updateManyAndReturn({
        where: { tenantId: context.tenantId, id },
        data: {
          ...rest,
          ...(openingHours !== undefined && { openingHours: openingHours ?? Prisma.DbNull }),
          ...(downloadHours !== undefined && { downloadHours: downloadHours ?? Prisma.DbNull }),
        },
      });
      if (!row) throw notFound();
      await this.audit.record(tx, context, {
        action: 'location.updated',
        resourceType: 'location',
        resourceId: id,
        metadata: { fields: Object.keys(data) },
      });
      return toLocation(row);
    });
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const removal = this.db.$transaction(async (tx) => {
      const { count } = await tx.location.deleteMany({ where: { tenantId: context.tenantId, id } });
      if (count === 0) throw notFound();
      await this.audit.record(tx, context, {
        action: 'location.deleted',
        resourceType: 'location',
        resourceId: id,
      });
    });
    await removal.catch((error: unknown) => {
      if (!isForeignKeyViolation(error)) throw error;
      throw new ConflictException('This location still has players.');
    });
  }
}

/** Also the answer for a location of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This location does not exist.');
}

function toLocation(row: Prisma.LocationGetPayload<object>): Location {
  return {
    id: row.id,
    name: row.name,
    address: row.address as Location['address'],
    timezone: row.timezone,
    locationType: row.locationType as Location['locationType'],
    openingHours: openingHoursSchema.nullable().parse(row.openingHours),
    downloadHours: nightHoursSchema.nullable().parse(row.downloadHours),
    restartAt: row.restartAt,
    createdAt: row.createdAt.toISOString(),
  };
}
