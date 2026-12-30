import { z } from 'zod';

const isLocal = ({ hostname }: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

/** Encrypted, except to this machine itself during development. */
export function isSafeAddress(address: string): boolean {
  const url = new URL(address);
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLocal(url));
}

const configSchema = z.object({
  DSIGNOS_SERVER: z
    .url({ protocol: /^https?$/ })
    .refine(isSafeAddress, 'Must use https')
    .transform((value) => new URL(value).origin),
  DSIGNOS_STATE_DIR: z.string().min(1).default('/var/lib/dsignos'),
  DSIGNOS_RENDERER_DIR: z.string().min(1).default('/opt/dsignos/renderer'),
  DSIGNOS_PORT: z.coerce.number().int().min(0).max(65535).default(8750),
  /** For a screen that hangs on its side: how far the picture turns, clockwise. */
  DSIGNOS_ROTATION: z
    .enum(['0', '90', '180', '270'])
    .default('0')
    .transform((value) => Number(value) as 0 | 90 | 180 | 270),
  /** Only the systemd unit sets this, so that a test on a laptop never restarts it. */
  DSIGNOS_ALLOW_REBOOT: z
    .enum(['0', '1'])
    .default('0')
    .transform((value) => value === '1'),
  /** Also only in the unit: it changes the network of the whole computer. */
  DSIGNOS_WIFI_SETUP: z
    .enum(['0', '1'])
    .default('0')
    .transform((value) => value === '1'),
});

export function readConfig(source: Record<string, string | undefined>) {
  const result = configSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((it) => `${it.path.join('.')}: ${it.message}`);
    throw new Error(`Invalid configuration. ${problems.join('; ')}`);
  }
  const env = result.data;
  return {
    server: env.DSIGNOS_SERVER,
    stateDir: env.DSIGNOS_STATE_DIR,
    rendererDir: env.DSIGNOS_RENDERER_DIR,
    port: env.DSIGNOS_PORT,
    rotation: env.DSIGNOS_ROTATION,
    allowReboot: env.DSIGNOS_ALLOW_REBOOT,
    wifiSetup: env.DSIGNOS_WIFI_SETUP,
  };
}
export type Config = ReturnType<typeof readConfig>;
