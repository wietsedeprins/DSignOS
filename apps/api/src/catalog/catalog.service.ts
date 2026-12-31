import { isDeepStrictEqual } from 'node:util';
import {
  type Catalog,
  type ImportProducts,
  type ImportResult,
  type ImportRow,
  MAX_CATEGORIES,
  MAX_PRODUCTS,
  nameKey,
  publishedCatalogSchema,
  type SaveCategory,
  type SaveProduct,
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
import { requireMedia } from '../content/usage.js';
import type { TenantContext } from '../identity/access.js';
import { type MediaRow, MediaService } from '../media/media.service.js';
import {
  loadCatalog,
  lockCatalog,
  publishSoldOut,
  requireCategories,
  type StoredCatalog,
  toProduct,
  toPublished,
} from './catalog-rows.js';

/** Changing every product of the largest catalog takes a while. */
const IMPORT_LIMIT = { timeout: 30_000 };

/**
 * What a customer sells. All of it together is one draft, which screens show after publishing. Only
 * what is sold out applies at once.
 */
@Injectable()
export class CatalogService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  async get(tenantId: string): Promise<Catalog> {
    const draft = await loadCatalog(this.db, tenantId);
    const { categories, promotions } = draft;
    const published = await this.db.publishedCatalog.findUnique({ where: { tenantId } });
    const toPhoto = async (row: MediaRow | null) => {
      const { id, name, thumbnailUrl } = row ? await this.media.toMedia(row) : {};
      return id && name && thumbnailUrl ? { id, name, url: thumbnailUrl } : null;
    };
    return {
      categories: await Promise.all(
        categories.map(async ({ products, ...category }) => ({
          ...category,
          products: await Promise.all(
            products.map(async (it) => ({ ...it, photo: await toPhoto(it.photo) })),
          ),
        })),
      ),
      promotions,
      hasChanges: differs(draft, published),
      published: published && {
        version: published.version,
        publishedAt: published.publishedAt.toISOString(),
      },
    };
  }

  /** Screens with a menu get everything that is saved now. Without changes this does nothing. */
  async publish(context: TenantContext): Promise<void> {
    const { tenantId } = context;
    await this.change(tenantId, async (tx) => {
      const draft = await loadCatalog(tx, tenantId);
      const before = await tx.publishedCatalog.findUnique({ where: { tenantId } });
      if (!differs(draft, before)) return;
      const content = toPublished(draft);
      const photos = content.categories.flatMap(({ products }) =>
        products.flatMap(({ photo }) => photo?.id ?? []),
      );
      const version = (before?.version ?? 0) + 1;
      const data = { version, content, mediaIds: [...new Set(photos)], publishedAt: new Date() };
      await tx.publishedCatalog.upsert({
        where: { tenantId },
        create: { tenantId, ...data },
        update: data,
      });
      await this.audit.record(tx, context, {
        action: 'catalog.published',
        resourceType: 'catalog',
        metadata: { version },
      });
    });
  }

  // ---- Categories ----------------------------------------------------------------------------

  async createCategory(context: TenantContext, { name }: SaveCategory): Promise<{ id: string }> {
    const { tenantId } = context;
    return this.change(tenantId, async (tx) => {
      const id = await addCategory(tx, tenantId, name);
      await this.audit.record(tx, context, {
        action: 'category.created',
        resourceType: 'category',
        resourceId: id,
      });
      return { id };
    });
  }

  async renameCategory(context: TenantContext, id: string, { name }: SaveCategory): Promise<void> {
    const { tenantId } = context;
    await this.change(tenantId, async (tx) => {
      const { count } = await tx.productCategory.updateMany({
        where: { tenantId, id },
        data: { name, nameKey: nameKey(name) },
      });
      if (count === 0) throw noCategory();
      await this.audit.record(tx, context, {
        action: 'category.updated',
        resourceType: 'category',
        resourceId: id,
      });
    });
  }

  async removeCategory(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.change(tenantId, async (tx) => {
      // Makes a menu that is just being saved with this category finish first.
      const rows = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM product_categories
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      if (rows.length === 0) throw noCategory();
      if ((await tx.product.count({ where: { tenantId, categoryId: id } })) > 0) {
        throw new ConflictException('This category still has products.');
      }
      const menus = await tx.app.count({
        where: {
          ...{ tenantId, type: { in: ['menu', 'catalog'] } },
          OR: [
            { settings: { path: ['categoryIds'], array_contains: [id] } },
            { publishedSettings: { path: ['categoryIds'], array_contains: [id] } },
          ],
        },
      });
      if (menus > 0) throw new ConflictException('A menu still shows this category.');
      await tx.productCategory.delete({ where: { tenantId_id: { tenantId, id } } });
      await this.audit.record(tx, context, {
        action: 'category.deleted',
        resourceType: 'category',
        resourceId: id,
      });
    });
  }

  async orderCategories(context: TenantContext, ids: string[]): Promise<void> {
    const { tenantId } = context;
    await this.change(tenantId, async (tx) => {
      const rows = await tx.productCategory.findMany({ where: { tenantId }, select: { id: true } });
      requireSame(rows, ids);
      await tx.$executeRaw`
        UPDATE product_categories c SET position = o.position
        FROM unnest(${ids}::uuid[]) WITH ORDINALITY AS o(id, position)
        WHERE c.tenant_id = ${tenantId}::uuid AND c.id = o.id`;
      await this.audit.record(tx, context, {
        ...{ action: 'catalog.reordered', resourceType: 'catalog' },
      });
    });
  }

  async orderProducts(context: TenantContext, categoryId: string, ids: string[]): Promise<void> {
    const { tenantId } = context;
    await this.change(tenantId, async (tx) => {
      const category = await tx.productCategory.findUnique({
        where: { tenantId_id: { tenantId, id: categoryId } },
        select: { products: { select: { id: true } } },
      });
      if (!category) throw noCategory();
      requireSame(category.products, ids);
      await tx.$executeRaw`
        UPDATE products p SET position = o.position
        FROM unnest(${ids}::uuid[]) WITH ORDINALITY AS o(id, position)
        WHERE p.tenant_id = ${tenantId}::uuid AND p.id = o.id`;
      await this.audit.record(tx, context, {
        action: 'catalog.reordered',
        resourceType: 'category',
        resourceId: categoryId,
      });
    });
  }

  // ---- Products ------------------------------------------------------------------------------

  async createProduct(context: TenantContext, input: SaveProduct): Promise<{ id: string }> {
    const { tenantId } = context;
    return this.change(tenantId, async (tx) => {
      const { categoryId, photoId } = input;
      await requireCategories(tx, tenantId, [categoryId]);
      if (photoId) await requireMedia(tx, tenantId, [photoId], 'image');
      if ((await tx.product.count({ where: { tenantId } })) >= MAX_PRODUCTS) throw tooMany();
      const position = await nextPosition(tx, tenantId, categoryId);
      const { id } = await tx.product.create({
        data: { tenantId, categoryId, position, photoId, ...toColumns(input) },
      });
      await this.audit.record(tx, context, {
        action: 'product.created',
        resourceType: 'product',
        resourceId: id,
      });
      return { id };
    });
  }

  async updateProduct(context: TenantContext, id: string, input: SaveProduct): Promise<void> {
    const { tenantId } = context;
    await this.change(tenantId, async (tx) => {
      const key = { tenantId_id: { tenantId, id } };
      const before = await tx.product.findUnique({ where: key });
      if (!before) throw noProduct();
      const { categoryId, photoId } = input;
      await requireCategories(tx, tenantId, [categoryId]);
      if (photoId) await requireMedia(tx, tenantId, [photoId], 'image');
      const moves = categoryId !== before.categoryId;
      await tx.product.update({
        where: key,
        data: {
          ...{ ...toColumns(input), photoId },
          ...(moves && { categoryId, position: await nextPosition(tx, tenantId, categoryId) }),
        },
      });
      await this.audit.record(tx, context, {
        action: 'product.updated',
        resourceType: 'product',
        resourceId: id,
        // To find out afterwards who changed a price.
        metadata: isDeepStrictEqual(before.prices, input.prices)
          ? {}
          : { pricesBefore: before.prices, pricesAfter: input.prices },
      });
    });
  }

  async setSoldOut(context: TenantContext, id: string, soldOut: boolean): Promise<void> {
    const { tenantId } = context;
    await this.change(tenantId, async (tx) => {
      const { count } = await tx.product.updateMany({ where: { tenantId, id }, data: { soldOut } });
      if (count === 0) throw noProduct();
      await publishSoldOut(tx, tenantId);
      await this.audit.record(tx, context, {
        action: soldOut ? 'product.sold_out' : 'product.available',
        resourceType: 'product',
        resourceId: id,
      });
    });
  }

  async removeProduct(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.change(tenantId, async (tx) => {
      const { count } = await tx.product.deleteMany({ where: { tenantId, id } });
      if (count === 0) throw noProduct();
      await this.audit.record(tx, context, {
        action: 'product.deleted',
        resourceType: 'product',
        resourceId: id,
      });
    });
  }

  /** All rows or none. Products that are not in the file stay as they are. */
  async import(context: TenantContext, { rows }: ImportProducts): Promise<ImportResult> {
    const { tenantId } = context;
    return this.change(
      tenantId,
      async (tx) => {
        const categories = new Map(
          (await tx.productCategory.findMany({ where: { tenantId } })).map((row) => [
            row.nameKey,
            row.id,
          ]),
        );
        const keyOf = (categoryId: string, key: string) => `${categoryId}/${key}`;
        const known = await tx.product.findMany({ where: { tenantId } });
        const products = new Map(known.map((row) => [keyOf(row.categoryId, row.nameKey), row]));
        let position = Math.max(0, ...known.map((row) => row.position));
        const added: Parameters<typeof tx.product.createMany>[0] & { data: object[] } = {
          data: [],
        };
        const result = { created: 0, updated: 0, unchanged: 0 };

        for (const row of rows) {
          const key = nameKey(row.category);
          const categoryId = categories.get(key) ?? (await addCategory(tx, tenantId, row.category));
          categories.set(key, categoryId);
          const before = products.get(keyOf(categoryId, nameKey(row.name)));
          if (!before) {
            position++;
            const { soldOut = false } = row;
            added.data.push({ tenantId, categoryId, position, soldOut, ...toColumns(merge(row)) });
            result.created++;
            continue;
          }
          const old = toProduct(before);
          const { soldOut = old.soldOut } = row;
          const next = merge(row, old);
          if (isDeepStrictEqual({ ...old, ...next, soldOut }, old)) {
            result.unchanged++;
            continue;
          }
          await tx.product.update({
            where: { tenantId_id: { tenantId, id: before.id } },
            data: { soldOut, ...toColumns(next) },
          });
          result.updated++;
        }
        if (known.length + result.created > MAX_PRODUCTS) throw tooMany();
        await tx.product.createMany(added);
        await publishSoldOut(tx, tenantId);
        await this.audit.record(tx, context, {
          action: 'catalog.imported',
          resourceType: 'catalog',
          metadata: result,
        });
        return result;
      },
      IMPORT_LIMIT,
    );
  }

  private async change<T>(
    tenantId: string,
    work: (tx: Database) => Promise<T>,
    options?: { timeout: number },
  ): Promise<T> {
    const change = this.db.$transaction(async (tx) => {
      await lockCatalog(tx, tenantId);
      return work(tx);
    }, options);
    return change.catch((error: unknown) => {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException('This name is already there.');
    });
  }
}

/** Whether screens would change. Nothing at all does not have to be published. */
function differs(draft: StoredCatalog, published: { content: unknown } | null): boolean {
  const { categories, promotions } = draft;
  if (!published) return categories.length + promotions.length > 0;
  return !isDeepStrictEqual(toPublished(draft), publishedCatalogSchema.parse(published.content));
}

type Fields = Pick<SaveProduct, 'name' | 'description' | 'prices' | 'allergens'>;

const toColumns = ({ name, description, prices, allergens }: Fields) => ({
  ...{ name, nameKey: nameKey(name), description, prices },
  ...{ allergens: allergens ?? [], allergensKnown: allergens !== null },
});

/** What a row leaves out comes from the product as it was. */
const merge = (row: ImportRow, old?: Fields): Fields => ({
  name: row.name,
  description: row.description ?? old?.description ?? '',
  prices: row.prices ?? old?.prices ?? [],
  // Null is an answer too, so only a missing one falls back.
  allergens: row.allergens === undefined ? (old?.allergens ?? null) : row.allergens,
});

async function addCategory(tx: Database, tenantId: string, name: string): Promise<string> {
  const { _count, _max } = await tx.productCategory.aggregate({
    where: { tenantId },
    _count: true,
    _max: { position: true },
  });
  if (_count >= MAX_CATEGORIES) {
    throw new ConflictException(`There can be at most ${MAX_CATEGORIES} categories.`);
  }
  const position = (_max.position ?? 0) + 1;
  const { id } = await tx.productCategory.create({
    data: { tenantId, name, nameKey: nameKey(name), position },
  });
  return id;
}

async function nextPosition(tx: Database, tenantId: string, categoryId: string): Promise<number> {
  const { _max } = await tx.product.aggregate({
    where: { tenantId, categoryId },
    _max: { position: true },
  });
  return (_max.position ?? 0) + 1;
}

/** Somebody else can have added or deleted something in the meantime. */
function requireSame(rows: { id: string }[], ids: string[]): void {
  const wanted = new Set(ids);
  if (wanted.size !== ids.length) throw new BadRequestException('An id occurs twice.');
  if (rows.length !== ids.length || rows.some(({ id }) => !wanted.has(id))) {
    throw new ConflictException('The list has changed in the meantime.');
  }
}

const tooMany = () => new ConflictException(`There can be at most ${MAX_PRODUCTS} products.`);

/** Also the answers for what belongs to another tenant, so ids cannot be probed. */
const noCategory = () => new NotFoundException('This category does not exist.');
const noProduct = () => new NotFoundException('This product does not exist.');
