import { z } from 'zod';
import { idSchema, nameSchema, pageQuerySchema } from './common.js';
import { usageSchema } from './content.js';
import { saveWhenSchema, whenSchema } from './when.js';

const MB = 1024 * 1024;

/** What screens show. Everything else is converted to one of these after it was uploaded. */
export const mediaMimeTypeSchema = z.enum(['image/jpeg', 'image/png', 'image/webp', 'video/mp4']);
export type MediaMimeType = z.infer<typeof mediaMimeTypeSchema>;

export const fontMimeTypeSchema = z.enum(['font/woff2', 'font/woff', 'font/ttf', 'font/otf']);
export type FontMimeType = z.infer<typeof fontMimeTypeSchema>;

/** Every sound is converted to this. Players only hear it as background music. */
export const audioMimeTypeSchema = z.enum(['audio/mp4']);
export type AudioMimeType = z.infer<typeof audioMimeTypeSchema>;

/** Every accepted file, by kind, with its usual extensions. The worker checks the contents. */
const UPLOADS = {
  image: {
    'image/jpeg': ['jpg', 'jpeg'],
    'image/png': ['png'],
    'image/webp': ['webp'],
    'image/gif': ['gif'],
    'image/avif': ['avif'],
    'image/tiff': ['tif', 'tiff'],
    'image/svg+xml': ['svg'],
  },
  video: {
    'video/mp4': ['mp4', 'm4v'],
    'video/quicktime': ['mov'],
    'video/webm': ['webm'],
    'video/x-matroska': ['mkv'],
    'video/x-msvideo': ['avi'],
    'video/x-ms-wmv': ['wmv'],
    'video/mpeg': ['mpg', 'mpeg'],
  },
  audio: {
    'audio/mpeg': ['mp3'],
    'audio/mp4': ['m4a'],
    'audio/aac': ['aac'],
    'audio/wav': ['wav'],
    'audio/flac': ['flac'],
    'audio/ogg': ['ogg', 'oga', 'opus'],
  },
  document: {
    'application/pdf': ['pdf'],
    'application/msword': ['doc'],
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
    'application/vnd.ms-excel': ['xls'],
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
    'application/vnd.ms-powerpoint': ['ppt', 'pps'],
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
    'application/vnd.openxmlformats-officedocument.presentationml.slideshow': ['ppsx'],
    'application/vnd.oasis.opendocument.text': ['odt'],
    'application/vnd.oasis.opendocument.spreadsheet': ['ods'],
    'application/vnd.oasis.opendocument.presentation': ['odp'],
  },
  font: {
    'font/woff2': ['woff2'],
    'font/woff': ['woff'],
    'font/ttf': ['ttf'],
    'font/otf': ['otf'],
  },
} as const satisfies Record<string, Record<string, readonly string[]>>;

/** A document exists only until it was converted: then every page is an image. */
export const mediaKindSchema = z.enum(['image', 'video', 'audio', 'document', 'font']);
export type MediaKind = z.infer<typeof mediaKindSchema>;

type TypesOf<Kind extends MediaKind> = keyof (typeof UPLOADS)[Kind];
export type UploadMimeType = { [Kind in MediaKind]: TypesOf<Kind> }[MediaKind];

const typesOf = <Kind extends MediaKind>(kind: Kind) =>
  Object.keys(UPLOADS[kind]) as TypesOf<Kind>[];

export const uploadMimeTypeSchema = z.enum([
  ...typesOf('image'),
  ...typesOf('video'),
  ...typesOf('audio'),
  ...typesOf('document'),
  ...typesOf('font'),
]);

export const mediaKindOf = (type: UploadMimeType): MediaKind => {
  const kind = mediaKindSchema.options.find((it) => type in UPLOADS[it]);
  if (!kind) throw new Error('Unknown type of file');
  return kind;
};

const EXTENSIONS = new Map<string, UploadMimeType>(
  mediaKindSchema.options.flatMap((kind) =>
    Object.entries<readonly string[]>(UPLOADS[kind]).flatMap(([type, extensions]) =>
      [...extensions].map((it) => [it, type as UploadMimeType] as const),
    ),
  ),
);

/** By its name, because browsers do not know every type. */
export const uploadTypeOf = (fileName: string): UploadMimeType | undefined =>
  EXTENSIONS.get(/\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase() ?? '');

/** The usual one, to save a file under. */
export const extensionOf = (type: UploadMimeType): string =>
  [...EXTENSIONS].find(([, it]) => it === type)?.[0] ?? '';

/** For the `accept` attribute of a file input. */
export const acceptOf = (kinds: readonly MediaKind[]): string =>
  [...EXTENSIONS]
    .filter(([, type]) => kinds.includes(mediaKindOf(type)))
    .map(([extension]) => `.${extension}`)
    .join(',');

export const MAX_MEDIA_BYTES: Readonly<Record<MediaKind, number>> = {
  image: 25 * MB,
  video: 1024 * MB,
  audio: 200 * MB,
  document: 50 * MB,
  font: 5 * MB,
};
/** Each page becomes an image of its own. */
export const MAX_DOCUMENT_PAGES = 50;
export const MAX_FONTS = 20;
/** Enough for a mix of a whole evening. */
export const MAX_AUDIO_SECONDS = 4 * 3600;
export const MAX_IMAGE_SIDE = 8192;
export const MAX_IMAGE_PIXELS = 50_000_000;
/** What a Raspberry Pi 5 plays reliably. Other videos are converted to this. Standing video may be 1080 x 1920. */
export const MAX_VIDEO = { longSide: 1920, shortSide: 1080, framesPerSecond: 60, seconds: 3600 };

/** Larger pictures than this are not even converted: 8K. */
export const MAX_SOURCE_VIDEO_PIXELS = 7680 * 4320;

export const mediaStatusSchema = z.enum([
  /** The file is still on its way to storage. Left out of lists. */
  'uploading',
  /** The worker is checking the file, and converting it when that is needed. */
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
  'audio_too_long',
  'malware',
  'duplicate',
  /** Too large for the storage of the customer, once it was converted. */
  'storage_full',
  'too_many_pages',
  /** It needs a password. */
  'document_locked',
  /** This server cannot convert Office files. */
  'documents_off',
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

export const creditSchema = z.object({
  /** The photographer. */
  name: z.string(),
  /** The page of the photo. */
  url: z.url({ protocol: /^https$/ }),
});
export type Credit = z.infer<typeof creditSchema>;

export const mediaSchema = z.object({
  id: idSchema,
  name: z.string(),
  tags: z.array(z.string()),
  status: mediaStatusSchema,
  kind: mediaKindSchema,
  mimeType: uploadMimeTypeSchema,
  sizeBytes: z.number().int(),
  /** 0 for a font and for sound. */
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  /** Null for an image. */
  durationMs: z.number().int().nullable(),
  rejectionReason: rejectionReasonSchema.nullable(),
  /** With reason `duplicate`: the media that already holds this file. It can be gone by now. */
  duplicateOfId: idSchema.nullable(),
  archivedAt: z.iso.datetime().nullable(),
  /** Null when it is in no folder. */
  folderId: idSchema.nullable(),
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
  /** What was uploaded, when it had to be converted. */
  convertedFrom: uploadMimeTypeSchema.nullable(),
  /** Who made a photo from the free library. */
  credit: creditSchema.nullable(),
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
    mimeType: uploadMimeTypeSchema,
    sizeBytes: z.number().int().min(1),
    folderId: idSchema.nullable().default(null),
  })
  .refine(({ mimeType, sizeBytes }) => sizeBytes <= MAX_MEDIA_BYTES[mediaKindOf(mimeType)], {
    path: ['sizeBytes'],
    message: 'This file is too large',
  });
export type CreateMedia = z.input<typeof createMediaSchema>;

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
  /** `shown` for what a screen can show: images and videos. Without this, everything except fonts. */
  kind: z.union([mediaKindSchema, z.literal('shown')]).optional(),
  /** `none` for what is in no folder. Leave it out to look in all of them. */
  folder: z.union([idSchema, z.literal('none')]).optional(),
  /** Archived media is listed separately. */
  archived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});
export type MediaQuery = z.infer<typeof mediaQuerySchema>;

export const mediaTagsSchema = z.array(z.string());

export const moveMediaSchema = z.strictObject({
  ids: z.array(idSchema).min(1).max(100),
  folderId: idSchema.nullable(),
});
export type MoveMedia = z.infer<typeof moveMediaSchema>;
