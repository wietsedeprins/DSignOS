import { z } from 'zod';
import { emailSchema, idSchema, nameSchema, timezoneSchema } from './common.js';
import { orientationSchema } from './layouts.js';
import { mediaSchema } from './media.js';
import { targetSchema } from './schedules.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// ---- Places for advertisements ---------------------------------------------------------------

/** From three seconds to two minutes. */
const adDurationSchema = z.number().int().min(3_000).max(120_000);

export const adPlacementSchema = z.object({
  id: idSchema,
  name: z.string(),
  orientation: orientationSchema,
  /** How long an image is shown, and the longest video that fits. */
  durationMs: z.number().int(),
  /** The playlists that hold it, in their draft or in what screens show. */
  playlists: z.array(z.object({ id: idSchema, name: z.string() })),
  bookingCount: z.number().int(),
});
export type AdPlacement = z.infer<typeof adPlacementSchema>;

export const createAdPlacementSchema = z.strictObject({
  name: nameSchema,
  orientation: orientationSchema,
  durationMs: adDurationSchema,
});
export type CreateAdPlacement = z.infer<typeof createAdPlacementSchema>;

export const updateAdPlacementSchema = createAdPlacementSchema.partial();
export type UpdateAdPlacement = z.infer<typeof updateAdPlacementSchema>;

/** Why an advertisement cannot play in a place. */
export const adMisfitSchema = z.enum(['orientation', 'too_long']);
export type AdMisfit = z.infer<typeof adMisfitSchema>;

/** Null when it fits. A square image fits everywhere. */
export function adMisfit(
  media: { width: number | null; height: number | null; durationMs: number | null },
  placement: { orientation: string; durationMs: number },
): AdMisfit | null {
  const [width, height] = [media.width ?? 0, media.height ?? 0];
  const actual = width === height ? null : width > height ? 'landscape' : 'portrait';
  if (actual !== null && actual !== placement.orientation) return 'orientation';
  return (media.durationMs ?? 0) > placement.durationMs + AD_LENGTH_MARGIN ? 'too_long' : null;
}
/** A video of "ten seconds" is often a few frames longer. */
export const AD_LENGTH_MARGIN = 500;

// ---- Advertisers -----------------------------------------------------------------------------

export const advertiserStatusSchema = z.enum(['pending', 'approved', 'blocked']);
export type AdvertiserStatus = z.infer<typeof advertiserStatusSchema>;

export const advertiserSchema = z.object({
  id: idSchema,
  name: z.string(),
  vatNumber: z.string().nullable(),
  contactEmail: z.string().nullable(),
  status: advertiserStatusSchema,
  campaignCount: z.number().int(),
});
export type Advertiser = z.infer<typeof advertiserSchema>;

const advertiserFields = z.strictObject({
  name: nameSchema,
  vatNumber: z.string().trim().min(1).max(30).nullable(),
  contactEmail: emailSchema.nullable(),
});
export const createAdvertiserSchema = advertiserFields.partial({
  vatNumber: true,
  contactEmail: true,
});
export type CreateAdvertiser = z.infer<typeof createAdvertiserSchema>;

export const updateAdvertiserSchema = advertiserFields.partial();
export type UpdateAdvertiser = z.infer<typeof updateAdvertiserSchema>;

export const judgeAdvertiserSchema = z.strictObject({
  status: advertiserStatusSchema.exclude(['pending']),
});
export type JudgeAdvertiser = z.infer<typeof judgeAdvertiserSchema>;

// ---- Campaigns -------------------------------------------------------------------------------

/** What people decided about a campaign. */
export const campaignStatusSchema = z.enum([
  'draft',
  'submitted',
  'approved',
  'rejected',
  'paused',
]);
export type CampaignStatus = z.infer<typeof campaignStatusSchema>;

/** The same, with what follows from the bookings for an approved campaign. */
export const campaignPhaseSchema = z.enum([
  ...campaignStatusSchema.exclude(['approved']).options,
  'scheduled',
  'active',
  'completed',
]);
export type CampaignPhase = z.infer<typeof campaignPhaseSchema>;

export const campaignSchema = z.object({
  id: idSchema,
  name: z.string(),
  reference: z.string().nullable(),
  advertiser: z.object({ id: idSchema, name: z.string(), status: advertiserStatusSchema }),
  status: campaignStatusSchema,
  phase: campaignPhaseSchema,
  rejectionReason: z.string().nullable(),
  /** Of all bookings together. Null without bookings. */
  firstDate: z.iso.date().nullable(),
  lastDate: z.iso.date().nullable(),
  /** Null without bookings, or when one of them has no limit. */
  bookedPlays: z.number().int().nullable(),
  /** Verified plays, as far as screens have reported them. */
  plays: z.number().int(),
});
export type Campaign = z.infer<typeof campaignSchema>;

export const creativeStatusSchema = z.enum(['pending', 'approved', 'rejected']);
export type CreativeStatus = z.infer<typeof creativeStatusSchema>;

export const creativeSchema = z.object({
  id: idSchema,
  media: mediaSchema,
  status: creativeStatusSchema,
  rejectionReason: z.string().nullable(),
  plays: z.number().int(),
});
export type Creative = z.infer<typeof creativeSchema>;

const dateSchema = z.iso.date();
const clockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 09:05');

export const saveBookingSchema = z
  .strictObject({
    placementId: idSchema,
    targets: z.array(targetSchema).min(1).max(200),
    timezone: timezoneSchema,
    firstDate: dateSchema,
    lastDate: dateSchema,
    /** 1 is Monday and 7 is Sunday. */
    weekdays: z
      .array(z.number().int().min(1).max(7))
      .min(1)
      .max(7)
      .transform((days) => [...new Set(days)].sort()),
    startTime: clockSchema,
    /** Not later than the start means: on the next day. So 00:00 to 00:00 is a whole day. */
    endTime: clockSchema,
    /** On all screens together. Null: as often as there is room. */
    maxPlays: z.number().int().min(1).max(100_000_000).nullable().default(null),
    /** On each screen. */
    maxPlaysPerDay: z.number().int().min(1).max(100_000).nullable().default(null),
  })
  .superRefine(({ firstDate, lastDate, targets }, context) => {
    const problem = (path: string, message: string) =>
      context.addIssue({ code: 'custom', path: [path], message });
    const days = (Date.parse(lastDate) - Date.parse(firstDate)) / DAY_MS;
    if (days < 0) problem('lastDate', 'The last date is before the first');
    if (days > 366) problem('lastDate', 'A booking can last at most a year');
    if (new Set(targets.map(({ id }) => id)).size < targets.length) {
      problem('targets', 'A target occurs twice');
    }
  });
export type SaveBooking = z.infer<typeof saveBookingSchema>;

export const bookingSchema = z.object({
  id: idSchema,
  placement: adPlacementSchema.pick({ id: true, name: true, orientation: true, durationMs: true }),
  targets: z.array(targetSchema.extend({ name: z.string() })),
  timezone: z.string(),
  firstDate: z.string(),
  lastDate: z.string(),
  weekdays: z.array(z.number().int()),
  startTime: z.string(),
  endTime: z.string(),
  maxPlays: z.number().int().nullable(),
  maxPlaysPerDay: z.number().int().nullable(),
  plays: z.number().int(),
  /** How many screens have received it. */
  screenCount: z.number().int(),
  finished: z.boolean(),
});
export type Booking = z.infer<typeof bookingSchema>;

/** Why less will play than somebody may expect. Nothing here stops a campaign. */
export const campaignWarningSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('advertiser_not_approved') }),
  z.object({ type: z.literal('no_approved_creative') }),
  /** No playlist that screens can show has this place. */
  z.object({ type: z.literal('placement_unused'), placement: z.string() }),
  z.object({ type: z.literal('no_screens'), placement: z.string() }),
  z.object({
    type: z.literal('misfit'),
    creative: z.string(),
    placement: z.string(),
    reason: adMisfitSchema,
  }),
]);
export type CampaignWarning = z.infer<typeof campaignWarningSchema>;

export const campaignDetailSchema = campaignSchema.extend({
  creatives: z.array(creativeSchema),
  bookings: z.array(bookingSchema),
  warnings: z.array(campaignWarningSchema),
});
export type CampaignDetail = z.infer<typeof campaignDetailSchema>;

const referenceSchema = z.string().trim().min(1).max(120).nullable();

export const createCampaignSchema = z.strictObject({
  name: nameSchema,
  advertiserId: idSchema,
  reference: referenceSchema.optional(),
});
export type CreateCampaign = z.infer<typeof createCampaignSchema>;

export const updateCampaignSchema = z
  .strictObject({ name: nameSchema, reference: referenceSchema })
  .partial();
export type UpdateCampaign = z.infer<typeof updateCampaignSchema>;

const reasonSchema = z.string().trim().min(1).max(500);

/** Approving and rejecting need the permission `ads:approve`. */
export const campaignStepSchema = z.discriminatedUnion('step', [
  z.strictObject({ step: z.literal('submit') }),
  z.strictObject({ step: z.literal('approve') }),
  z.strictObject({ step: z.literal('reject'), reason: reasonSchema }),
  z.strictObject({ step: z.literal('pause') }),
  z.strictObject({ step: z.literal('resume') }),
]);
export type CampaignStep = z.infer<typeof campaignStepSchema>;

export const addCreativeSchema = z.strictObject({ mediaId: idSchema });
export type AddCreative = z.infer<typeof addCreativeSchema>;

export const judgeCreativeSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('approved') }),
  z.strictObject({ status: z.literal('rejected'), reason: reasonSchema }),
]);
export type JudgeCreative = z.infer<typeof judgeCreativeSchema>;

// ---- Proof of play ---------------------------------------------------------------------------

export const reportGroupSchema = z.enum(['campaign', 'creative', 'screen', 'location', 'day']);
export type ReportGroup = z.infer<typeof reportGroupSchema>;

const reportFields = z.strictObject({
  /** Dates in the time zone of the tenant. Both are included. */
  from: dateSchema,
  to: dateSchema,
  campaignId: idSchema.optional(),
});
const inOrder = ({ from, to }: { from: string; to: string }) => {
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS;
  return days >= 0 && days <= 366;
};
const orderProblem = { path: ['to'], message: 'Ask for at most a year, in the right order' };

export const reportExportQuerySchema = reportFields.refine(inOrder, orderProblem);
export type ReportExportQuery = z.infer<typeof reportExportQuerySchema>;

export const reportQuerySchema = reportFields
  .extend({ groupBy: reportGroupSchema.default('campaign') })
  .refine(inOrder, orderProblem);
export type ReportQuery = z.infer<typeof reportQuerySchema>;

const reportCounts = {
  /**
   * Verified plays: the player showed the advertisement from start to end. It does not say how many
   * people saw it.
   */
  plays: z.number().int(),
  /** Started, but other content took over. */
  interrupted: z.number().int(),
  /** Could not be shown. */
  failed: z.number().int(),
  /** Of the verified plays together. */
  playedMs: z.number().int(),
};

export const reportSchema = z.object({
  timezone: z.string(),
  totals: z.object(reportCounts),
  rows: z.array(
    z.object({
      /** Null for a day, and for a screen without a location. */
      id: idSchema.nullable(),
      /** The date for a day. Null for something that was deleted, or without a location. */
      name: z.string().nullable(),
      ...reportCounts,
    }),
  ),
});
export type Report = z.infer<typeof reportSchema>;
