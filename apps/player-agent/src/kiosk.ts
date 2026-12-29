import { spawn } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { log } from './log.js';

/**
 * Runs Chromium full screen, and gives up when the page stops responding: systemd then starts
 * everything again. Runs as another user than the agent, so the browser cannot read its secrets.
 */
const address = `http://127.0.0.1:${process.env.DSIGNOS_PORT ?? '8750'}`;
const browser = process.env.DSIGNOS_BROWSER ?? 'chromium';
const profile = path.join(process.env.RUNTIME_DIRECTORY ?? '/tmp', 'chromium');

const CHECK_EVERY = 10_000;
const START_TIME = 90_000;
const SILENT_AFTER = 60_000;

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
  // A player has one page, on this device. Nothing here may go looking on the internet.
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

const child = spawn('cage', ['-d', '--', browser, ...FLAGS, `${address}/`], { stdio: 'inherit' });
child.on('error', (error) => {
  log(`Cannot start cage: ${error.message}`);
  process.exit(1);
});
child.on('exit', (code) => {
  log(`The browser stopped (${code ?? 'signal'})`);
  process.exit(1);
});
process.once('SIGTERM', () => {
  child.removeAllListeners('exit').once('exit', () => process.exit(0));
  child.kill();
});

await sleep(START_TIME);
for (;;) {
  const quiet = await silence();
  if (quiet !== null && quiet > SILENT_AFTER) {
    log('The page stopped responding');
    child.removeAllListeners('exit');
    child.kill();
    // systemd ends what is left of the browser.
    process.exit(1);
  }
  await sleep(CHECK_EVERY);
}
