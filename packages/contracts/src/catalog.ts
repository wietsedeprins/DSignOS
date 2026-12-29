import { z } from 'zod';
import { idSchema, nameSchema } from './common.js';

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

export const saveProductSchema = z.strictObject({ categoryId: idSchema, ...productFields });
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

const clockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 17:00');
const dateSchema = z.iso.date();

/** When a promotion runs. The clock of the screen decides, so it also works offline. */
const promotionHours = {
  /** 1 is Monday and 7 is Sunday. */
  weekdays: z
    .array(z.number().int().min(1).max(7))
    .min(1)
    .max(7)
    .transform((days) => [...new Set(days)].sort()),
  startTime: clockSchema,
  /** Not later than the start means: on the next day. So 00:00 to 00:00 is a whole day. */
  endTime: clockSchema,
  /** The first and the last date on which it may start, or null for no limit. */
  firstDate: dateSchema.nullable(),
  lastDate: dateSchema.nullable(),
};

export const savePromotionSchema = z
  .strictObject({
    /** On the screen, beside the price. */
    name: z.string().trim().min(1).max(40),
    discount: discountSchema,
    ...promotionHours,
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

const promotionOnScreenSchema = z.object({
  name: z.string(),
  discount: discountSchema,
  weekdays: z.array(z.number().int()),
  startTime: z.string(),
  endTime: z.string(),
  firstDate: z.string().nullable(),
  lastDate: z.string().nullable(),
});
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
});
export type Catalog = z.infer<typeof catalogSchema>;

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

/** What a menu app shows. It travels with the data of the other apps, apart from the manifest. */
export const menuDataSchema = z.object({
  type: z.literal('menu'),
  categories: z.array(
    z.object({
      name: z.string(),
      products: z.array(
        productSchema.omit({ id: true }).extend({
          /** Which of `promotions` can apply to it. */
          promotions: z.array(z.number().int().min(0)),
        }),
      ),
    }),
  ),
  promotions: z.array(promotionOnScreenSchema),
});
export type MenuData = z.infer<typeof menuDataSchema>;

/** These categories in this order. One that was deleted is skipped. */
export function menuOf({ categories, promotions }: Catalog, categoryIds: string[]): MenuData {
  const enabled = promotions.filter((promotion) => promotion.enabled);
  const used = categoryIds.flatMap((id) => categories.find((it) => it.id === id) ?? []);
  return {
    type: 'menu',
    categories: used.map(({ id: categoryId, name, products }) => ({
      name,
      products: products.map(({ id, ...product }) => ({
        ...product,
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
