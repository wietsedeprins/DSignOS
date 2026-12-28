import { infrastructureEnvSchema, portSchema } from '@dsignos/server-kit';
import type { z } from 'zod';

export const apiEnvSchema = infrastructureEnvSchema.extend({ API_PORT: portSchema.default(4000) });

export type ApiEnv = z.infer<typeof apiEnvSchema>;
