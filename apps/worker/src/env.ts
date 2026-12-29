import { billingEnvSchema } from '@dsignos/billing';
import { infrastructureEnvSchema, mailEnvSchema, portSchema } from '@dsignos/server-kit';
import { z } from 'zod';

export const workerEnvSchema = infrastructureEnvSchema
  .extend(mailEnvSchema.shape)
  .extend(billingEnvSchema.shape)
  .extend({
    WORKER_PORT: portSchema.default(4100),
    /** The ClamAV daemon that scans uploads. Without it, media is marked as not scanned. */
    CLAMD_URL: z
      .literal('')
      .or(z.url({ protocol: /^tcp$/ }))
      .optional()
      .transform((value) => {
        if (!value) return undefined;
        const { hostname, port } = new URL(value);
        return { host: hostname, port: Number(port || 3310) };
      }),
  });

export type WorkerEnv = z.infer<typeof workerEnvSchema>;
