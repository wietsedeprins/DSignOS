import { z } from 'zod';
import { idSchema } from './common.js';
import { tenantRoleSchema } from './access.js';

/** Who hears about a player that is silent, and after how long. */
export const outageSettingsSchema = z.object({
  offlineAfterMinutes: z.number().int(),
  /** Everybody who may see players. */
  members: z.array(
    z.object({
      userId: idSchema,
      displayName: z.string(),
      email: z.string(),
      role: tenantRoleSchema,
      receivesMail: z.boolean(),
    }),
  ),
});
export type OutageSettings = z.infer<typeof outageSettingsSchema>;

export const saveOutageSettingsSchema = z.strictObject({
  offlineAfterMinutes: z.number().int().min(2).max(1440),
  /** Members who get an email. The others no longer do. */
  recipientIds: z.array(idSchema).max(100),
});
export type SaveOutageSettings = z.infer<typeof saveOutageSettingsSchema>;
