import {
  type Allergen,
  type Catalog,
  type Discount,
  type Price,
  PRODUCTS_NOT_PUBLISHED,
  type Product,
  type Promotion,
  type PublishedCatalog,
  publishedCatalogSchema,
} from '@dsignos/contracts';
import type { Database, Prisma } from '@dsignos/database';
import { CodedException } from '@dsignos/server-kit';
import { BadRequestException, HttpStatus } from '@nestjs/common';
import { MEDIA_FILES } from '../media/media.service.js';

const BY_POSITION = { orderBy: [{ position: 'asc' }, { id: 'asc' }] } satisfies {
  orderBy: Prisma.ProductOrderByWithRelationInput[];
};

export const WITH_TARGETS = {
  // In a fixed order, to compare the draft with what is published.
  targets: {
    select: { categoryId: true, productId: true },
    orderBy: [{ categoryId: 'asc' }, { productId: 'asc' }],
  },
} satisfies Prisma.PromotionInclude;

/** Without the address of the photo, which a screen does not need. */
type StoredProduct = Omit<Product, 'photo'> & {
  photo: Prisma.MediaAssetGetPayload<{ include: typeof MEDIA_FILES }> | null;
};
export type StoredCatalog = Pick<Catalog, 'promotions'> & {
  categories: (Omit<Catalog['categories'][number], 'products'> & { products: StoredProduct[] })[];
};

/** The draft. */
export async function loadCatalog(db: Database, tenantId: string): Promise<StoredCatalog> {
  const categories = await db.productCategory.findMany({
    where: { tenantId },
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

/** The draft as it would be stored for screens. */
export const toPublished = ({ categories, promotions }: StoredCatalog): PublishedCatalog => ({
  categories: categories.map(({ products, ...category }) => ({
    ...category,
    products: products.map((it) => ({ ...it, photo: it.photo && { id: it.photo.id } })),
  })),
  promotions,
});

/** What screens show. Nothing while it was never published. */
export async function loadPublishedCatalog(
  db: Database,
  tenantId: string,
): Promise<PublishedCatalog> {
  const row = await db.publishedCatalog.findUnique({ where: { tenantId } });
  return row ? publishedCatalogSchema.parse(row.content) : { categories: [], promotions: [] };
}

/** A menu on a screen would leave out what is not there. */
export async function requirePublishedCategories(
  tx: Database,
  tenantId: string,
  ids: string[],
): Promise<void> {
  const { categories } = await loadPublishedCatalog(tx, tenantId);
  if (ids.some((id) => !categories.some((it) => it.id === id))) {
    throw new CodedException(
      PRODUCTS_NOT_PUBLISHED,
      'Publish the products first.',
      HttpStatus.CONFLICT,
    );
  }
}

/** Somebody who sells the last portion does not wait for the rest of the draft. */
export async function publishSoldOut(tx: Database, tenantId: string): Promise<void> {
  const { categories, promotions } = await loadPublishedCatalog(tx, tenantId);
  const rows = await tx.product.findMany({
    where: { tenantId },
    select: { id: true, soldOut: true },
  });
  const now = new Map(rows.map(({ id, soldOut }) => [id, soldOut]));
  const content = {
    promotions,
    categories: categories.map((category) => ({
      ...category,
      // One that the draft no longer has stays as it was.
      products: category.products.map((it) => ({ ...it, soldOut: now.get(it.id) ?? it.soldOut })),
    })),
  };
  await tx.publishedCatalog.updateMany({ where: { tenantId }, data: { content } });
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
