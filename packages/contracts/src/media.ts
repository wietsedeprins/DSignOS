import { z } from 'zod';
import { idSchema, nameSchema, pageQuerySchema } from './common.js';
import { usageSchema } from './content.js';
import { saveWhenSchema, whenSchema } from './when.js';

const MB = 1024 * 1024;

/** The only files that are accepted. The worker checks the contents, not the name or the claim. */
export const mediaMimeTypeSchema = z.enum(['image/jpeg', 'image/png', 'image/webp', 'video/mp4']);
export type MediaMimeType = z.infer<typeof mediaMimeTypeSchema>;

export const mediaKindSchema = z.enum(['image', 'video']);
export type MediaKind = z.infer<typeof mediaKindSchema>;

export const mediaKindOf = (type: MediaMimeType): MediaKind =>
  type === 'video/mp4' ? 'video' : 'image';

export const MAX_MEDIA_BYTES: Readonly<Record<MediaKind, number>> = {
  image: 25 * MB,
  video: 1024 * MB,
};
export const MAX_IMAGE_SIDE = 8192;
export const MAX_IMAGE_PIXELS = 50_000_000;
/** What a Raspberry Pi 5 plays reliably in the MVP. Standing video may be 1080 x 1920. */
export const MAX_VIDEO = { longSide: 1920, shortSide: 1080, framesPerSecond: 60, seconds: 3600 };

export const mediaStatusSchema = z.enum([
  /** The file is still on its way to storage. Left out of lists. */
  'uploading',
  /** The worker is checking the file. */
  'processing',
  'ready',
  /** The file cannot be used; `rejectionReason` says why. */
  'rejected',
  /** Something went wrong on our side, also after several attempts. Can be tried again. */
  'failed',
]);
export type MediaStatus = z.infer<typeof mediaStatusSchema>;

export const rejectionReasonSchema = z.enum([
  'unsupported_type',
  'damaged',
  'too_large',
  'image_dimensions',
  'video_codec',
  'video_dimensions',
  'video_frame_rate',
  'video_too_long',
  'malware',
  'duplicate',
]);
export type RejectionReason = z.infer<typeof rejectionReasonSchema>;

/** `not_scanned` means that no virus scanner was configured, not that the file is safe. */
export const scanResultSchema = z.enum(['clean', 'not_scanned']);
export type ScanResult = z.infer<typeof scanResultSchema>;

export const tagSchema = z.string().trim().toLowerCase().min(1).max(40);
export const saveTagsSchema = z
  .array(tagSchema)
  .max(20)
  .transform((tags) => [...new Set(tags)].sort());

export const mediaSchema = z.object({
  id: idSchema,
  name: z.string(),
  tags: z.array(z.string()),
  status: mediaStatusSchema,
  kind: mediaKindSchema,
  mimeType: mediaMimeTypeSchema,
  sizeBytes: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  /** Null for an image. */
  durationMs: z.number().int().nullable(),
  rejectionReason: rejectionReasonSchema.nullable(),
  /** With reason `duplicate`: the media that already holds this file. It can be gone by now. */
  duplicateOfId: idSchema.nullable(),
  archivedAt: z.iso.datetime().nullable(),
  /** When screens may show it, wherever it is used. Null for always. It does not limit bookings. */
  when: whenSchema.nullable(),
  /** A signed address that works for a short time. */
  thumbnailUrl: z.url().nullable(),
  createdAt: z.iso.datetime(),
});
export type Media = z.infer<typeof mediaSchema>;

export const mediaDetailSchema = mediaSchema.extend({
  sha256: z.string().nullable(),
  scanResult: scanResultSchema.nullable(),
  /** Signed addresses of the original: to show it, and to save it under its own name. */
  previewUrl: z.url().nullable(),
  downloadUrl: z.url().nullable(),
  /** The playlists and layouts that show it. It cannot be deleted while there are any. */
  usedIn: z.array(usageSchema),
});
export type MediaDetail = z.infer<typeof mediaDetailSchema>;

export const createMediaSchema = z
  .strictObject({
    name: nameSchema,
    mimeType: mediaMimeTypeSchema,
    sizeBytes: z.number().int().min(1),
  })
  .refine(({ mimeType, sizeBytes }) => sizeBytes <= MAX_MEDIA_BYTES[mediaKindOf(mimeType)], {
    path: ['sizeBytes'],
    message: 'This file is too large',
  });
export type CreateMedia = z.infer<typeof createMediaSchema>;

/** The code in the error envelope when the storage of the customer is full. */
export const STORAGE_FULL = 'STORAGE_FULL';

/** Send the file with exactly these headers. Storage refuses another size or type. */
export const mediaUploadSchema = z.object({
  media: mediaSchema,
  upload: z.object({
    url: z.url(),
    method: z.literal('PUT'),
    headers: z.record(z.string(), z.string()),
    expiresAt: z.iso.datetime(),
  }),
});
export type MediaUpload = z.infer<typeof mediaUploadSchema>;

export const updateMediaSchema = z
  .strictObject({
    name: nameSchema,
    tags: saveTagsSchema,
    archived: z.boolean(),
    when: saveWhenSchema,
  })
  .partial();
export type UpdateMedia = z.infer<typeof updateMediaSchema>;

export const mediaQuerySchema = pageQuerySchema.extend({
  /** Part of the name. */
  search: z.string().trim().max(120).optional(),
  tag: tagSchema.optional(),
  kind: mediaKindSchema.optional(),
  /** Archived media is listed separately. */
  archived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});
export type MediaQuery = z.infer<typeof mediaQuerySchema>;

export const mediaTagsSchema = z.array(z.string());
