import { z } from 'zod';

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

/**
 * What the public website tells about a visit (`apps/site/src/visit.ts`). It holds nothing that
 * points to a person: no address, no identifier, and of the previous page only the website. Two
 * messages of one visitor cannot be connected.
 */
export const websiteEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('view'),
    page: websitePageSchema,
    /** The website that led here. Empty when there is none, and null within our own website. */
    source: sourceSchema.nullable(),
    campaign: campaignSchema.default(''),
  }),
  /** Somebody clicked to ask for a demo. Whether a mail or a call followed is not known. */
  z.strictObject({
    type: z.literal('demo'),
    way: z.enum(['mail', 'phone']),
    /** As with a view. Null when the visitor came here from another page of ours. */
    source: sourceSchema.nullable().default(null),
    campaign: campaignSchema.default(''),
  }),
  /** The other buttons: to the dashboard, and the one at the top that leads to the demo. */
  z.strictObject({ type: z.literal('click'), on: z.enum(['login', 'look']) }),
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
  }),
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
