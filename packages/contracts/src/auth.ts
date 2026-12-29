import { z } from 'zod';
import { permissionSchema, platformRoleSchema, tenantRoleSchema } from './access.js';
import { emailSchema, idSchema } from './common.js';

export const PASSWORD_MIN_LENGTH = 12;

/** Length matters more than character classes. The maximum bounds the cost of hashing. */
export const newPasswordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(128);

export const loginRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(128),
  /** From the authenticator app, or a recovery code. Leave out until the API asks for it. */
  code: z.string().trim().min(6).max(20).optional(),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** The code in the error envelope when the password was right and the second step is still to come. */
export const MFA_REQUIRED = 'MFA_REQUIRED';

export const mfaPasswordSchema = z.strictObject({ password: z.string().min(1).max(128) });
export type MfaPassword = z.infer<typeof mfaPasswordSchema>;

export const mfaCodeSchema = z.strictObject({ code: z.string().trim().min(6).max(20) });
export type MfaCode = z.infer<typeof mfaCodeSchema>;

export const mfaSetupSchema = z.object({
  /** To type into the app by hand. */
  secret: z.string(),
  /** The same as an otpauth:// address, for a QR code. */
  uri: z.string(),
});
export type MfaSetup = z.infer<typeof mfaSetupSchema>;

/** Shown once. Each works once, in place of a code from the app. */
export const mfaRecoverySchema = z.object({ recoveryCodes: z.array(z.string()) });
export type MfaRecovery = z.infer<typeof mfaRecoverySchema>;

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
  mfa: z.object({
    enabled: z.boolean(),
    /** Whether this login passed the second step. */
    verified: z.boolean(),
    /** True for staff: without the second step they reach nothing of the platform. */
    required: z.boolean(),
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
