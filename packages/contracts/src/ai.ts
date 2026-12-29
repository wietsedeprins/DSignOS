import { z } from 'zod';
import { idSchema } from './common.js';
import { canvasSideSchema, layoutDetailSchema, MAX_ELEMENTS } from './layouts.js';

/** Codes in the error envelope. */
export const AI_OFF = 'AI_OFF';
/** The customer has used everything for this month. */
export const AI_USED_UP = 'AI_USED_UP';
/** No usable answer: the provider is down or busy, or refused. */
export const AI_FAILED = 'AI_FAILED';

/** What a customer can still ask this month. Every request counts as one, whatever its size. */
export const aiStatusSchema = z.object({
  available: z.boolean(),
  usedThisMonth: z.number().int(),
  monthlyLimit: z.number().int(),
});
export type AiStatus = z.infer<typeof aiStatusSchema>;

export const describeLayoutSchema = z.strictObject({
  description: z.string().trim().min(10).max(1000),
  width: canvasSideSchema,
  height: canvasSideSchema,
});
export type DescribeLayout = z.infer<typeof describeLayoutSchema>;

/**
 * A proposal. Nothing is stored: whoever likes it makes a layout of it like of any other design. A
 * zone without content is a place for a picture, video or playlist that still has to be chosen.
 */
export const layoutProposalSchema = layoutDetailSchema.pick({
  name: true,
  width: true,
  height: true,
  background: true,
  zones: true,
});
export type LayoutProposal = z.infer<typeof layoutProposalSchema>;

export const aiLanguageSchema = z.enum(['nl', 'fr', 'de', 'en', 'es', 'it']);
export type AiLanguage = z.infer<typeof aiLanguageSchema>;

export const MAX_AI_TEXT = 2_000;
/** Of all texts in one request together. */
export const MAX_AI_TEXTS_LENGTH = 8_000;

export const rewriteTextsSchema = z
  .strictObject({
    texts: z.array(z.string().trim().min(1).max(MAX_AI_TEXT)).min(1).max(MAX_ELEMENTS),
    task: z.discriminatedUnion('type', [
      /** Spelling, and clearer or more inviting words. The language stays the same. */
      z.strictObject({ type: z.literal('improve') }),
      z.strictObject({ type: z.literal('shorten') }),
      z.strictObject({ type: z.literal('translate'), language: aiLanguageSchema }),
    ]),
    /** What fits in the field that each text comes from. */
    maxLength: z.number().int().min(20).max(MAX_AI_TEXT),
  })
  .refine(({ texts }) => texts.join('').length <= MAX_AI_TEXTS_LENGTH, {
    path: ['texts'],
    message: `Together at most ${MAX_AI_TEXTS_LENGTH} characters`,
  });
export type RewriteTexts = z.infer<typeof rewriteTextsSchema>;

/** One for each text, in the same order. */
export const rewrittenTextsSchema = z.object({
  texts: z.array(
    z.object({
      text: z.string(),
      /** A number, such as a price or an hour, was added, changed or left out. Somebody must look. */
      numbersDiffer: z.boolean(),
    }),
  ),
});
export type RewrittenTexts = z.infer<typeof rewrittenTextsSchema>;

/** What each customer asked in one month, for who pays the provider. */
export const aiUsageSchema = z.array(
  z.object({
    tenant: z.object({ id: idSchema, name: z.string() }),
    requests: z.number().int(),
    inputTokens: z.number().int(),
    outputTokens: z.number().int(),
  }),
);
export type AiUsage = z.infer<typeof aiUsageSchema>;

export const aiUsageQuerySchema = z.object({
  /** In UTC, like the limit. */
  month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/),
});
export type AiUsageQuery = z.infer<typeof aiUsageQuerySchema>;
