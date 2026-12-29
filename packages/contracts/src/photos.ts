import { z } from 'zod';
import { idSchema } from './common.js';

/** The code in the error envelope when this server has no key for the photo library. */
export const PHOTOS_OFF = 'PHOTOS_OFF';

/** A free photo of Pexels. */
export const photoSchema = z.object({
  id: z.number().int().positive(),
  description: z.string(),
  photographer: z.string(),
  /** Its page at Pexels. */
  url: z.url(),
  thumbnailUrl: z.url(),
  width: z.number().int(),
  height: z.number().int(),
});
export type Photo = z.infer<typeof photoSchema>;

export const photoQuerySchema = z.object({
  search: z.string().trim().min(2).max(100),
  orientation: z.enum(['landscape', 'portrait', 'square']).optional(),
  page: z.coerce.number().int().min(1).max(100).default(1),
});
export type PhotoQuery = z.infer<typeof photoQuerySchema>;

export const photoPageSchema = z.object({ photos: z.array(photoSchema), hasMore: z.boolean() });
export type PhotoPage = z.infer<typeof photoPageSchema>;

/** Copies a photo to the media library, where it is checked like any other file. */
export const importPhotoSchema = z.strictObject({
  id: z.number().int().positive(),
  folderId: idSchema.nullable().default(null),
});
export type ImportPhoto = z.input<typeof importPhotoSchema>;
