import { z } from 'zod';
import { idSchema, nameSchema } from './common.js';
import { publicationSchema, usageSchema } from './content.js';
import { mediaSchema } from './media.js';
import { mediaSnapshotSchema } from './playlists.js';

export const orientationSchema = z.enum(['landscape', 'portrait']);
export type Orientation = z.infer<typeof orientationSchema>;

/** The canvas is fixed. A screen scales it as a whole, so nothing moves or overlaps by surprise. */
export const CANVAS: Readonly<Record<Orientation, { width: number; height: number }>> = {
  landscape: { width: 1920, height: 1080 },
  portrait: { width: 1080, height: 1920 },
};
export const MAX_ZONES = 10;
export const MIN_ZONE_SIZE = 40;

/** Small programs of our own. A customer can never bring code to a player. */
export const zoneAppSchema = z.enum(['clock']);
export type ZoneApp = z.infer<typeof zoneAppSchema>;

export const saveZoneContentSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('media'), id: idSchema }),
  z.strictObject({ type: z.literal('playlist'), id: idSchema }),
  z.strictObject({ type: z.literal('app'), app: zoneAppSchema }),
]);
export type SaveZoneContent = z.infer<typeof saveZoneContentSchema>;

const zoneFields = {
  name: nameSchema,
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  width: z.number().int().min(MIN_ZONE_SIZE),
  height: z.number().int().min(MIN_ZONE_SIZE),
  /** contain shows everything, cover fills the zone and cuts off the edges. */
  fit: z.enum(['contain', 'cover']),
};

export const saveZoneSchema = z.strictObject({
  ...zoneFields,
  /** Null while nothing was chosen. Such a layout cannot be published. */
  content: saveZoneContentSchema.nullable(),
});
export type SaveZone = z.infer<typeof saveZoneSchema>;

export const zoneContentSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('media'), media: mediaSchema }),
  z.object({
    type: z.literal('playlist'),
    id: idSchema,
    name: z.string(),
    /** Its first picture, to give an idea of the zone. */
    cover: mediaSchema.nullable(),
  }),
  z.object({ type: z.literal('app'), app: zoneAppSchema }),
]);
export type ZoneContent = z.infer<typeof zoneContentSchema>;

export const zoneSchema = z.object({ ...zoneFields, content: zoneContentSchema.nullable() });
export type Zone = z.infer<typeof zoneSchema>;

const colorSchema = z.string().regex(/^#[0-9a-f]{6}$/, 'Use a colour such as #1a2b3c');

export const layoutSchema = publicationSchema.extend({
  id: idSchema,
  name: z.string(),
  orientation: orientationSchema,
  zoneCount: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type Layout = z.infer<typeof layoutSchema>;

export const layoutDetailSchema = layoutSchema.extend({
  background: z.string(),
  /** The draft, from the back to the front. */
  zones: z.array(zoneSchema),
  usedIn: z.array(usageSchema),
});
export type LayoutDetail = z.infer<typeof layoutDetailSchema>;

export const createLayoutSchema = z.strictObject({
  name: nameSchema,
  orientation: orientationSchema,
});
export type CreateLayout = z.infer<typeof createLayoutSchema>;

export const updateLayoutSchema = z
  .strictObject({
    name: nameSchema,
    background: colorSchema,
    /** All zones, from the back to the front. This replaces the previous zones. */
    zones: z.array(saveZoneSchema).max(MAX_ZONES),
  })
  .partial();
export type UpdateLayout = z.infer<typeof updateLayoutSchema>;

/**
 * A published version. It is stored once and never changes. A playlist in a zone is a reference:
 * publishing that playlist again also changes what this layout shows.
 */
export const layoutSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  width: z.number().int(),
  height: z.number().int(),
  background: z.string(),
  zones: z.array(
    z.object({
      ...zoneFields,
      content: z.discriminatedUnion('type', [
        z.object({ type: z.literal('media'), media: mediaSnapshotSchema }),
        z.object({ type: z.literal('playlist'), playlistId: idSchema }),
        z.object({ type: z.literal('app'), app: zoneAppSchema }),
      ]),
    }),
  ),
});
export type LayoutSnapshot = z.infer<typeof layoutSnapshotSchema>;
