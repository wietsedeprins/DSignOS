import { z } from 'zod';
import { appSchema } from './apps.js';
import { idSchema, nameSchema } from './common.js';
import { publicationSchema, usageSchema } from './content.js';
import { mediaMimeTypeSchema, mediaSchema } from './media.js';

export const DEFAULT_IMAGE_MS = 10_000;
export const MAX_PLAYLIST_ITEMS = 200;

/** From one second to one hour. */
const durationSchema = z.number().int().min(1_000).max(3_600_000);

export const savePlaylistItemSchema = z.union([
  z.strictObject({
    mediaId: idSchema,
    /** Null: an image gets 10 seconds and a video its own length. A video can only be cut short. */
    durationMs: durationSchema.nullable().default(null),
  }),
  /** Here an advertisement plays when one is booked. Otherwise the next item follows at once. */
  z.strictObject({ placementId: idSchema }),
  z.strictObject({
    appId: idSchema,
    /** Null: 15 seconds. */
    durationMs: durationSchema.nullable().default(null),
  }),
]);
export type SavePlaylistItem = z.infer<typeof savePlaylistItemSchema>;

export const playlistItemSchema = z.object({
  /** One of these three is filled in. */
  media: mediaSchema.nullable(),
  app: appSchema.nullable(),
  placement: z.object({ id: idSchema, name: z.string(), durationMs: z.number().int() }).nullable(),
  /** What was chosen, or null for the usual length. */
  durationMs: z.number().int().nullable(),
  /** How long it really plays. 0 for a place for advertisements, because it can stay empty. */
  playsMs: z.number().int(),
});
export type PlaylistItem = z.infer<typeof playlistItemSchema>;

export const playlistSchema = publicationSchema.extend({
  id: idSchema,
  name: z.string(),
  itemCount: z.number().int(),
  /** One round of the draft, without advertisements. */
  totalMs: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type Playlist = z.infer<typeof playlistSchema>;

export const playlistDetailSchema = playlistSchema.extend({
  /** The draft. */
  items: z.array(playlistItemSchema),
  usedIn: z.array(usageSchema),
});
export type PlaylistDetail = z.infer<typeof playlistDetailSchema>;

export const createPlaylistSchema = z.strictObject({ name: nameSchema });
export type CreatePlaylist = z.infer<typeof createPlaylistSchema>;

export const updatePlaylistSchema = z
  .strictObject({
    name: nameSchema,
    /** All items in the order in which they play. This replaces the previous list. */
    items: z.array(savePlaylistItemSchema).max(MAX_PLAYLIST_ITEMS),
  })
  .partial();
export type UpdatePlaylist = z.infer<typeof updatePlaylistSchema>;

/** Everything a player needs to know about a file before it can trust its copy. */
export const mediaSnapshotSchema = z.object({
  mediaId: idSchema,
  mimeType: mediaMimeTypeSchema,
  /** Players use it as a file name, so nothing else may pass. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  sizeBytes: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
});
export type MediaSnapshot = z.infer<typeof mediaSnapshotSchema>;

/** A published version. It is stored once and never changes. */
export const playlistSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  items: z.array(mediaSnapshotSchema.extend({ durationMs: z.number().int() })),
  /**
   * Places for advertisements, in order. Each comes before the item with index `before`, or after
   * the last one. They are apart from the items, so that older players just skip them.
   */
  adSlots: z
    .array(z.object({ before: z.number().int().min(0), placementId: idSchema }))
    .min(1)
    .optional(),
  /**
   * Apps, each with its index `at` in the complete list, in ascending order. Older players skip
   * them too.
   */
  apps: z
    .array(z.object({ at: z.number().int().min(0), appId: idSchema, durationMs: z.number().int() }))
    .min(1)
    .optional(),
});
export type PlaylistSnapshot = z.infer<typeof playlistSnapshotSchema>;
