import {
  type Allergen,
  type Catalog,
  type Discount,
  type Price,
  type Product,
  type Promotion,
} from '@dsignos/contracts';
import type { Database, Prisma } from '@dsignos/database';
import { BadRequestException } from '@nestjs/common';
import { MEDIA_FILES } from '../media/media.service.js';

const BY_POSITION = { orderBy: [{ position: 'asc' }, { id: 'asc' }] } satisfies {
  orderBy: Prisma.ProductOrderByWithRelationInput[];
};

export const WITH_TARGETS = {
  targets: { select: { categoryId: true, productId: true } },
} satisfies Prisma.PromotionInclude;

/** Without the address of the photo, which a screen does not need. */
type StoredProduct = Omit<Product, 'photo'> & {
  photo: Prisma.MediaAssetGetPayload<{ include: typeof MEDIA_FILES }> | null;
};
export type StoredCatalog = Pick<Catalog, 'promotions'> & {
  categories: (Omit<Catalog['categories'][number], 'products'> & { products: StoredProduct[] })[];
};

/** All of it, or only these categories, for a screen. */
export async function loadCatalog(
  db: Database,
  tenantId: string,
  categoryIds?: string[],
): Promise<StoredCatalog> {
  const categories = await db.productCategory.findMany({
    where: { tenantId, ...(categoryIds && { id: { in: categoryIds } }) },
    include: { products: { include: { photo: { include: MEDIA_FILES } }, ...BY_POSITION } },
    ...BY_POSITION,
  });
  const promotions = await db.promotion.findMany({
    where: { tenantId },
    include: WITH_TARGETS,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return {
    categories: categories.map(({ id, name, products }) => ({
      ...{ id, name, products: products.map((row) => ({ ...toProduct(row), photo: row.photo })) },
    })),
    promotions: promotions.map(toPromotion),
  };
}

export function toProduct(row: Prisma.ProductGetPayload<object>): Omit<Product, 'photo'> {
  const { id, name, description, prices, allergens, allergensKnown, soldOut } = row;
  return {
    ...{ id, name, description, soldOut },
    prices: prices as unknown as Price[],
    allergens: allergensKnown ? (allergens as Allergen[]) : null,
  };
}

const dateOf = (date: Date | null) => date && date.toISOString().slice(0, 10);

export function toPromotion(
  row: Prisma.PromotionGetPayload<{ include: typeof WITH_TARGETS }>,
): Promotion {
  const { id, name, discount, weekdays, startTime, endTime, enabled, targets } = row;
  return {
    ...{ id, name, weekdays, startTime, endTime, enabled },
    discount: discount as Discount,
    firstDate: dateOf(row.firstDate),
    lastDate: dateOf(row.lastDate),
    categoryIds: targets.flatMap(({ categoryId }) => categoryId ?? []),
    productIds: targets.flatMap(({ productId }) => productId ?? []),
  };
}

/** Checks that these exist, and keeps them from being deleted until this transaction ends. */
export async function requireCategories(
  tx: Database,
  tenantId: string,
  ids: string[],
): Promise<void> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return;
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM product_categories
    WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${wanted}::uuid[]) ORDER BY id FOR SHARE`;
  if (rows.length < wanted.length) {
    throw new BadRequestException('Some of these categories do not exist.');
  }
}

export async function requireProducts(
  tx: Database,
  tenantId: string,
  ids: string[],
): Promise<void> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return;
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM products
    WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${wanted}::uuid[]) ORDER BY id FOR SHARE`;
  if (rows.length < wanted.length) {
    throw new BadRequestException('Some of these products do not exist.');
  }
}

/** Makes people who change the catalog of one customer at the same moment wait for each other. */
export async function lockCatalog(tx: Database, tenantId: string): Promise<void> {
  // Not FOR UPDATE, which would also hold up every new row that refers to this tenant.
  await tx.$queryRaw`SELECT 1 FROM tenants WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
}
