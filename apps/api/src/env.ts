import { infrastructureEnvSchema, portSchema } from '@dsignos/server-kit';
import { z } from 'zod';

export const apiEnvSchema = infrastructureEnvSchema
  .extend({
    API_PORT: portSchema.default(4000),
    WEB_ORIGIN: z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).origin),
    TRUSTED_PROXIES: z.coerce.number().int().min(0).max(5).default(0),
    SMTP_URL: z.url({ protocol: /^smtps?$/ }),
    MAIL_FROM: z.string().min(3),
    /** Random. Changing it means that every player must be paired again. */
    MANIFEST_SIGNING_SECRET: z.string().min(32),
  })
  .refine((env) => env.NODE_ENV !== 'production' || env.WEB_ORIGIN.startsWith('https://'), {
    path: ['WEB_ORIGIN'],
    message: 'Must use https in production',
  });

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const API_ENV = Symbol('API_ENV');
