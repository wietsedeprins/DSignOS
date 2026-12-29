import { billingEnvSchema } from '@dsignos/billing';
import { infrastructureEnvSchema, mailEnvSchema, portSchema } from '@dsignos/server-kit';
import { z } from 'zod';

export const apiEnvSchema = infrastructureEnvSchema
  .extend(mailEnvSchema.shape)
  .extend(billingEnvSchema.shape)
  .extend({
    API_PORT: portSchema.default(4000),
    TRUSTED_PROXIES: z.coerce.number().int().min(0).max(5).default(0),
    /** Random. Changing it means that every player must be paired again. */
    MANIFEST_SIGNING_SECRET: z.string().min(32),
    /** Random. Encrypts the keys of authenticator apps; without it, everybody must set theirs up again. */
    MFA_SECRET_KEY: z.string().min(32),
    /** The key for the free photos of Pexels. Without it, searching for photos is switched off. */
    PEXELS_API_KEY: z.string().optional(),
    /** The key of Anthropic. Without it, everything that needs an AI provider is switched off. */
    ANTHROPIC_API_KEY: z.string().optional(),
    /** How often each customer may ask the AI something in a month. */
    AI_MONTHLY_REQUESTS: z.coerce.number().int().min(0).max(100_000).default(200),
  })
  .refine((env) => env.NODE_ENV !== 'production' || env.WEB_ORIGIN.startsWith('https://'), {
    path: ['WEB_ORIGIN'],
    message: 'Must use https in production',
  });

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const API_ENV = Symbol('API_ENV');
