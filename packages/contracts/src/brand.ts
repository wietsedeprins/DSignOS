import { z } from 'zod';
import { colorSchema, idSchema } from './common.js';
import { fontSchema } from './layouts.js';
import { mediaSchema } from './media.js';

/**
 * The house style of a customer. A layout takes over the values when it is made, so another style
 * later does not change what is on the screens.
 */
export const saveBrandSchema = z.strictObject({
  /** The most important one first. */
  colors: z
    .array(colorSchema)
    .max(8)
    .refine((colors) => new Set(colors).size === colors.length, {
      message: 'Each color can be there once',
    }),
  logoId: idSchema.nullable(),
  headingFont: fontSchema,
  bodyFont: fontSchema,
});
export type SaveBrand = z.infer<typeof saveBrandSchema>;

/** An uploaded font, ready to be used. */
export const customFontSchema = z.object({
  id: idSchema,
  name: z.string(),
  /** A signed address that works for a short time. */
  url: z.url(),
});
export type CustomFont = z.infer<typeof customFontSchema>;

export const brandSchema = saveBrandSchema.omit({ logoId: true }).extend({
  logo: mediaSchema.nullable(),
  /** All uploaded fonts, also those that the house style does not use. */
  fonts: z.array(customFontSchema),
});
export type Brand = z.infer<typeof brandSchema>;
