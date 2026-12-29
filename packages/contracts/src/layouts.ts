import { z } from 'zod';
import { appSchema } from './apps.js';
import { colorSchema, idSchema, nameSchema } from './common.js';
import {
  type ContentRef,
  contentRefSchema,
  namedContentSchema,
  publicationSchema,
  usageSchema,
} from './content.js';
import { mediaSchema } from './media.js';
import { fontSnapshotSchema, mediaSnapshotSchema } from './playlists.js';
import { whenSchema } from './when.js';

export const orientationSchema = z.enum(['landscape', 'portrait']);
export type Orientation = z.infer<typeof orientationSchema>;

/** In pixels. A screen scales the canvas as a whole, so nothing moves or overlaps by surprise. */
export const canvasSideSchema = z.number().int().min(320).max(7680);
/** Zones with media, a playlist or an app, or with nothing yet. */
export const MAX_ZONES = 10;
export const MIN_ZONE_SIZE = 40;
/** Text and shapes. */
export const MAX_ELEMENTS = 40;
export const MIN_ELEMENT_SIZE = 2;

/** These come with the software, so every screen has them. */
export const builtInFontSchema = z.enum([
  'inter',
  'montserrat',
  'oswald',
  'bebas-neue',
  'playfair-display',
  'lora',
  'caveat',
  'pacifico',
]);
export type BuiltInFont = z.infer<typeof builtInFontSchema>;
/** One of those, or the id of an uploaded font. */
export const fontSchema = z.union([builtInFontSchema, idSchema]);
export type Font = z.infer<typeof fontSchema>;
export const isBuiltInFont = (font: Font): font is BuiltInFont =>
  builtInFontSchema.safeParse(font).success;

export const textElementSchema = z.strictObject({
  type: z.literal('text'),
  text: z.string().max(1000),
  font: fontSchema,
  /** The height of the letters in pixels of the canvas. */
  size: z.number().int().min(8).max(2000),
  bold: z.boolean(),
  italic: z.boolean(),
  color: colorSchema,
  /** Behind the text. Null for nothing. */
  background: colorSchema.nullable(),
  align: z.enum(['left', 'center', 'right']),
  vertical: z.enum(['top', 'middle', 'bottom']),
});
export type TextElement = z.infer<typeof textElementSchema>;

export const shapeElementSchema = z.strictObject({
  type: z.literal('shape'),
  shape: z.enum(['rectangle', 'ellipse', 'triangle', 'arrow']),
  color: colorSchema,
  /** In percent. */
  opacity: z.number().int().min(5).max(100),
  /** Of the corners of a rectangle, in pixels of the canvas. */
  radius: z.number().int().min(0).max(2000),
});
export type ShapeElement = z.infer<typeof shapeElementSchema>;

export const elementSchema = z.discriminatedUnion('type', [textElementSchema, shapeElementSchema]);
export type Element = z.infer<typeof elementSchema>;

/**
 * What somebody without the permission `design:manage` may not change. place: where it is and how it
 * looks, so another text or picture is fine. all: nothing.
 */
export const lockSchema = z.enum(['none', 'place', 'all']);
export type Lock = z.infer<typeof lockSchema>;

export const saveZoneContentSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('media'), id: idSchema }),
  z.strictObject({ type: z.literal('playlist'), id: idSchema }),
  z.strictObject({ type: z.literal('app'), id: idSchema }),
  textElementSchema,
  shapeElementSchema,
]);
export type SaveZoneContent = z.infer<typeof saveZoneContentSchema>;

/** How long nobody touches the screen before it goes back to the start by itself. In seconds. */
export const DEFAULT_IDLE_SECONDS = 60;
const idleSecondsSchema = z.number().int().min(5).max(3_600);

/**
 * What a touch does. show: this content, until somebody goes back or nobody touches the screen any
 * more. back: what was there before. home: what the screen shows by itself.
 */
export const zoneActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('show'), content: contentRefSchema }),
  z.strictObject({ type: z.literal('back') }),
  z.strictObject({ type: z.literal('home') }),
]);
export type ZoneAction = z.infer<typeof zoneActionSchema>;

const placeFields = {
  name: nameSchema,
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  width: z.number().int().min(MIN_ELEMENT_SIZE),
  height: z.number().int().min(MIN_ELEMENT_SIZE),
};

const zoneFields = {
  ...placeFields,
  /** contain shows everything, cover fills the zone and cuts off the edges. */
  fit: z.enum(['contain', 'cover']),
};

/** Text and shapes are part of the layout itself. */
export const isElement = <Content extends { type: string }>(
  content: Content | null,
): content is Extract<Content, Element> => content?.type === 'text' || content?.type === 'shape';

export const saveZoneSchema = z
  .strictObject({
    ...zoneFields,
    lock: lockSchema.default('none'),
    action: zoneActionSchema.nullable().default(null),
    /** Null while nothing was chosen. Such a layout cannot be published. */
    content: saveZoneContentSchema.nullable(),
  })
  .refine(
    ({ content, width, height }) => isElement(content) || Math.min(width, height) >= MIN_ZONE_SIZE,
    { path: ['width'], message: `A zone must be at least ${MIN_ZONE_SIZE} pixels` },
  );
export type SaveZone = z.infer<typeof saveZoneSchema>;

/** From the back to the front. */
const saveZonesSchema = z
  .array(saveZoneSchema)
  .max(MAX_ZONES + MAX_ELEMENTS)
  .refine((zones) => zones.filter(({ content }) => !isElement(content)).length <= MAX_ZONES, {
    message: `A layout can have at most ${MAX_ZONES} zones`,
  })
  .refine((zones) => zones.filter(({ content }) => isElement(content)).length <= MAX_ELEMENTS, {
    message: `A layout can have at most ${MAX_ELEMENTS} texts and shapes`,
  });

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
  textElementSchema,
  shapeElementSchema,
]);
export type ZoneContent = z.infer<typeof zoneContentSchema>;

export const zoneSchema = z.object({
  ...zoneFields,
  lock: lockSchema,
  action: z
    .discriminatedUnion('type', [
      z.object({
        type: z.literal('show'),
        /** Until it is published, a touch does nothing. */
        content: namedContentSchema.extend({ isPublished: z.boolean() }),
      }),
      z.object({ type: z.literal('back') }),
      z.object({ type: z.literal('home') }),
    ])
    .nullable(),
  content: zoneContentSchema.nullable(),
});
export type Zone = z.infer<typeof zoneSchema>;

export const layoutSchema = publicationSchema.extend({
  id: idSchema,
  name: z.string(),
  width: canvasSideSchema,
  height: canvasSideSchema,
  /** Only to make layouts from. Screens never show it. */
  isTemplate: z.boolean(),
  zoneCount: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type Layout = z.infer<typeof layoutSchema>;

export const layoutDetailSchema = layoutSchema.extend({
  background: z.string(),
  /** The draft, from the back to the front. */
  zones: z.array(zoneSchema),
  /** The app with the music behind it. */
  musicAppId: idSchema.nullable(),
  idleSeconds: z.number().int(),
  usedIn: z.array(usageSchema),
});
export type LayoutDetail = z.infer<typeof layoutDetailSchema>;

export const createLayoutSchema = z.strictObject({
  name: nameSchema,
  /** The size stays as it is, because everything on the canvas depends on it. */
  width: canvasSideSchema,
  height: canvasSideSchema,
  background: colorSchema.default('#000000'),
  zones: saveZonesSchema.default([]),
});
export type CreateLayout = z.input<typeof createLayoutSchema>;

/** A copy of the draft, with the same locks. This is also how a template is made and used. */
export const copyLayoutSchema = z.strictObject({
  name: nameSchema,
  isTemplate: z.boolean().default(false),
});
export type CopyLayout = z.input<typeof copyLayoutSchema>;

export const updateLayoutSchema = z
  .strictObject({
    name: nameSchema,
    background: colorSchema,
    /** This replaces the previous zones. */
    zones: saveZonesSchema,
    musicAppId: idSchema.nullable(),
    idleSeconds: idleSecondsSchema,
  })
  .partial();
export type UpdateLayout = z.infer<typeof updateLayoutSchema>;

/**
 * A published version. It is stored once and never changes. A playlist in a zone is a reference:
 * publishing that playlist again also changes what this layout shows. An app is one too, and changes
 * when it is saved.
 */
const actionField = {
  /** Players before 0.14 do nothing when somebody touches it. */
  action: zoneActionSchema.optional(),
};
const storedZoneFields = { ...zoneFields, ...actionField };

export const layoutSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  width: z.number().int(),
  height: z.number().int(),
  background: z.string(),
  zones: z.array(
    z.object({
      ...storedZoneFields,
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
   * order. They are apart from the others, so that older players just skip them. No index counts the
   * `elements`, except their own.
   */
  appZones: z
    .array(z.object({ ...storedZoneFields, at: z.number().int().min(0), appId: idSchema }))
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
        ...storedZoneFields,
        at: z.number().int().min(0),
        media: mediaSnapshotSchema,
        when: z.array(whenSchema),
      }),
    )
    .min(1)
    .optional(),
  /** Text and shapes, each with its index `at` in the complete list, in ascending order. */
  elements: z
    .array(
      z.object({
        ...{ ...placeFields, ...actionField },
        ...{ at: z.number().int().min(0), element: elementSchema },
      }),
    )
    .min(1)
    .optional(),
  /** The uploaded fonts that the texts use. */
  fonts: z.array(fontSnapshotSchema).min(1).optional(),
  /** A reference, like the other apps. Players before 0.13 stay silent. */
  musicAppId: idSchema.optional(),
  /** Left out for the usual time. */
  idleSeconds: idleSecondsSchema.optional(),
});
export type LayoutSnapshot = z.infer<typeof layoutSnapshotSchema>;

type Fit = { fit: Zone['fit'] };
type Place = Omit<Zone, 'content' | 'fit' | 'lock' | 'action'> & { action?: ZoneAction };
type StoredContent = LayoutSnapshot['zones'][number]['content'];
type LimitedZone = NonNullable<LayoutSnapshot['limitedZones']>[number];

/** One part of a layout, whatever list of the snapshot it is in. */
export type LayoutEntry = Place &
  (
    | (Fit & { type: 'media' } & Pick<LimitedZone, 'media' | 'when'>)
    | (Fit & Exclude<StoredContent, { type: 'media' | 'app' }>)
    | (Fit & { type: 'app'; appId: string })
    | (Fit & { type: 'clock' })
    | { type: 'element'; element: Element }
  );

/** What people can open by touching this layout. */
export const linksIn = ({
  zones,
  appZones,
  limitedZones,
  elements,
}: LayoutSnapshot): ContentRef[] =>
  [zones, appZones, limitedZones, elements].flatMap((parts = []) =>
    parts.flatMap(({ action }) => (action?.type === 'show' ? [action.content] : [])),
  );

/** Everything in a snapshot from the back to the front. */
export function zonesOf(snapshot: LayoutSnapshot): LayoutEntry[] {
  const { zones, appZones = [], limitedZones = [], elements = [] } = snapshot;
  const entries: LayoutEntry[] = zones.map(({ content, ...place }) => {
    if (content.type === 'media') return { ...place, ...content, when: [] };
    return content.type === 'app' ? { ...place, type: 'clock' } : { ...place, ...content };
  });
  for (const { at, ...zone } of appZones) entries.splice(at, 0, { ...zone, type: 'app' });
  for (const { at, ...zone } of limitedZones) entries.splice(at, 0, { ...zone, type: 'media' });
  for (const { at, ...zone } of elements) entries.splice(at, 0, { ...zone, type: 'element' });
  return entries;
}

/** The lists of a snapshot, so that older players find what they know where they expect it. */
export function zoneListsOf(
  entries: LayoutEntry[],
): Pick<LayoutSnapshot, 'zones' | 'appZones' | 'limitedZones' | 'elements'> {
  const zones: LayoutSnapshot['zones'] = [];
  const appZones: NonNullable<LayoutSnapshot['appZones']> = [];
  const limitedZones: LimitedZone[] = [];
  const elements: NonNullable<LayoutSnapshot['elements']> = [];
  for (const [index, entry] of entries.entries()) {
    const at = index - elements.length;
    if (entry.type === 'element') {
      const { type: _, ...element } = entry;
      elements.push({ ...element, at: index });
      continue;
    }
    if (entry.type === 'media' && entry.when.length > 0) {
      const { type: _, ...zone } = entry;
      limitedZones.push({ ...zone, at });
    } else if (entry.type === 'app') {
      const { type: _, ...zone } = entry;
      appZones.push({ ...zone, at: at - limitedZones.length });
    } else if (entry.type === 'media') {
      const { type, media, when: _, ...place } = entry;
      zones.push({ ...place, content: { type, media } });
    } else if (entry.type === 'playlist') {
      const { type, playlistId, ...place } = entry;
      zones.push({ ...place, content: { type, playlistId } });
    } else {
      const { type: _, ...place } = entry;
      zones.push({ ...place, content: { type: 'app', app: 'clock' } });
    }
  }
  return {
    zones,
    ...(appZones.length > 0 && { appZones }),
    ...(limitedZones.length > 0 && { limitedZones }),
    ...(elements.length > 0 && { elements }),
  };
}
