import { z } from 'zod';
import { idSchema } from './common.js';

export const startSupportSchema = z.strictObject({
  tenantId: idSchema,
  /** The customer sees this in the audit log. */
  reason: z.string().trim().min(10).max(500),
  durationMinutes: z.number().int().min(5).max(240).default(60),
});
export type StartSupport = z.infer<typeof startSupportSchema>;

export const supportSessionSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  reason: z.string(),
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});
export type SupportSession = z.infer<typeof supportSessionSchema>;
