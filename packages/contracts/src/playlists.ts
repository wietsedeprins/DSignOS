import { z } from 'zod';
import { appSchema } from './apps.js';
import { idSchema, nameSchema } from './common.js';
import { publicationSchema, usageSchema } from './content.js';
import {
  audioMimeTypeSchema,
  fontMimeTypeSchema,
  mediaMimeTypeSchema,
  mediaSchema,
  saveTagsSchema,
  tagSchema,
} from './media.js';
import { saveWhenSchema, whenSchema } from './when.js';

export const DEFAULT_IMAGE_MS = 10_000;
/** A layout has no length of its own. */
export const DEFAULT_LAYOUT_MS = 30_000;
export const MAX_PLAYLIST_ITEMS = 200;
export const MAX_TAG_ITEMS = 10;
/** What one tag puts in a playlist: the first ones by name. */
export const MAX_TAG_MEDIA = 200;

/** Codes in the error envelope: a playlist would end up in itself, or a layout in a layout. */
export const PLAYLIST_LOOP = 'PLAYLIST_LOOP';
export const LAYOUT_IN_LAYOUT = 'LAYOUT_IN_LAYOUT';

/** From one second to one hour. */
const durationSchema = z.number().int().min(1_000).max(3_600_000);

const limits = {
  /** When screens may show it, by their own clock. Null for always. */
  when: saveWhenSchema.default(null),
  /** Only on screens that have one of these tags. Empty for all screens. */
  screenTags: saveTagsSchema.default([]),
};

export const savePlaylistItemSchema = z.union([
  z.strictObject({
    mediaId: idSchema,
    /** Null: an image gets 10 seconds and a video its own length. A video can only be cut short. */
    durationMs: durationSchema.nullable().default(null),
    ...limits,
  }),
  /** Here an advertisement plays when one is booked. Otherwise the next item follows at once. */
  z.strictObject({ placementId: idSchema }),
  z.strictObject({
    appId: idSchema,
    /** Null: 15 seconds. */
    durationMs: durationSchema.nullable().default(null),
    ...limits,
  }),
  /** All of another playlist, as it was last published. */
  z.strictObject({ playlistId: idSchema, ...limits }),
  z.strictObject({
    layoutId: idSchema,
    /** Null: 30 seconds. */
    durationMs: durationSchema.nullable().default(null),
    ...limits,
  }),
  /** All media with this tag, also what gets it later. Such media can still be deleted. */
  z.strictObject({
    tag: tagSchema,
    /** For each image. Null: 10 seconds. A video plays as a whole. */
    durationMs: durationSchema.nullable().default(null),
    ...limits,
  }),
]);
export type SavePlaylistItem = z.infer<typeof savePlaylistItemSchema>;

const referenceSchema = z.object({ id: idSchema, name: z.string() });

export const playlistItemSchema = z.object({
  /** One of these six is filled in. */
  media: mediaSchema.nullable(),
  app: appSchema.nullable(),
  placement: referenceSchema.extend({ durationMs: z.number().int() }).nullable(),
  playlist: referenceSchema.nullable(),
  layout: referenceSchema.nullable(),
  tag: z
    .object({
      name: z.string(),
      /** How much media has it now. */
      count: z.number().int(),
    })
    .nullable(),
  /** What was chosen, or null for the usual length. */
  durationMs: z.number().int().nullable(),
  /**
   * How long it really plays. 0 for a place for advertisements, because it can stay empty, and for a
   * playlist or tag, because what is in it can change.
   */
  playsMs: z.number().int(),
  when: whenSchema.nullable(),
  screenTags: z.array(z.string()),
});
export type PlaylistItem = z.infer<typeof playlistItemSchema>;

/** How one item makes way for the next. */
export const transitionSchema = z.enum(['none', 'fade', 'slide']);
export type Transition = z.infer<typeof transitionSchema>;

export const playlistSchema = publicationSchema.extend({
  id: idSchema,
  name: z.string(),
  itemCount: z.number().int(),
  /** One round of the draft, without advertisements, other playlists and tags. */
  totalMs: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type Playlist = z.infer<typeof playlistSchema>;

export const playlistDetailSchema = playlistSchema.extend({
  /** The draft. */
  items: z.array(playlistItemSchema),
  /** Every round in another order. Places for advertisements stay where they are. */
  shuffle: z.boolean(),
  transition: transitionSchema,
  /** The app with the music behind it, while it is what the screen shows, and not when it is part of something else. */
  musicAppId: idSchema.nullable(),
  usedIn: z.array(usageSchema),
});
export type PlaylistDetail = z.infer<typeof playlistDetailSchema>;

export const createPlaylistSchema = z.strictObject({ name: nameSchema });
export type CreatePlaylist = z.infer<typeof createPlaylistSchema>;

export const updatePlaylistSchema = z
  .strictObject({
    name: nameSchema,
    /** All items in the order in which they play. This replaces the previous list. */
    items: z
      .array(savePlaylistItemSchema)
      .max(MAX_PLAYLIST_ITEMS)
      .refine((items) => items.filter((item) => 'tag' in item).length <= MAX_TAG_ITEMS, {
        message: `A playlist can have at most ${MAX_TAG_ITEMS} tags`,
      }),
    shuffle: z.boolean(),
    transition: transitionSchema,
    musicAppId: idSchema.nullable(),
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

/** An uploaded font, which players get like any other file. */
export const fontSnapshotSchema = mediaSnapshotSchema.extend({ mimeType: fontMimeTypeSchema });
export type FontSnapshot = z.infer<typeof fontSnapshotSchema>;

/** A piece of music, which players get like any other file. */
export const audioSnapshotSchema = mediaSnapshotSchema.extend({ mimeType: audioMimeTypeSchema });
export type AudioSnapshot = z.infer<typeof audioSnapshotSchema>;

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
   * Apps, each with its index `at` in the list without `more`, in ascending order. Older players skip
   * them too.
   */
  apps: z
    .array(z.object({ at: z.number().int().min(0), appId: idSchema, durationMs: z.number().int() }))
    .min(1)
    .optional(),
  /**
   * Everything that came with software 0.11, each with its index `at` in the complete list, in
   * ascending order. That is also media or an app that has limits: a player that does not know those
   * must rather skip it than show it at the wrong moment.
   */
  more: z
    .array(
      z.object({
        at: z.number().int().min(0),
        content: z.discriminatedUnion('type', [
          z.object({
            type: z.literal('media'),
            media: mediaSnapshotSchema,
            durationMs: z.number().int(),
          }),
          z.object({ type: z.literal('app'), appId: idSchema, durationMs: z.number().int() }),
          /** A reference: publishing that playlist or layout again also changes this one. */
          z.object({ type: z.literal('playlist'), playlistId: idSchema }),
          z.object({ type: z.literal('layout'), layoutId: idSchema, durationMs: z.number().int() }),
          /** Only in a stored version. The API replaces it by the media before it goes to a player. */
          z.object({
            type: z.literal('tag'),
            tag: z.string(),
            durationMs: z.number().int().nullable(),
          }),
        ]),
        /** It plays while all of these say so. */
        when: z.array(whenSchema),
        /** Only in a stored version: the API leaves out what is not for this screen. */
        screenTags: z.array(z.string()),
      }),
    )
    .min(1)
    .optional(),
  shuffle: z.literal(true).optional(),
  transition: transitionSchema.exclude(['none']).optional(),
  /** A reference, like the other apps. Players before 0.13 stay silent. */
  musicAppId: idSchema.optional(),
});
export type PlaylistSnapshot = z.infer<typeof playlistSnapshotSchema>;

type Extra = NonNullable<PlaylistSnapshot['more']>[number];

/** One thing in a playlist, whatever list of the snapshot it is in. */
export type PlaylistEntry =
  { type: 'ad'; placementId: string } | (Extra['content'] & Pick<Extra, 'when' | 'screenTags'>);

/** Everything in a snapshot in the order in which it plays. */
export function entriesOf({
  items,
  adSlots = [],
  apps = [],
  more = [],
}: PlaylistSnapshot): PlaylistEntry[] {
  const always = { when: [], screenTags: [] };
  const slotsBefore = (index: number) =>
    adSlots
      .filter(({ before }) => before === index)
      .map(({ placementId }) => ({ type: 'ad' as const, placementId }));
  const entries: PlaylistEntry[] = [
    ...items.flatMap(({ durationMs, ...media }, index) => [
      ...slotsBefore(index),
      { type: 'media' as const, media, durationMs, ...always },
    ]),
    ...slotsBefore(items.length),
  ];
  for (const { at, appId, durationMs } of apps) {
    entries.splice(at, 0, { type: 'app', appId, durationMs, ...always });
  }
  for (const { at, content, when, screenTags } of more) {
    entries.splice(at, 0, { ...content, when, screenTags });
  }
  return entries;
}

/** The lists of a snapshot, so that older players find what they know where they expect it. */
export function listsOf(
  entries: PlaylistEntry[],
): Pick<PlaylistSnapshot, 'items' | 'adSlots' | 'apps' | 'more'> {
  const items: PlaylistSnapshot['items'] = [];
  const adSlots: NonNullable<PlaylistSnapshot['adSlots']> = [];
  const apps: NonNullable<PlaylistSnapshot['apps']> = [];
  const more: Extra[] = [];
  entries.forEach((entry, at) => {
    if (entry.type === 'ad') {
      adSlots.push({ before: items.length, placementId: entry.placementId });
      return;
    }
    const { when, screenTags, ...content } = entry;
    const always = when.length + screenTags.length === 0;
    if (always && content.type === 'media') {
      items.push({ ...content.media, durationMs: content.durationMs });
    } else if (always && content.type === 'app') {
      const { appId, durationMs } = content;
      apps.push({ at: at - more.length, appId, durationMs });
    } else more.push({ at, content, when, screenTags });
  });
  return {
    items,
    ...(adSlots.length > 0 && { adSlots }),
    ...(apps.length > 0 && { apps }),
    ...(more.length > 0 && { more }),
  };
}
