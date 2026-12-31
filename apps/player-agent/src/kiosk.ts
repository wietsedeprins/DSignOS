import { execFile, spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { TvOrder } from '@dsignos/player-protocol';
import { log } from './log.js';
import { Tv } from './tv.js';

/**
 * Runs Chromium full screen, and gives up when the page stops responding: systemd then starts
 * everything again. Runs as another user than the agent, so the browser cannot read its secrets.
 */
const address = `http://127.0.0.1:${process.env.DSIGNOS_PORT ?? '8750'}`;
const browser = process.env.DSIGNOS_BROWSER ?? 'chromium';
/** In memory, and writable for this service. The one of the login session is not. */
const runtime = process.env.RUNTIME_DIRECTORY ?? process.env.XDG_RUNTIME_DIR ?? '/tmp';
const profile = path.join(runtime, 'chromium');

const CHECK_EVERY = 10_000;
const START_TIME = 90_000;
/** Cage must be there to turn a picture on or off. */
const TV_START_TIME = 5_000;
const SILENT_AFTER = 60_000;
const END_TIME = 3_000;
const TV_EVERY = 2_000;
const TV_LIMIT = 8_000;

const FLAGS = [
  '--kiosk',
  '--ozone-platform=wayland',
  '--autoplay-policy=no-user-gesture-required',
  '--no-first-run',
  '--noerrdialogs',
  '--hide-crash-restore-bubble',
  '--disable-session-crashed-bubble',
  '--disable-pinch',
  '--overscroll-history-navigation=0',
  '--password-store=basic',
  // The browser itself may not go looking on the internet. Only what a customer shows may, within
  // the limits of chromium-policy.json.
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--disable-default-apps',
  '--disable-extensions',
  '--disable-features=Translate,MediaRouter,OptimizationHints',
  '--disk-cache-size=1048576',
  `--user-data-dir=${profile}`,
];

/** Null when the agent does not answer. It restarts by itself, and the page waits for it. */
async function silence(): Promise<number | null> {
  try {
    const response = await fetch(`${address}/api/health`, { signal: AbortSignal.timeout(5_000) });
    const { silenceMs } = (await response.json()) as { silenceMs: number | null };
    return silenceMs ?? Infinity;
  } catch {
    return null;
  }
}

while ((await silence()) === null) await sleep(1_000);

const child = spawn('cage', ['-d', '--', browser, ...FLAGS, `${address}/`], {
  stdio: 'inherit',
  env: { ...process.env, XDG_RUNTIME_DIR: runtime },
  // Its own group, to end the browser together with it. The login session puts them outside the
  // reach of systemd.
  detached: true,
});

/** Ends everything, also when it no longer listens. */
async function end(code: number): Promise<never> {
  child.removeAllListeners('exit');
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    try {
      process.kill(-(child.pid ?? NaN), signal);
    } catch {
      break;
    }
    await sleep(END_TIME);
  }
  process.exit(code);
}
child.on('error', (error) => {
  log(`Cannot start cage: ${error.message}`);
  process.exit(1);
});
child.on('exit', (code) => {
  log(`The browser stopped (${code ?? 'signal'})`);
  void end(1);
});
process.once('SIGTERM', () => void end(0));

// ---- The television. Here and not in the agent, because this user may use the HDMI cable. ----------

const tv = new Tv({
  run: async (program, args) => {
    const names = await readdir(runtime);
    const display = names.find((name) => /^wayland-\d+$/.test(name)) ?? 'wayland-0';
    const env = { ...process.env, XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display };
    const { stdout } = await promisify(execFile)(program, args, { env, timeout: TV_LIMIT });
    return stdout;
  },
  adapters: async () =>
    (await readdir('/dev')).filter((name) => /^cec\d+$/.test(name)).map((name) => `/dev/${name}`),
  now: () => performance.now(),
  log,
});

async function followTv(): Promise<void> {
  for (;;) {
    try {
      const limit = () => AbortSignal.timeout(5_000);
      const response = await fetch(`${address}/api/tv`, { signal: limit() });
      await tv.follow((await response.json()) as TvOrder);
      await fetch(`${address}/api/tv`, {
        ...{ method: 'POST', headers: { 'Content-Type': 'application/json' } },
        ...{ body: JSON.stringify({ answer: tv.answer }), signal: limit() },
      });
    } catch {
      // The agent restarts by itself.
    }
    await sleep(TV_EVERY);
  }
}

await sleep(TV_START_TIME);
void followTv();
await sleep(START_TIME);
for (;;) {
  const quiet = await silence();
  if (quiet !== null && quiet > SILENT_AFTER) {
    log('The page stopped responding');
    await end(1);
  }
  await sleep(CHECK_EVERY);
}
