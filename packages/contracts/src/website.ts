import { z } from 'zod';

/** The pages of the public website. Anything else that somebody sends is refused. */
export const websitePageSchema = z.enum(['/', '/privacy.html']);
export type WebsitePage = z.infer<typeof websitePageSchema>;

/**
 * What the public website tells about a visit (`apps/site/src/visit.ts`). It holds nothing that
 * points to a person: no address, no identifier, and of the previous page only the website.
 */
export const websiteEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('view'),
    page: websitePageSchema,
    /** The website that led here. Empty when there is none, and null within our own website. */
    source: z
      .string()
      .toLowerCase()
      .regex(/^([a-z0-9-]+(\.[a-z0-9-]+)*)?$/)
      .max(100)
      .nullable(),
  }),
  /** Somebody clicked to ask for a demo. Whether a mail or a call followed is not known. */
  z.strictObject({ type: z.literal('demo'), way: z.enum(['mail', 'phone']) }),
]);
export type WebsiteEvent = z.infer<typeof websiteEventSchema>;

/** Sources beyond the number that is kept for one day. */
export const OTHER_SOURCES = '*';

export const websiteStatsQuerySchema = z.object({
  days: z.enum(['7', '30', '90', '365']).default('30').transform(Number),
});
export type WebsiteStatsQuery = z.infer<typeof websiteStatsQuerySchema>;

const countSchema = z.number().int();
const totalsSchema = z.object({ visits: countSchema, views: countSchema, demos: countSchema });
export type WebsiteTotals = z.infer<typeof totalsSchema>;

/** The largest first. */
const partsSchema = z.array(z.object({ value: z.string(), count: countSchema }));

/** Days are those of Belgium, and today is the last one. */
export const websiteStatsSchema = z.object({
  totals: totalsSchema,
  /** The same number of days before these. */
  previous: totalsSchema,
  /** Every day of the period, also those without a visit. */
  days: z.array(z.object({ date: z.iso.date(), visits: countSchema })),
  /** Where visits came from. Empty for a visit without a website before it. */
  sources: partsSchema,
  /** How often each page was opened. */
  pages: partsSchema,
  /** `phone` or `computer`, for each visit. */
  devices: partsSchema,
});
export type WebsiteStats = z.infer<typeof websiteStatsSchema>;
