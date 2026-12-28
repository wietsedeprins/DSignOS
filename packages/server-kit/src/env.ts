import { z } from 'zod';

/** Settings that both the API and the worker need. */
export const infrastructureEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  /** Keeps the job queues of installations that share one Redis apart. */
  QUEUE_PREFIX: z
    .string()
    .regex(/^[\w-]+$/)
    .default('dsignos'),
  S3_ENDPOINT: z.url({ protocol: /^https?$/ }),
  /** The address of the same storage for browsers and players, when that is another one. */
  S3_PUBLIC_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  S3_REGION: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
});

export type InfrastructureEnv = z.infer<typeof infrastructureEnvSchema>;

export const portSchema = z.coerce.number().int().min(1).max(65535);

/**
 * Validates environment variables at startup. The error names the variables that are wrong and
 * never repeats their values, because they can be secrets.
 */
export function parseEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined>,
): z.infer<T> {
  const result = schema.safeParse(source);
  if (result.success) return result.data;

  const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
  throw new Error(
    `Missing or invalid environment variables: ${names.join(', ')}. See deploy/.env.example.`,
  );
}
