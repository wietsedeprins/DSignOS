import { z } from 'zod';

/** Liveness: the process is running and can answer HTTP requests. */
export const livenessSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
});

export type Liveness = z.infer<typeof livenessSchema>;

export const dependencyCheckSchema = z.object({
  status: z.enum(['up', 'down']),
  /** A service is still ready when a dependency that is not required is down. */
  required: z.boolean(),
});

export type DependencyCheck = z.infer<typeof dependencyCheckSchema>;

/** Readiness: the service can reach what it needs to do its work. */
export const readinessSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  service: z.string(),
  checks: z.object({
    database: dependencyCheckSchema,
    redis: dependencyCheckSchema,
    storage: dependencyCheckSchema,
  }),
});

export type Readiness = z.infer<typeof readinessSchema>;
