import { MAX_PROMOTIONS, type SavePromotion } from '@dsignos/contracts';
import type { Database, PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { lockCatalog, requireCategories, requireProducts } from './catalog-rows.js';

/** Happy hours and other offers. Screens apply them by themselves, by their own clock. */
@Injectable()
export class PromotionsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async create(context: TenantContext, input: SavePromotion): Promise<{ id: string }> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      await lockCatalog(tx, tenantId);
      if ((await tx.promotion.count({ where: { tenantId } })) >= MAX_PROMOTIONS) {
        throw new ConflictException(`There can be at most ${MAX_PROMOTIONS} promotions.`);
      }
      const { id } = await tx.promotion.create({ data: { tenantId, ...toColumns(input) } });
      await saveTargets(tx, tenantId, id, input);
      await this.audit.record(tx, context, {
        action: 'promotion.created',
        resourceType: 'promotion',
        resourceId: id,
      });
      return { id };
    });
  }

  async update(context: TenantContext, id: string, input: SavePromotion): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      await lockCatalog(tx, tenantId);
      const { count } = await tx.promotion.updateMany({
        where: { tenantId, id },
        data: toColumns(input),
      });
      if (count === 0) throw notFound();
      await tx.promotionTarget.deleteMany({ where: { tenantId, promotionId: id } });
      await saveTargets(tx, tenantId, id, input);
      await this.audit.record(tx, context, {
        action: 'promotion.updated',
        resourceType: 'promotion',
        resourceId: id,
        metadata: { enabled: input.enabled },
      });
    });
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.promotion.deleteMany({ where: { tenantId, id } });
      if (count === 0) throw notFound();
      await this.audit.record(tx, context, {
        action: 'promotion.deleted',
        resourceType: 'promotion',
        resourceId: id,
      });
    });
  }
}

const toDate = (date: string | null) => date && new Date(`${date}T00:00Z`);

function toColumns(input: SavePromotion) {
  const { name, discount, weekdays, startTime, endTime, firstDate, lastDate, enabled } = input;
  return {
    ...{ name, discount, weekdays, startTime, endTime, enabled },
    ...{ firstDate: toDate(firstDate), lastDate: toDate(lastDate) },
  };
}

async function saveTargets(
  tx: Database,
  tenantId: string,
  promotionId: string,
  { categoryIds, productIds }: SavePromotion,
): Promise<void> {
  await requireCategories(tx, tenantId, categoryIds);
  await requireProducts(tx, tenantId, productIds);
  await tx.promotionTarget.createMany({
    data: [
      ...[...new Set(categoryIds)].map((categoryId) => ({ tenantId, promotionId, categoryId })),
      ...[...new Set(productIds)].map((productId) => ({ tenantId, promotionId, productId })),
    ],
  });
}

/** Also the answer for a promotion of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This promotion does not exist.');
}
