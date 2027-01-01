import { z } from 'zod';
import { pageSchema } from './common.js';

/** The pages of the public website. Anything else that somebody sends is refused. */
export const websitePageSchema = z.enum(['/', '/privacy.html']);
export type WebsitePage = z.infer<typeof websitePageSchema>;

/** The parts of the first page, in their order. Each is the id of a section in apps/site/index.html. */
export const websiteSectionSchema = z.enum(['horeca', 'winkels', 'evenementen', 'prijzen', 'demo']);
export type WebsiteSection = z.infer<typeof websiteSectionSchema>;

const sourceSchema = z
  .string()
  .toLowerCase()
  .regex(/^([a-z0-9-]+(\.[a-z0-9-]+)*)?$/)
  .max(100);
/** From the address of a link that the owner spread: `utm_source / utm_campaign`. */
const campaignSchema = z
  .string()
  .toLowerCase()
  .regex(/^[\p{L}\p{N} ._/+-]*$/u)
  .max(80);

/** Who it is. Only sent by visitors who agreed to cookies. The numbers are random. */
const whoSchema = z.strictObject({
  visitor: z.uuid(),
  visit: z.uuid(),
  /** Of the device, such as Europe/Brussels. Only the country is kept. */
  timeZone: z
    .string()
    .regex(/^[A-Za-z0-9_+/-]*$/)
    .max(50),
});
export type WebsiteWho = z.infer<typeof whoSchema>;
const who = whoSchema.optional();

/**
 * What the public website tells about a visit (`apps/site/src/visit.ts`). Without `who` it holds
 * nothing that points to a person: no address, no identifier, and of the previous page only the
 * website. Two such messages of one visitor cannot be connected.
 */
export const websiteEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('view'),
    page: websitePageSchema,
    /** The website that led here. Empty when there is none, and null within our own website. */
    source: sourceSchema.nullable(),
    campaign: campaignSchema.default(''),
    who,
  }),
  /** Somebody clicked to ask for a demo. Whether a mail or a call followed is not known. */
  z.strictObject({
    type: z.literal('demo'),
    way: z.enum(['mail', 'phone']),
    /** As with a view. Null when the visitor came here from another page of ours. */
    source: sourceSchema.nullable().default(null),
    campaign: campaignSchema.default(''),
    who,
  }),
  /** The other buttons: to the dashboard, and the one at the top that leads to the demo. */
  z.strictObject({ type: z.literal('click'), on: z.enum(['login', 'look']), who }),
  /** The first time that a page is closed or hidden. */
  z.strictObject({
    type: z.literal('leave'),
    page: websitePageSchema,
    /** How long it was visible. Somebody who leaves a page open all day says nothing. */
    seconds: z.number().int().min(0).max(1800),
    /** Only for the page that a visit began with. */
    visit: z
      .strictObject({
        /** Gone within ten seconds, without a click. */
        bounced: z.boolean(),
        sections: z
          .array(websiteSectionSchema)
          .max(websiteSectionSchema.options.length)
          .transform((seen) => [...new Set(seen)]),
      })
      .nullable(),
    who,
  }),
  /** A part of the first page was looked at. Only for the path of a visitor who agreed. */
  z.strictObject({ type: z.literal('section'), section: websiteSectionSchema, who: whoSchema }),
  /** Agreed to cookies, on a page that was already counted. */
  z.strictObject({
    type: z.literal('accept'),
    page: websitePageSchema,
    source: sourceSchema.nullable(),
    campaign: campaignSchema.default(''),
    who: whoSchema,
  }),
  /** Said no. With a visitor it is a change of mind, and what is known goes away. */
  z.strictObject({ type: z.literal('refuse'), visitor: z.uuid().nullable() }),
]);
export type WebsiteEvent = z.infer<typeof websiteEventSchema>;

/** What does not fit in the number of sources or campaigns that is kept for one day. */
export const OTHER_VALUES = '*';

/** Visits by how many seconds the first page was visible, each from this number on. */
export const DURATION_STEPS = [0, 10, 30, 60, 180] as const;

export const websiteStatsQuerySchema = z.object({
  days: z.enum(['7', '30', '90', '365']).default('30').transform(Number),
});
export type WebsiteStatsQuery = z.infer<typeof websiteStatsQuerySchema>;

const countSchema = z.number().int();
const totalsSchema = z.object({
  visits: countSchema,
  views: countSchema,
  demos: countSchema,
  /** Visits of which is known how they ended. Less than all of them: a browser can just stop. */
  measured: countSchema,
  /** Of those that were measured. */
  bounces: countSchema,
  /** That a page was visible, on average. Null when nothing was measured. */
  secondsPerPage: z.number().nullable(),
});
export type WebsiteTotals = z.infer<typeof totalsSchema>;

/** The largest first. */
const partsSchema = z.array(z.object({ value: z.string(), count: countSchema }));
export type WebsiteParts = z.infer<typeof partsSchema>;
/** With the clicks for a demo that came of it. */
const originsSchema = z.array(
  z.object({ value: z.string(), count: countSchema, demos: countSchema }),
);
export type WebsiteOrigins = z.infer<typeof originsSchema>;

/** Days and hours are those of Belgium, and today is the last one. */
export const websiteStatsSchema = z.object({
  totals: totalsSchema,
  /** The same number of days before these. */
  previous: totalsSchema,
  /** Every day of the period, also those without a visit. */
  days: z.array(z.object({ date: z.iso.date(), visits: countSchema })),
  /** Visits that began in each hour, from 0 to 23. */
  hours: z.array(countSchema).length(24),
  /** Where visits came from. Empty for a visit without a website before it. */
  sources: originsSchema,
  campaigns: originsSchema,
  /** How often each page was opened, and how long it was visible. */
  pages: z.array(
    z.object({ value: z.string(), count: countSchema, seconds: z.number().nullable() }),
  ),
  /** Measured visits that looked at each part of the first page for at least a second. */
  sections: partsSchema,
  /** Measured visits for each of DURATION_STEPS. */
  durations: partsSchema,
  /** `mail`, `phone`, `login` and `look`. */
  clicks: partsSchema,
  /** `phone`, `tablet` or `computer`, for each visit, like the three below. */
  devices: partsSchema,
  browsers: partsSchema,
  systems: partsSchema,
  /** Of the browser, as two or three letters. Empty when it does not say. */
  languages: partsSchema,
});
export type WebsiteStats = z.infer<typeof websiteStatsSchema>;

/** How long an answer about cookies counts, and so how long somebody is recognised. */
export const WEBSITE_COOKIE_DAYS = 180;

const visitorTotalsSchema = z.object({
  visitors: countSchema,
  /** Of those, who had been here before. */
  returning: countSchema,
  visits: countSchema,
  /** Visitors who clicked for a demo. */
  demos: countSchema,
});
export type WebsiteVisitorTotals = z.infer<typeof visitorTotalsSchema>;

const stepSchema = z.object({
  kind: z.enum(['page', 'section', 'click', 'demo']),
  value: z.string(),
});
export type WebsiteStep = z.infer<typeof stepSchema>;

/** Only about visitors who agreed to cookies. */
export const websiteVisitorStatsSchema = z.object({
  totals: visitorTotalsSchema,
  /** Null for a year, because visits are not kept long enough to compare. */
  previous: visitorTotalsSchema.nullable(),
  /** Of everybody: `yes`, `no`, and `withdrawn` for who said yes first. */
  consent: partsSchema,
  /** Visitors, by two letters. Empty when it is not known. */
  countries: originsSchema,
  /** What most visits looked like, from start to end. */
  routes: z.array(z.object({ steps: z.array(stepSchema), count: countSchema })),
  /** Until the first click for a demo, on average. Null without such a click. */
  beforeDemo: z.object({ visits: z.number(), days: z.number() }).nullable(),
});
export type WebsiteVisitorStats = z.infer<typeof websiteVisitorStatsSchema>;

export const websiteVisitsQuerySchema = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** Only the visits of this one. */
  visitor: z.uuid().optional(),
});
export type WebsiteVisitsQuery = z.infer<typeof websiteVisitsQuerySchema>;

export const websiteVisitSchema = z.object({
  id: z.uuid(),
  visitor: z.uuid(),
  /** 1 for the first visit of this visitor. */
  number: countSchema,
  startedAt: z.iso.datetime(),
  source: z.string(),
  campaign: z.string(),
  country: z.string(),
  device: z.string(),
  browser: z.string(),
  system: z.string(),
  language: z.string(),
  steps: z.array(stepSchema.extend({ seconds: countSchema.nullable() })),
});
export type WebsiteVisit = z.infer<typeof websiteVisitSchema>;
/** The newest first. */
export const websiteVisitPageSchema = pageSchema(websiteVisitSchema);
