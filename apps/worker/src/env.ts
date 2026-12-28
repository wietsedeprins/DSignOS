import { infrastructureEnvSchema, portSchema } from '@dsignos/server-kit';
import type { z } from 'zod';

export const workerEnvSchema = infrastructureEnvSchema.extend({
  WORKER_PORT: portSchema.default(4100),
});

export type WorkerEnv = z.infer<typeof workerEnvSchema>;
