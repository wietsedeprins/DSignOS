import { z } from 'zod';
import { tenantRoleSchema } from './access.js';
import { emailSchema, idSchema, nameSchema, timezoneSchema } from './common.js';
import { featureSchema } from './features.js';

/** Names the tenant a request is about. The API checks membership; the value itself proves nothing. */
export const TENANT_HEADER = 'X-Tenant-Id';

export const tenantStatusSchema = z.enum(['trial', 'active', 'suspended', 'closed']);

export const tenantSchema = z.object({
  id: idSchema,
  name: z.string(),
  slug: z.string(),
  status: tenantStatusSchema,
  defaultTimezone: z.string(),
  createdAt: z.iso.datetime(),
});
export type Tenant = z.infer<typeof tenantSchema>;

/** The customer that somebody works for, with what its subscription allows. */
export const currentTenantSchema = tenantSchema.extend({ features: z.array(featureSchema) });
export type CurrentTenant = z.infer<typeof currentTenantSchema>;

export const createTenantSchema = z.strictObject({
  name: nameSchema,
  slug: z
    .string()
    .min(2)
    .max(63)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lower case letters, digits and single hyphens'),
  defaultTimezone: timezoneSchema.default('Europe/Brussels'),
  owner: z.strictObject({ email: emailSchema, displayName: nameSchema }),
});
export type CreateTenant = z.infer<typeof createTenantSchema>;

export const updateTenantSchema = z
  .strictObject({ name: nameSchema, defaultTimezone: timezoneSchema })
  .partial();
export type UpdateTenant = z.infer<typeof updateTenantSchema>;

export const memberSchema = z.object({
  userId: idSchema,
  email: z.string(),
  displayName: z.string(),
  role: tenantRoleSchema,
  /** True until the member has chosen a password. */
  pending: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type Member = z.infer<typeof memberSchema>;

export const addMemberSchema = z.strictObject({
  email: emailSchema,
  /** Ignored when the address already has an account. */
  displayName: nameSchema,
  role: tenantRoleSchema,
});
export type AddMember = z.infer<typeof addMemberSchema>;

export const updateMemberSchema = z.strictObject({ role: tenantRoleSchema });
export type UpdateMember = z.infer<typeof updateMemberSchema>;
