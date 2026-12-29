import type {
  Advertiser,
  AdvertiserStatus,
  CreateAdvertiser,
  JudgeAdvertiser,
  Page,
  PageQuery,
  UpdateAdvertiser,
} from '@dsignos/contracts';
import type { Prisma, PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE, isUniqueViolation } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { toPage } from '../validation.js';

const WITH_COUNT = { _count: { select: { campaigns: true } } } satisfies Prisma.AdvertiserInclude;

@Injectable()
export class AdvertisersService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<Advertiser>> {
    const rows = await this.db.advertiser.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
      include: WITH_COUNT,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return toPage(rows, limit, (row) => row.id, toAdvertiser);
  }

  /** Somebody who may approve advertisers does that by adding one. */
  async create(context: TenantContext, input: CreateAdvertiser): Promise<Advertiser> {
    const { tenantId, permissions } = context;
    const status = permissions.includes('ads:approve') ? 'approved' : 'pending';
    const creation = this.db.$transaction(async (tx) => {
      const row = await tx.advertiser.create({
        data: { ...input, tenantId, status },
        include: WITH_COUNT,
      });
      await this.audit.record(tx, context, {
        action: 'advertiser.created',
        resourceType: 'advertiser',
        resourceId: row.id,
        metadata: { status },
      });
      return toAdvertiser(row);
    });
    return creation.catch(refuseDuplicate);
  }

  async update(context: TenantContext, id: string, changes: UpdateAdvertiser): Promise<void> {
    const change = this.change(context, id, changes, 'advertiser.updated', {
      fields: Object.keys(changes),
    });
    await change.catch(refuseDuplicate);
  }

  /** Blocking stops all campaigns of this advertiser, until it is approved again. */
  async judge(context: TenantContext, id: string, { status }: JudgeAdvertiser): Promise<void> {
    await this.change(context, id, { status }, `advertiser.${status}`);
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM advertisers
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      if (rows.length === 0) throw notFound();
      if ((await tx.adCampaign.count({ where: { tenantId, advertiserId: id } })) > 0) {
        throw new ConflictException('This advertiser still has campaigns.');
      }
      await tx.advertiser.delete({ where: { tenantId_id: { tenantId, id } } });
      await this.audit.record(tx, context, {
        action: 'advertiser.deleted',
        resourceType: 'advertiser',
        resourceId: id,
      });
    });
  }

  private change(
    context: TenantContext,
    id: string,
    data: UpdateAdvertiser | { status: string },
    action: 'advertiser.updated' | 'advertiser.approved' | 'advertiser.blocked',
    metadata: Prisma.InputJsonObject = {},
  ): Promise<void> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      const { count } = await tx.advertiser.updateMany({ where: { tenantId, id }, data });
      if (count === 0) throw notFound();
      const event = { action, resourceType: 'advertiser', resourceId: id, metadata };
      await this.audit.record(tx, context, event);
    });
  }
}

function toAdvertiser(
  row: Prisma.AdvertiserGetPayload<{ include: typeof WITH_COUNT }>,
): Advertiser {
  const { id, name, vatNumber, contactEmail } = row;
  return {
    ...{ id, name, vatNumber, contactEmail },
    status: row.status as AdvertiserStatus,
    campaignCount: row._count.campaigns,
  };
}

function refuseDuplicate(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new ConflictException('There is already an advertiser with this name.');
  }
  throw error;
}

function notFound(): NotFoundException {
  return new NotFoundException('This advertiser does not exist.');
}
