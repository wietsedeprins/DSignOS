import { z } from 'zod';
import { idSchema } from './common.js';

/** What can be planned on a screen. */
export const contentTypeSchema = z.enum(['playlist', 'layout']);
export type ContentType = z.infer<typeof contentTypeSchema>;

export const contentRefSchema = z.strictObject({ type: contentTypeSchema, id: idSchema });
export type ContentRef = z.infer<typeof contentRefSchema>;

export const namedContentSchema = z.object({
  type: contentTypeSchema,
  id: idSchema,
  name: z.string(),
});
export type NamedContent = z.infer<typeof namedContentSchema>;

/** Something that refers to content or media, and so keeps it from being deleted. */
export const usageSchema = z.object({
  /**
   * default: it plays when nothing is planned. That has no name of its own. player: this screen was
   * put back to an earlier version that shows it. campaign: it is an advertisement.
   * brand: it is the logo or a font of the house style. app: it is in its music or
   * pictures. product: it is its photo. trigger: a button or sensor shows it.
   */
  type: z.enum([
    'playlist',
    'layout',
    'schedule',
    'default',
    'player',
    'campaign',
    'brand',
    'app',
    'product',
    'trigger',
  ]),
  id: idSchema,
  name: z.string().nullable(),
});
export type Usage = z.infer<typeof usageSchema>;

/** Error codes: something in what is published was never published itself. */
export const APPS_NOT_PUBLISHED = 'APPS_NOT_PUBLISHED';
export const PRODUCTS_NOT_PUBLISHED = 'PRODUCTS_NOT_PUBLISHED';

/** The published state of a playlist, a layout, an app or all products. A screen only ever shows this, never a draft. */
export const publicationSchema = z.object({
  /** Null while it was never published. */
  published: z.object({ version: z.number().int(), publishedAt: z.iso.datetime() }).nullable(),
  /** The draft differs from what screens show. */
  hasChanges: z.boolean(),
});
export type Publication = z.infer<typeof publicationSchema>;
