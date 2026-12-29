import { z } from 'zod';
import { idSchema, nameSchema } from './common.js';
import { contentTypeSchema } from './content.js';

// ---- Dashboard: managing players and groups -------------------------------------------------

export const screenGroupSchema = z.object({
  id: idSchema,
  name: z.string(),
  playerCount: z.number().int(),
  createdAt: z.iso.datetime(),
});
export type ScreenGroup = z.infer<typeof screenGroupSchema>;

export const saveScreenGroupSchema = z.strictObject({ name: nameSchema });
export type SaveScreenGroup = z.infer<typeof saveScreenGroupSchema>;

/**
 * unpaired: no device yet. revoked: its device lost access and must be paired again.
 * online and offline follow from the last heartbeat.
 */
export const playerStatusSchema = z.enum(['unpaired', 'online', 'offline', 'revoked']);
export type PlayerStatus = z.infer<typeof playerStatusSchema>;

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
  createdAt: z.iso.datetime(),
});
export type Player = z.infer<typeof playerSchema>;

export const createPlayerSchema = z.strictObject({
  name: nameSchema,
  locationId: idSchema.nullable().default(null),
  screenGroupId: idSchema.nullable().default(null),
});
export type CreatePlayer = z.infer<typeof createPlayerSchema>;

export const updatePlayerSchema = z
  .strictObject({
    name: nameSchema,
    locationId: idSchema.nullable(),
    screenGroupId: idSchema.nullable(),
  })
  .partial();
export type UpdatePlayer = z.infer<typeof updatePlayerSchema>;

export const commandTypeSchema = z.enum(['refresh', 'reboot', 'screenshot']);
export type CommandType = z.infer<typeof commandTypeSchema>;

export const requestCommandSchema = z.strictObject({ type: commandTypeSchema });
export type RequestCommand = z.infer<typeof requestCommandSchema>;

export const playerCommandSchema = z.object({
  id: idSchema,
  type: commandTypeSchema,
  /** sent: the player has received it, but has not yet said how it went. */
  status: z.enum(['queued', 'sent', 'done', 'failed', 'expired']),
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type PlayerCommand = z.infer<typeof playerCommandSchema>;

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
  commands: z.array(z.object({ id: idSchema, type: commandTypeSchema })),
});
export type HeartbeatReply = z.infer<typeof heartbeatReplySchema>;

export const commandResultSchema = z.strictObject({
  result: z.enum(['done', 'failed']),
  error: z.string().trim().min(1).max(200).optional(),
});
export type CommandResult = z.infer<typeof commandResultSchema>;

/** One item that was on the screen, or that should have been. */
export const playbackEventSchema = z
  .object({
    /** Made by the player. The same event can be sent again without being counted twice. */
    eventId: idSchema,
    manifestVersion: z.number().int().min(1).max(2_147_483_647),
    /** The playlist or layout that was planned, and the media in it. */
    contentType: contentTypeSchema,
    contentId: idSchema,
    mediaId: idSchema,
    startedAt: z.iso.datetime(),
    endedAt: z.iso.datetime(),
    /** interrupted: other content took over before the end. */
    result: z.enum(['completed', 'interrupted', 'error']),
    errorCode: z
      .string()
      .regex(/^[a-z_]{1,50}$/)
      .nullable(),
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
});
export type PlayerDetail = z.infer<typeof playerDetailSchema>;
