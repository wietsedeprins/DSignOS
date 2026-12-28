import { z } from 'zod';
import { permissionSchema, platformRoleSchema, tenantRoleSchema } from './access.js';
import { emailSchema, idSchema } from './common.js';

export const PASSWORD_MIN_LENGTH = 12;

/** Length matters more than character classes. The maximum bounds the cost of hashing. */
export const newPasswordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(128);

export const loginRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const passwordResetRequestSchema = z.strictObject({ email: emailSchema });
export type PasswordResetRequest = z.infer<typeof passwordResetRequestSchema>;

export const passwordResetConfirmSchema = z.strictObject({
  token: z.string().min(1).max(200),
  password: newPasswordSchema,
});
export type PasswordResetConfirm = z.infer<typeof passwordResetConfirmSchema>;

export const currentUserSchema = z.object({
  user: z.object({
    id: idSchema,
    email: z.string(),
    displayName: z.string(),
    platformRole: platformRoleSchema,
  }),
  tenants: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      slug: z.string(),
      role: tenantRoleSchema,
      permissions: z.array(permissionSchema),
    }),
  ),
});
export type CurrentUser = z.infer<typeof currentUserSchema>;
