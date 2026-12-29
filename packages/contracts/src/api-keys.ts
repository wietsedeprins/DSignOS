import { z } from 'zod';
import type { Permission } from './access.js';
import { idSchema, nameSchema } from './common.js';

/** Every key starts with this, so that people and secret scanners recognise one. */
export const API_KEY_PREFIX = 'dsk_';
export const MAX_API_KEYS = 20;
export const MAX_API_KEY_DAYS = 365;

/** read: only look. operate: also change what screens show, sell and do. */
export const apiKeyAccessSchema = z.enum(['read', 'operate']);
export type ApiKeyAccess = z.infer<typeof apiKeyAccessSchema>;

const READ: readonly Permission[] = [
  'tenant:read',
  'locations:read',
  'players:read',
  'media:read',
  'content:read',
  'schedules:read',
];

/**
 * The most that a key may do. It never does more than the member who made it may do now. Emergency
 * messages, members, advertisements, invoices and other keys are left out on purpose.
 */
export const API_KEY_PERMISSIONS: Readonly<Record<ApiKeyAccess, readonly Permission[]>> = {
  read: READ,
  operate: [...READ, 'content:manage', 'schedules:manage', 'players:manage'],
};

export const createApiKeySchema = z.strictObject({
  name: nameSchema,
  access: apiKeyAccessSchema,
  days: z.number().int().min(1).max(MAX_API_KEY_DAYS),
});
export type CreateApiKey = z.infer<typeof createApiKeySchema>;

export const apiKeySchema = z.object({
  id: idSchema,
  name: z.string(),
  access: apiKeyAccessSchema,
  /** The last characters, to recognise it. */
  ending: z.string(),
  /** It stops when this person leaves the organisation. */
  createdBy: z.object({ id: idSchema, name: z.string() }),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  /** Exact to a few minutes. Null: never. */
  lastUsedAt: z.iso.datetime().nullable(),
});
export type ApiKey = z.infer<typeof apiKeySchema>;
export const apiKeysSchema = z.array(apiKeySchema);

/** The only moment at which the key itself can be seen: only its hash is stored. */
export const createdApiKeySchema = apiKeySchema.extend({ key: z.string() });
export type CreatedApiKey = z.infer<typeof createdApiKeySchema>;
