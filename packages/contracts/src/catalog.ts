import { z } from 'zod';
import { idSchema, nameSchema } from './common.js';
import { publicationSchema } from './content.js';
import { hoursFields, whenSchema } from './when.js';

/** What a customer sells, entered once and shown by every menu app that has its category. */
export const MAX_CATEGORIES = 50;
export const MAX_PRODUCTS = 500;
export const MAX_PROMOTIONS = 50;
export const MAX_PRICES = 4;

/** The fourteen that EU law names (Regulation 1169/2011, annex II). */
export const allergenSchema = z.enum([
  'gluten',
  'crustaceans',
  'eggs',
  'fish',
  'peanuts',
  'soy',
  'milk',
  'nuts',
  'celery',
  'mustard',
  'sesame',
  'sulphites',
  'lupin',
  'molluscs',
]);
export type Allergen = z.infer<typeof allergenSchema>;

/** In cents of a euro, with VAT, because that is what a consumer must see. */
export const priceCentsSchema = z.number().int().min(0).max(9_999_999);

const priceSchema = z.strictObject({
  /** Tells several prices apart, such as `25 cl` and `50 cl`. */
  label: z.string().trim().max(30),
  cents: priceCentsSchema,
});
export type Price = z.infer<typeof priceSchema>;

const productFields = {
  name: nameSchema,
  description: z.string().trim().max(300),
  /** Empty for something without a price of its own, such as the soup in a menu. */
  prices: z
    .array(priceSchema)
    .max(MAX_PRICES)
    .refine(
      (prices) => prices.length < 2 || prices.every(({ label }) => label !== ''),
      'Several prices each need a label',
    ),
  /** Null: nobody filled it in. That is not the same as an empty list, which means none. */
  allergens: z
    .array(allergenSchema)
    .max(allergenSchema.options.length)
    .transform((chosen) => allergenSchema.options.filter((it) => chosen.includes(it)))
    .nullable(),
};

export const saveProductSchema = z.strictObject({
  categoryId: idSchema,
  ...productFields,
  /** An uploaded picture, for a catalogue. Null for none, and left out to keep what it has. */
  photoId: idSchema.nullable().optional(),
});
export type SaveProduct = z.infer<typeof saveProductSchema>;

export const soldOutSchema = z.strictObject({ soldOut: z.boolean() });
export type SoldOut = z.infer<typeof soldOutSchema>;

export const productSchema = z.object({
  id: idSchema,
  name: z.string(),
  description: z.string(),
  prices: z.array(z.object({ label: z.string(), cents: z.number().int() })),
  allergens: z.array(allergenSchema).nullable(),
  soldOut: z.boolean(),
  photo: z.object({ id: idSchema, name: z.string(), url: z.url() }).nullable(),
});
export type Product = z.infer<typeof productSchema>;

export const saveCategorySchema = z.strictObject({ name: nameSchema });
export type SaveCategory = z.infer<typeof saveCategorySchema>;

export const categorySchema = z.object({
  id: idSchema,
  name: z.string(),
  /** In the order of the menu. */
  products: z.array(productSchema),
});
export type Category = z.infer<typeof categorySchema>;

/** All ids, in the new order. */
export const orderSchema = z.strictObject({ ids: z.array(idSchema).max(MAX_PRODUCTS) });
export type Order = z.infer<typeof orderSchema>;

// ---- Promotions -------------------------------------------------------------------------------

export const discountSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('percent'), percent: z.number().int().min(1).max(100) }),
  z.object({ type: z.literal('amount'), cents: priceCentsSchema.min(1) }),
  /** This price instead of the normal one, but never a higher one. */
  z.object({ type: z.literal('price'), cents: priceCentsSchema }),
  /** Only its name on the screen, such as `1 + 1 gratis`. */
  z.object({ type: z.literal('none') }),
]);
export type Discount = z.infer<typeof discountSchema>;

export const savePromotionSchema = z
  .strictObject({
    /** On the screen, beside the price. */
    name: z.string().trim().min(1).max(40),
    discount: discountSchema,
    /** When it runs, by the clock of the screen. */
    ...hoursFields,
    enabled: z.boolean(),
    /** Everything in these categories, and these products. */
    categoryIds: z.array(idSchema).max(MAX_CATEGORIES),
    productIds: z.array(idSchema).max(MAX_PRODUCTS),
  })
  .superRefine(({ firstDate, lastDate, categoryIds, productIds }, context) => {
    const problem = (path: string, message: string) =>
      context.addIssue({ code: 'custom', path: [path], message });
    if (firstDate !== null && lastDate !== null && lastDate < firstDate) {
      problem('lastDate', 'The last date is before the first');
    }
    if (categoryIds.length + productIds.length === 0) {
      problem('categoryIds', 'Choose a category or a product');
    }
  });
export type SavePromotion = z.infer<typeof savePromotionSchema>;

const promotionOnScreenSchema = whenSchema.extend({ name: z.string(), discount: discountSchema });
export type PromotionOnScreen = z.infer<typeof promotionOnScreenSchema>;

export const promotionSchema = promotionOnScreenSchema.extend({
  id: idSchema,
  enabled: z.boolean(),
  categoryIds: z.array(idSchema),
  productIds: z.array(idSchema),
});
export type Promotion = z.infer<typeof promotionSchema>;

/** Everything at once: the dashboard needs all of it, and the number of products is limited. */
export const catalogSchema = z.object({
  categories: z.array(categorySchema),
  promotions: z.array(promotionSchema),
  /** The rest is the draft, except for what is sold out: screens show that at once. */
  ...publicationSchema.shape,
});
export type Catalog = z.infer<typeof catalogSchema>;

/** What screens show, as it is stored when somebody publishes. */
export const publishedCatalogSchema = z.object({
  categories: z.array(
    categorySchema.extend({
      products: z.array(
        productSchema.extend({
          photo: productSchema.shape.photo.unwrap().pick({ id: true }).nullable(),
        }),
      ),
    }),
  ),
  promotions: z.array(promotionSchema),
});
export type PublishedCatalog = z.infer<typeof publishedCatalogSchema>;

// ---- Import -----------------------------------------------------------------------------------

/**
 * One line of a spreadsheet. A product with this name in this category is changed, and otherwise it
 * is added. What is left out stays as it is. Nothing is ever deleted.
 */
export const importRowSchema = z.strictObject({
  category: nameSchema,
  ...productFields,
  description: productFields.description.optional(),
  prices: productFields.prices.optional(),
  allergens: productFields.allergens.optional(),
  soldOut: z.boolean().optional(),
});
export type ImportRow = z.infer<typeof importRowSchema>;

/** How names are compared: nobody means two dishes by `Koffie` and `koffie `. */
export const nameKey = (name: string): string =>
  name.trim().replace(/\s+/g, ' ').normalize('NFC').toLowerCase();

export const importProductsSchema = z
  .strictObject({ rows: z.array(importRowSchema).min(1).max(MAX_PRODUCTS) })
  .refine(
    ({ rows }) =>
      new Set(rows.map(({ category, name }) => JSON.stringify([category, name].map(nameKey))))
        .size === rows.length,
    { path: ['rows'], message: 'A product occurs twice in the same category' },
  );
export type ImportProducts = z.infer<typeof importProductsSchema>;

export const importResultSchema = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int(),
});
export type ImportResult = z.infer<typeof importResultSchema>;

// ---- On a screen ------------------------------------------------------------------------------

const productOnScreenSchema = productSchema.omit({ id: true, photo: true }).extend({
  /** Which of `promotions` can apply to it. */
  promotions: z.array(z.number().int().min(0)),
});
export type ProductOnScreen = z.infer<typeof productOnScreenSchema>;

/** What a menu app shows. It travels with the data of the other apps, apart from the manifest. */
export const menuDataSchema = z.object({
  type: z.literal('menu'),
  categories: z.array(z.object({ name: z.string(), products: z.array(productOnScreenSchema) })),
  promotions: z.array(promotionOnScreenSchema),
});
export type MenuData = z.infer<typeof menuDataSchema>;

/** What a catalogue app shows. The photos themselves are files in the manifest. */
export const catalogDataSchema = z.object({
  type: z.literal('catalog'),
  categories: z.array(
    z.object({
      name: z.string(),
      products: z.array(productOnScreenSchema.extend({ photoId: idSchema.nullable() })),
    }),
  ),
  promotions: z.array(promotionOnScreenSchema),
});
export type CatalogData = z.infer<typeof catalogDataSchema>;

type ProductLike = Omit<Product, 'photo'> & { photo: { id: string } | null };
type CatalogLike = Pick<Catalog, 'promotions'> & {
  categories: { id: string; name: string; products: ProductLike[] }[];
};

/** These categories in this order. One that was deleted is skipped. */
export function catalogDataOf(
  { categories, promotions }: CatalogLike,
  categoryIds: string[],
): CatalogData {
  const enabled = promotions.filter((promotion) => promotion.enabled);
  const used = categoryIds.flatMap((id) => categories.find((it) => it.id === id) ?? []);
  return {
    type: 'catalog',
    categories: used.map(({ id: categoryId, name, products }) => ({
      name,
      products: products.map(({ id, photo, ...product }) => ({
        ...product,
        photoId: photo?.id ?? null,
        promotions: enabled.flatMap((it, index) =>
          it.categoryIds.includes(categoryId) || it.productIds.includes(id) ? [index] : [],
        ),
      })),
    })),
    promotions: enabled.map(
      ({ name, discount, weekdays, startTime, endTime, firstDate, lastDate }) => ({
        ...{ name, discount, weekdays, startTime, endTime, firstDate, lastDate },
      }),
    ),
  };
}

/** The same without photos. */
export function menuOf(catalog: CatalogLike, categoryIds: string[]): MenuData {
  const { categories, promotions } = catalogDataOf(catalog, categoryIds);
  return {
    type: 'menu',
    categories: categories.map(({ name, products }) => ({
      name,
      products: products.map(({ photoId: _, ...product }) => product),
    })),
    promotions,
  };
}
