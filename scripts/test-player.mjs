// Pretends to be a player, to try pairing without a Raspberry Pi:
//   pnpm player:test <pairing code> [address of the API] [seconds between heartbeats]
// Its measurements are made up, and it only confirms commands without carrying them out. The
// credential stays in memory: after a restart you need a new code.
import { setTimeout as sleep } from 'node:timers/promises';

const [code, address = 'http://localhost:4000', interval] = process.argv.slice(2);
if (!code) {
  console.error(
    'Usage: pnpm player:test <pairing code> [address of the API] [seconds between heartbeats]',
  );
  process.exit(1);
}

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

const paired = await send('/pair', { code });
if (paired.status !== 201) {
  console.error(`Pairing failed: ${paired.body?.error?.message ?? paired.status}`);
  process.exit(1);
}
credential = paired.body.credential;
console.log(`Paired as player ${paired.body.playerId}. Stop with Ctrl+C.`);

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
