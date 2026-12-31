import {
  appDataSchema,
  type AudioSnapshot,
  audioSnapshotSchema,
  contentRefSchema,
  type FontSnapshot,
  idSchema,
  layoutSnapshotSchema,
  type MediaSnapshot,
  mediaSnapshotSchema,
  playlistSnapshotSchema,
  programLevelSchema,
  tvOffSchema,
  weeklySchema,
  whenSchema,
} from '@dsignos/contracts';
import { z } from 'zod';

/** Room to raise it when a restored back-up makes the API forget versions. */
export const MAX_MANIFEST_VERSION = 1_000_000_000;

/** The priority in a manifest of a takeover. Somebody who plans can choose 1 to 3. */
export const TAKEOVER_PRIORITY = 4;

/** One thing that may play, for `program` in @dsignos/scheduling. */
const programEntrySchema = z.object({
  id: idSchema,
  /** A takeover is `scheduled` with a priority that nobody can choose: older players know that. */
  level: programLevelSchema.exclude(['takeover']),
  priority: z.number().int(),
  createdAt: z.iso.datetime(),
  /** Null when it is always available. */
  rule: z
    .object({
      timezone: z.string(),
      startsAt: z.iso.datetime(),
      endsAt: z.iso.datetime().nullable(),
      /** What happens every month or year is written out, so players need not know about it. */
      recurrence: weeklySchema.nullable(),
    })
    .nullable(),
  content: contentRefSchema,
});

/** A booked advertisement that this player may show in the places for it. */
const adBookingSchema = z.object({
  id: idSchema,
  campaignId: idSchema,
  placementId: idSchema,
  /** The days and hours of the booking. It never plays outside them. */
  rule: z.object({
    timezone: z.string(),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    recurrence: z.object({ ...weeklySchema.shape, until: z.iso.date() }),
  }),
  /** Only approved ones that fit. They take turns. */
  creatives: z
    .array(mediaSnapshotSchema.extend({ creativeId: idSchema, durationMs: z.number().int() }))
    .min(1),
  /** On this player, by the calendar of `rule.timezone`. */
  maxPlaysPerDay: z.number().int().min(1).nullable(),
  /**
   * The part of the booked plays that is for this player: `plays` in total, of which it had done
   * `played` at the moment `since`. The rest is spread evenly. Null without a limit.
   */
  share: z
    .object({
      plays: z.number().int().min(0),
      played: z.number().int().min(0),
      since: z.iso.datetime(),
    })
    .nullable(),
});
export type ManifestAd = z.infer<typeof adBookingSchema>;

const periodFields = { startTime: z.string(), endTime: z.string() };

/** What applies at once, also while the files of a new manifest are still on their way. */
export const deviceSettingsSchema = z.object({
  /** When the television is on, for `isOpenAt` in @dsignos/scheduling. Null for always. */
  hours: z
    .object({
      week: z.array(z.object({ weekdays: z.array(z.number().int()), ...periodFields })),
      holidays: z.enum(['usual', 'closed']),
      exceptions: z.array(
        z.object({
          ...{ firstDate: z.string(), lastDate: z.string() },
          periods: z.array(z.object(periodFields)),
        }),
      ),
    })
    .nullable(),
  tvOff: tvOffSchema,
  /**
   * Hours with another volume or HDMI input, the oldest first. Of what runs at the same time, the
   * last counts. The action is any data, so that a player goes on when a newer server has a new kind.
   */
  moments: z.array(z.object({ id: idSchema, action: z.json(), when: whenSchema })),
  /** When large files may be downloaded. Null for always. */
  downloadHours: z.object(periodFields).nullable(),
  /** The clock time at which the device restarts every day. */
  restartAt: z.string().nullable(),
});
export type DeviceSettings = z.infer<typeof deviceSettingsSchema>;

/** For a manifest without them. */
export const PLAIN_DEVICE: DeviceSettings = {
  ...{ hours: null, tvOff: 'cec', moments: [], downloadHours: null, restartAt: null },
};

/** What the API freezes together for one player. */
export const manifestContentSchema = z.object({
  schemaVersion: z.literal(1),
  playerId: idSchema,
  /** For the clock on the screen. A schedule has its own. */
  timezone: z.string(),
  program: z.array(programEntrySchema),
  /** Everything that the program refers to, by id. */
  playlists: z.record(idSchema, playlistSnapshotSchema),
  layouts: z.record(idSchema, layoutSnapshotSchema),
  /**
   * The apps in these playlists and layouts, by id. Left out when there are none. The type is any
   * text, so that a player goes on when a newer server has an app that it does not know.
   */
  apps: z.record(idSchema, z.object({ type: z.string(), settings: z.json() })).optional(),
  /** The files of the apps of type `music`, by the id of the app, in the order in which they play. */
  music: z.record(idSchema, z.array(audioSnapshotSchema)).optional(),
  /**
   * The pictures of the apps of type `album` and the photos of those of type `catalog`, by the id of
   * the app.
   */
  pictures: z.record(idSchema, z.array(mediaSnapshotSchema)).optional(),
  /** Buttons and sensors, by the key that the page hears. */
  triggers: z
    .array(
      z.object({
        ...{ id: idSchema, code: z.string(), content: contentRefSchema },
        seconds: z.number().int(),
      }),
    )
    .min(1)
    .optional(),
  /** Only for a screen that plays in sync with others. */
  sync: z
    .object({
      /** Null shows everything on this screen. */
      wall: z
        .object({
          ...{ columns: z.number().int(), rows: z.number().int() },
          ...{ column: z.number().int(), row: z.number().int() },
          /** What the edges take between two pictures, as a part of the width of one picture. */
          gap: z.number(),
        })
        .nullable(),
    })
    .optional(),
  /** Everything about the television and the device itself. Left out when nothing is special. */
  device: deviceSettingsSchema.optional(),
  /** Left out when there are none. */
  ads: z.array(adBookingSchema).min(1).optional(),
});
export type ManifestContent = z.infer<typeof manifestContentSchema>;

export const manifestSchema = manifestContentSchema.extend({
  /** Goes up with every change, so a player can refuse an old one. */
  version: z.number().int().min(1).max(MAX_MANIFEST_VERSION),
  issuedAt: z.iso.datetime(),
});
export type Manifest = z.infer<typeof manifestSchema>;

/** The manifest travels as text, because the signature covers exactly these bytes. */
export const signedManifestSchema = z.object({
  payload: z.string(),
  /** Ed25519, in base64. */
  signature: z.string(),
});
export type SignedManifest = z.infer<typeof signedManifestSchema>;

export const manifestReplySchema = z.object({
  /** Null when the player already has the latest version. */
  manifest: signedManifestSchema
    .extend({
      /**
       * Where to get each file, by SHA-256. These addresses work for about a quarter of an hour.
       * They need no signature: the manifest says what the files must contain.
       */
      downloads: z.record(z.string(), z.url()),
    })
    .nullable(),
});
export type ManifestReply = z.infer<typeof manifestReplySchema>;

/**
 * What the server fetched for the apps of one player, such as the weather. It changes much more
 * often than the manifest, so it travels apart, signed in the same way.
 */
export const appFeedsSchema = z.object({
  playerId: idSchema,
  /** A player refuses older data than it has. */
  issuedAt: z.iso.datetime(),
  /** Of the data, to find out whether anything changed. */
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  apps: z.record(idSchema, appDataSchema),
  /**
   * Data of types that came after software 0.9, which refuses everything when `apps` holds one that
   * it does not know. A player skips here what it cannot read.
   */
  more: z.record(idSchema, z.json()).optional(),
});
export type AppFeeds = z.infer<typeof appFeedsSchema>;

export const appFeedsReplySchema = z.object({
  /** Null when the player already has the latest data. The payload is an `AppFeeds`. */
  feeds: signedManifestSchema.nullable(),
});
export type AppFeedsReply = z.infer<typeof appFeedsReplySchema>;

/** The apps that need data from the server. */
export const FEED_TYPES: readonly string[] = ['weather', 'agenda', 'menu', 'catalog'];
export const feedAppsOf = ({ apps = {} }: Pick<ManifestContent, 'apps'>): string[] =>
  Object.keys(apps).filter((id) => FEED_TYPES.includes(apps[id]?.type ?? ''));

/** A file that a player keeps: a picture, a video, music or a font. */
export type Asset = MediaSnapshot | FontSnapshot | AudioSnapshot;

/** Every file that the manifest needs, once. */
export function assetsOf({
  playlists,
  layouts,
  music = {},
  pictures = {},
  ads = [],
}: Pick<ManifestContent, 'playlists' | 'layouts' | 'music' | 'pictures' | 'ads'>): Asset[] {
  const inPlaylists = Object.values(playlists).flatMap(({ items, more = [] }) => [
    ...items,
    ...more.flatMap(({ content }) => (content.type === 'media' ? [content.media] : [])),
  ]);
  const inLayouts = Object.values(layouts).flatMap(({ zones, limitedZones = [], fonts = [] }) => [
    ...zones.flatMap(({ content }) => (content.type === 'media' ? [content.media] : [])),
    ...limitedZones.map(({ media }) => media),
    ...fonts,
  ]);
  const inAds = ads.flatMap(({ creatives }) => creatives);
  const inApps: Asset[] = [...Object.values(music).flat(), ...Object.values(pictures).flat()];
  const all: Asset[] = [...inPlaylists, ...inLayouts, ...inApps, ...inAds];
  return [...new Map(all.map((it) => [it.sha256, it])).values()];
}
