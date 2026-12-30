import { z } from 'zod';
import { idSchema, nameSchema } from './common.js';
import { contentRefSchema, contentTypeSchema } from './content.js';
import { screenHoursSchema, tvOffSchema } from './hours.js';
import { saveTagsSchema } from './media.js';

// ---- Dashboard: managing players and groups -------------------------------------------------

export const MAX_WALL_SIDE = 8;
const wallSide = z.number().int().min(1).max(MAX_WALL_SIDE);

/**
 * How the screens of a group play. off: each on its own. together: the same at the same moment. wall:
 * also, and each shows its own part of one large picture.
 */
export const groupSyncSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('off') }),
  z.strictObject({ mode: z.literal('together') }),
  z.strictObject({
    mode: z.literal('wall'),
    columns: wallSide,
    rows: wallSide,
    /** Of the picture of one screen, without its edge. */
    pictureWidthMm: z.number().int().min(100).max(10_000),
    /** Between the pictures of two screens next to each other: both edges together. */
    gapMm: z.number().int().min(0).max(500),
    /**
     * Where each screen hangs, counted from 0 at the top left. One without a place shows everything.
     */
    places: z
      .array(
        z.strictObject({
          playerId: idSchema,
          column: z.number().int().min(0),
          row: z.number().int().min(0),
        }),
      )
      .max(MAX_WALL_SIDE ** 2),
  }),
]);
export type GroupSync = z.infer<typeof groupSyncSchema>;
export type Wall = Extract<GroupSync, { mode: 'wall' }>;

const saveGroupSyncSchema = groupSyncSchema.superRefine((sync, context) => {
  if (sync.mode !== 'wall') return;
  const problem = (message: string) =>
    context.addIssue({ code: 'custom', path: ['places'], message });
  const { columns, rows, places } = sync;
  if (columns * rows < 2) problem('A wall has at least two screens');
  if (places.some(({ column, row }) => column >= columns || row >= rows)) {
    problem('A place lies outside the wall');
  }
  if (new Set(places.map(({ column, row }) => `${column}/${row}`)).size < places.length) {
    problem('Two screens cannot have the same place');
  }
  if (new Set(places.map(({ playerId }) => playerId)).size < places.length) {
    problem('A screen can have one place');
  }
});

export const screenGroupSchema = z.object({
  id: idSchema,
  name: z.string(),
  playerCount: z.number().int(),
  sync: groupSyncSchema,
  createdAt: z.iso.datetime(),
});
export type ScreenGroup = z.infer<typeof screenGroupSchema>;

export const saveScreenGroupSchema = z.strictObject({ name: nameSchema });
export type SaveScreenGroup = z.infer<typeof saveScreenGroupSchema>;

export const updateScreenGroupSchema = z
  .strictObject({ name: nameSchema, sync: saveGroupSyncSchema })
  .partial();
export type UpdateScreenGroup = z.infer<typeof updateScreenGroupSchema>;

/**
 * unpaired: no device yet. revoked: its device lost access and must be paired again.
 * online and offline follow from the last heartbeat.
 */
export const playerStatusSchema = z.enum(['unpaired', 'online', 'offline', 'revoked']);
export type PlayerStatus = z.infer<typeof playerStatusSchema>;

/** What a player wants from its television, and what that answers. */
export const tvStateSchema = z.object({
  /** input: the television shows another device. */
  wanted: z.enum(['on', 'off', 'input']),
  /** Somebody asked for it, and it lasts until the place opens or closes. */
  byHand: z.boolean(),
  /** Over the HDMI cable. Null without an answer: many monitors never give one. */
  answer: z.enum(['on', 'off']).nullable(),
});
export type TvState = z.infer<typeof tvStateSchema>;

const referenceSchema = z.object({ id: idSchema, name: z.string() });

export const playerSchema = z.object({
  id: idSchema,
  name: z.string(),
  status: playerStatusSchema,
  location: referenceSchema.nullable(),
  screenGroup: referenceSchema.nullable(),
  /** Of the location, or of the tenant when the player has no location. */
  timezone: z.string(),
  pairedAt: z.iso.datetime().nullable(),
  lastSeenAt: z.iso.datetime().nullable(),
  /** What is on the screen, or was at the last heartbeat. The name is null after deletion. */
  playing: contentRefSchema.extend({ name: z.string().nullable() }).nullable(),
  /** What the player itself says is wrong, as a code. See `telemetrySchema`. */
  problem: z.string().nullable(),
  /** The version of everything planned that the player shows, and the newest one made for it. */
  manifest: z.object({
    active: z.number().int().nullable(),
    latest: z.number().int().nullable(),
  }),
  /** Set while the player was put back to the contents of this earlier version. */
  heldVersion: z.number().int().nullable(),
  /** False: nobody hears about it when this player is silent. */
  outageAlerts: z.boolean(),
  /** Parts of a playlist can be meant for screens with a certain tag. */
  tags: z.array(z.string()),
  screenHours: screenHoursSchema,
  tvOff: tvOffSchema,
  /** From the last heartbeat. Null for a player from before 0.19. */
  tv: tvStateSchema.nullable(),
  /** New content is ready to be fetched, but waits for the night. */
  waitsForNight: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type Player = z.infer<typeof playerSchema>;

export const createPlayerSchema = z.strictObject({
  name: nameSchema,
  locationId: idSchema.nullable().default(null),
  screenGroupId: idSchema.nullable().default(null),
  tags: saveTagsSchema.default([]),
});
export type CreatePlayer = z.infer<typeof createPlayerSchema>;

export const updatePlayerSchema = z
  .strictObject({
    name: nameSchema,
    locationId: idSchema.nullable(),
    screenGroupId: idSchema.nullable(),
    outageAlerts: z.boolean(),
    tags: saveTagsSchema,
    screenHours: screenHoursSchema,
    tvOff: tvOffSchema,
  })
  .partial();
export type UpdatePlayer = z.infer<typeof updatePlayerSchema>;

export const commandTypeSchema = z.enum([
  'refresh',
  'reboot',
  'screenshot',
  'set_volume',
  /** Until the place opens or closes next. tv_auto follows the hours again. */
  'tv_on',
  'tv_off',
  'tv_auto',
]);
export type CommandType = z.infer<typeof commandTypeSchema>;

/** In percent. It does not change the volume of the television itself. */
export const volumeSchema = z.number().int().min(0).max(100);

export const requestCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: commandTypeSchema.exclude(['set_volume']),
  }),
  z.strictObject({ type: z.literal('set_volume'), volume: volumeSchema }),
]);
export type RequestCommand = z.infer<typeof requestCommandSchema>;

export const playerCommandSchema = z.object({
  id: idSchema,
  type: commandTypeSchema,
  /** Only for set_volume. */
  volume: volumeSchema.nullable(),
  /** sent: the player has received it, but has not yet said how it went. */
  status: z.enum(['queued', 'sent', 'done', 'failed', 'expired']),
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type PlayerCommand = z.infer<typeof playerCommandSchema>;

/** The result of a command for a whole group. */
export const groupCommandSchema = z.object({
  queued: z.number().int(),
  /** Players without a device, or where the same command was already waiting. */
  skipped: z.number().int(),
});
export type GroupCommand = z.infer<typeof groupCommandSchema>;

/** One frozen state of everything that a player shows, newest first in a list. */
export const playerVersionSchema = z.object({
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  /** When the player reported that it had switched to it. Null when that never happened. */
  activatedAt: z.iso.datetime().nullable(),
  /** Names of the playlists and layouts in it, as far as they still exist. */
  contents: z.array(z.string()),
});
export type PlayerVersion = z.infer<typeof playerVersionSchema>;
export const playerVersionsSchema = z.array(playerVersionSchema);

export const rollbackSchema = z.strictObject({ version: z.number().int().min(1) });
export type Rollback = z.infer<typeof rollbackSchema>;

/** The graphs: a day in steps of 5 minutes, a week in half hours, or 30 days in steps of 2 hours. */
export const MEASUREMENT_STEPS = { 24: 5, 168: 30, 720: 120 } as const;

export const measurementQuerySchema = z.strictObject({
  hours: z
    .enum(['24', '168', '720'])
    .default('24')
    .transform((value) => Number(value) as keyof typeof MEASUREMENT_STEPS),
});
export type MeasurementQuery = z.infer<typeof measurementQuerySchema>;

export const measurementsSchema = z.object({
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  stepMinutes: z.number().int(),
  /** Oldest first. A step without a point is a time without any sign of life. */
  points: z.array(
    z.object({
      at: z.iso.datetime(),
      /** The highest one in this step. */
      temperatureC: z.number().nullable(),
      /** The lowest one in this step. Null with a cable. */
      signalPercent: z.number().nullable(),
      diskFreeBytes: z.number().int(),
    }),
  ),
});
export type Measurements = z.infer<typeof measurementsSchema>;

// ---- Device: what the player software itself sends --------------------------------------------

/** How often a player reports, and after how much silence it counts as offline. */
export const HEARTBEAT_SECONDS = 30;
export const OFFLINE_AFTER_SECONDS = 90;

/** Crockford base32: no I, L, O or U, because people read this code from a screen and type it. */
export const PAIRING_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PAIRING_CODE_LENGTH = 8;

/** Sent by the dashboard: the code that the device shows. */
export const pairRequestSchema = z.strictObject({
  code: z
    .string()
    .max(40)
    .transform((value) =>
      value.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1'),
    )
    .pipe(z.string().regex(new RegExp(`^[${PAIRING_CODE_ALPHABET}]{${PAIRING_CODE_LENGTH}}$`))),
});
export type PairRequest = z.infer<typeof pairRequestSchema>;

/**
 * For a device without access. It shows the code, and stores the credential. That credential starts
 * to work once somebody has entered the code in the dashboard.
 */
export const pairingOfferSchema = z.object({
  code: z.string(),
  credential: z.string(),
  /** A duration, because the clock of a new device may be wrong. */
  expiresInSeconds: z.number().int(),
  /** The Ed25519 key that signs manifests, in base64. Accept only manifests signed with it. */
  manifestKey: z.string(),
});
export type PairingOffer = z.infer<typeof pairingOfferSchema>;

/** Sent once. The device must store the credential before it uses it. */
export const deviceCredentialSchema = z.object({ credential: z.string() });
export type DeviceCredential = z.infer<typeof deviceCredentialSchema>;

/** Codes that players send. Others can follow, so show an unknown one as such. */
export type PlayerProblem = 'screen_silent' | 'download_failed' | 'disk_full' | 'media_failed';

const codeSchema = z.string().regex(/^[a-z_]{1,50}$/);
const versionNumber = z.number().int().min(1).max(2_147_483_647);

const byteCount = z.number().int().min(0);

export const telemetrySchema = z.object({
  state: z.enum(['idle', 'playing', 'error']),
  softwareVersion: z.string().min(1).max(50),
  deviceModel: z.string().max(100).optional(),
  uptimeSeconds: z.number().int().min(0),
  diskFreeBytes: byteCount,
  diskTotalBytes: byteCount,
  temperatureC: z.number().nullable(),
  /** No network names, hardware addresses or public addresses: support does not need them. */
  network: z.object({
    type: z.enum(['ethernet', 'wifi', 'other']),
    signalPercent: z.number().min(0).max(100).optional(),
    localIp: z.union([z.ipv4(), z.ipv6()]).optional(),
  }),
  /** Left out by players from before sprint 6. */
  manifestVersion: versionNumber.nullable().optional(),
  /** What is on the screen at this moment. */
  playing: contentRefSchema.nullable().optional(),
  volume: volumeSchema.optional(),
  problem: codeSchema.nullable().optional(),
  /** Left out by players from before 0.19. */
  tv: tvStateSchema.optional(),
  waitsForNight: z.boolean().optional(),
});
export type Telemetry = z.infer<typeof telemetrySchema>;

/** Unknown fields are ignored, so a newer player still works with an older API. */
export const heartbeatSchema = telemetrySchema.extend({ sentAt: z.iso.datetime() });
export type Heartbeat = z.infer<typeof heartbeatSchema>;

export const heartbeatReplySchema = z.object({
  playerId: idSchema,
  heartbeatSeconds: z.number().int(),
  /** The credential is old: exchange it at POST /players/credential. */
  rotateCredential: z.boolean(),
  /** Repeated until acknowledged, so the player must remember the ids that it has handled. */
  commands: z.array(
    z.object({
      id: idSchema,
      type: commandTypeSchema,
      /** Only with set_volume. */
      volume: volumeSchema.optional(),
    }),
  ),
});
export type HeartbeatReply = z.infer<typeof heartbeatReplySchema>;

/** For screens that play in sync: the heartbeat is not precise enough. */
export const serverTimeSchema = z.object({ now: z.number() });
export type ServerTime = z.infer<typeof serverTimeSchema>;

export const commandResultSchema = z.strictObject({
  result: z.enum(['done', 'failed']),
  error: z.string().trim().min(1).max(200).optional(),
});
export type CommandResult = z.infer<typeof commandResultSchema>;

/** A JPEG that the player makes of its own page. */
export const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;

/** Which advertisement was shown, and for which booking. */
export const adRefSchema = z.object({
  bookingId: idSchema,
  campaignId: idSchema,
  creativeId: idSchema,
});
export type AdRef = z.infer<typeof adRefSchema>;

/** One item that was on the screen, or that should have been. */
export const playbackEventSchema = z
  .object({
    /** Made by the player. The same event can be sent again without being counted twice. */
    eventId: idSchema,
    manifestVersion: versionNumber,
    /** The playlist or layout that was planned, and the media in it. */
    contentType: contentTypeSchema,
    contentId: idSchema,
    mediaId: idSchema,
    startedAt: z.iso.datetime(),
    endedAt: z.iso.datetime(),
    /** interrupted: other content took over before the end. */
    result: z.enum(['completed', 'interrupted', 'error']),
    errorCode: codeSchema.nullable(),
    /** Only for an advertisement. */
    ad: adRefSchema.optional(),
  })
  .refine(({ startedAt, endedAt }) => Date.parse(endedAt) >= Date.parse(startedAt), {
    path: ['endedAt'],
    message: 'The end must not be before the start',
  });
export type PlaybackEvent = z.infer<typeof playbackEventSchema>;

export const MAX_EVENT_BATCH = 100;

export const playbackBatchSchema = z.strictObject({
  events: z.array(playbackEventSchema).min(1).max(MAX_EVENT_BATCH),
});
export type PlaybackBatch = z.infer<typeof playbackBatchSchema>;

export const playbackReceiptSchema = z.object({
  /** How many were new. The others had already arrived. */
  stored: z.number().int(),
});
export type PlaybackReceipt = z.infer<typeof playbackReceiptSchema>;

export const playerDetailSchema = playerSchema.extend({
  /** From the last heartbeat. */
  telemetry: telemetrySchema.nullable(),
  /** Newest first, at most 10. */
  commands: z.array(playerCommandSchema),
  /** The last one that was made, with a signed address that works for a short time. */
  screenshot: z.object({ url: z.url(), takenAt: z.iso.datetime() }).nullable(),
  playback: z.object({
    /** Items that were shown completely in the past 24 hours, as far as the player has reported. */
    completed: z.number().int(),
    lastAt: z.iso.datetime().nullable(),
    /** Items that could not be shown in the past 24 hours. Newest first, at most 5. */
    errors: z.array(
      z.object({
        at: z.iso.datetime(),
        mediaId: idSchema,
        mediaName: z.string().nullable(),
        errorCode: z.string().nullable(),
      }),
    ),
  }),
  /** Newest first, at most 10. The end is null while it lasts. */
  outages: z.array(z.object({ startedAt: z.iso.datetime(), endedAt: z.iso.datetime().nullable() })),
});
export type PlayerDetail = z.infer<typeof playerDetailSchema>;
