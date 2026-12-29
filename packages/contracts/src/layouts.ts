import { z } from 'zod';
import { appSchema } from './apps.js';
import { colorSchema, idSchema, nameSchema } from './common.js';
import { publicationSchema, usageSchema } from './content.js';
import { mediaSchema } from './media.js';
import { mediaSnapshotSchema } from './playlists.js';
import { whenSchema } from './when.js';

export const orientationSchema = z.enum(['landscape', 'portrait']);
export type Orientation = z.infer<typeof orientationSchema>;

/** The canvas is fixed. A screen scales it as a whole, so nothing moves or overlaps by surprise. */
export const CANVAS: Readonly<Record<Orientation, { width: number; height: number }>> = {
  landscape: { width: 1920, height: 1080 },
  portrait: { width: 1080, height: 1920 },
};
export const MAX_ZONES = 10;
export const MIN_ZONE_SIZE = 40;

export const saveZoneContentSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('media'), id: idSchema }),
  z.strictObject({ type: z.literal('playlist'), id: idSchema }),
  z.strictObject({ type: z.literal('app'), id: idSchema }),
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
  z.object({ type: z.literal('app'), app: appSchema }),
]);
export type ZoneContent = z.infer<typeof zoneContentSchema>;

export const zoneSchema = z.object({ ...zoneFields, content: zoneContentSchema.nullable() });
export type Zone = z.infer<typeof zoneSchema>;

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
 * publishing that playlist again also changes what this layout shows. An app is one too, and changes
 * when it is saved.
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
        /** The only app that existed before sprint 9. Versions from that time still have it. */
        z.object({ type: z.literal('app'), app: z.literal('clock') }),
      ]),
    }),
  ),
  /**
   * Zones with an app, each with its index `at` among the zones without `limitedZones`, in ascending
   * order. They are apart from the others, so that older players just skip them.
   */
  appZones: z
    .array(z.object({ ...zoneFields, at: z.number().int().min(0), appId: idSchema }))
    .min(1)
    .optional(),
  /**
   * Zones with media that may not always be shown, each with its index `at` among all zones, in
   * ascending order. Only in what goes to a player: such limits belong to the media, not to the
   * layout. Older players skip these.
   */
  limitedZones: z
    .array(
      z.object({
        ...zoneFields,
        at: z.number().int().min(0),
        media: mediaSnapshotSchema,
        when: z.array(whenSchema),
      }),
    )
    .min(1)
    .optional(),
});
export type LayoutSnapshot = z.infer<typeof layoutSnapshotSchema>;
