import { Agent } from './agent.js';
import { readConfig } from './config.js';
import { log } from './log.js';
import { notifySystemd } from './watchdog.js';

declare const __VERSION__: string;

const HEALTH_EVERY = 10 * 60_000;
const ALIVE_EVERY = 20_000;
/** A round has a time limit on every request. Longer than this means that it hangs. */
const ROUND_LIMIT = 15 * 60_000;

const agent = new Agent(readConfig(process.env), __VERSION__);
log(`DSignOS player ${__VERSION__}: screen on ${await agent.start()}`);
notifySystemd('READY=1');
setInterval(() => {
  if (performance.now() - agent.lastRoundAt < ROUND_LIMIT) notifySystemd('WATCHDOG=1');
}, ALIVE_EVERY);
setInterval(() => log(`Health: ${agent.health()}`), HEALTH_EVERY);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void agent.stop().finally(() => process.exit(0)));
}
