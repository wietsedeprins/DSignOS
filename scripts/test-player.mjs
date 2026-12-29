// Pretends to be a player, to try pairing without a Raspberry Pi:
//   pnpm player:test [address of the API] [seconds between heartbeats]
// It shows a code to enter in the dashboard. Its measurements are made up, and it only confirms
// commands without carrying them out. For a real screen, use `pnpm player:dev`. The credential stays in memory: a restart gives a new code.
import { setTimeout as sleep } from 'node:timers/promises';

const [address = 'http://localhost:4000', interval] = process.argv.slice(2);

const startedAt = Date.now();
let credential;
/** Difference with the clock of the server, for a device whose own clock is wrong. */
let clockOffset = 0;

async function send(path, body) {
  const response = await fetch(new URL(`/api/v1/players${path}`, address), {
    method: 'POST',
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(credential && { Authorization: `Bearer ${credential}` }),
    },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  return {
    status: response.status,
    date: response.headers.get('date'),
    body: text ? JSON.parse(text) : null,
  };
}

function heartbeat() {
  return send('/heartbeat', {
    sentAt: new Date(Date.now() + clockOffset).toISOString(),
    state: 'idle',
    softwareVersion: 'test-player',
    deviceModel: 'Testplayer',
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    diskFreeBytes: 20_000_000_000,
    diskTotalBytes: 32_000_000_000,
    temperatureC: 48.5,
    network: { type: 'ethernet' },
  });
}

/** Shows codes until one is entered: from then on the credential works. */
async function pair() {
  for (;;) {
    credential = undefined;
    const offer = await send('/pairing-codes');
    if (offer.status !== 201) {
      console.error(`No pairing code: ${offer.body?.error?.message ?? offer.status}`);
      process.exit(1);
    }
    credential = offer.body.credential;
    console.log(`Enter this code in the dashboard: ${offer.body.code}`);
    const expiresAt = performance.now() + offer.body.expiresInSeconds * 1000;
    // One look after the end too: the code may have been entered at the last moment.
    for (let last = false; !last;) {
      await sleep(3_000);
      last = performance.now() > expiresAt;
      // Any answer but 401 means that the credential works. The loop below handles the rest.
      if ((await heartbeat()).status !== 401) return;
    }
  }
}

await pair();
console.log('Paired. Stop with Ctrl+C.');

const handled = new Map();
let pause = Number(interval) || 30;
for (;;) {
  try {
    const { status, date, body } = await heartbeat();
    if (status === 401) {
      console.error('This player no longer has access.');
      process.exit(2);
    }
    if (status === 409 && date) {
      clockOffset = Date.parse(date) - Date.now();
      console.log('Heartbeat refused, clock corrected.');
    } else if (status !== 200) {
      console.log(`Heartbeat failed: HTTP ${status}`);
    } else {
      if (!interval) pause = body.heartbeatSeconds;
      console.log('Heartbeat accepted.');
      for (const { id, type } of body.commands) {
        // A command comes again until the answer arrives, but must be handled only once.
        if (!handled.has(id)) {
          handled.set(
            id,
            type === 'screenshot'
              ? { result: 'failed', error: 'The test player has no screen.' }
              : { result: 'done' },
          );
        }
        const answer = await send(`/commands/${id}/ack`, handled.get(id));
        console.log(`Command ${type}: ${handled.get(id).result} (HTTP ${answer.status})`);
      }
      if (body.rotateCredential) {
        const renewed = await send('/credential');
        if (renewed.status === 201) credential = renewed.body.credential;
        console.log(`Credential renewal: HTTP ${renewed.status}`);
      }
    }
  } catch (error) {
    console.log(`No connection: ${error.message}`);
  }
  await sleep(pause * 1000);
}
