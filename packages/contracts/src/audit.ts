import { z } from 'zod';
import { idSchema, pageQuerySchema } from './common.js';

export const auditEntrySchema = z.object({
  /** A 64-bit number, as text because JSON numbers cannot hold every value. */
  id: z.string(),
  actorUserId: idSchema.nullable(),
  /** Filled in when a player did this itself. */
  actorPlayerId: idSchema.nullable(),
  /** Filled in when `actorUserId` did not do this in the dashboard, but a key of theirs did. */
  actorApiKeyId: idSchema.nullable(),
  action: z.string(),
  resourceType: z.string(),
  resourceId: idSchema.nullable(),
  /** Filled in when platform staff did this in support mode. */
  supportReason: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const auditQuerySchema = pageQuerySchema.extend({
  cursor: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;
