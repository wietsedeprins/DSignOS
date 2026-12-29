// Measures the API under load: heartbeats, manifests, playback events and the dashboard. Uses its own
// database, which it removes again, and its own API process. Takes about a minute.
//
//   pnpm infra:up && pnpm build && node scripts/load-test.mjs [players] [seconds per part]
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { Agent, request } from 'node:http';
import { cpus, totalmem } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { hashPassword } from '../database/dist/index.js';
import { createTemporaryDatabase } from '../database/test/temporary-database.ts';

process.loadEnvFile(new URL('../deploy/.env', import.meta.url).pathname);
const PLAYERS = Number(process.argv[2] ?? 1000);
const SECONDS = Number(process.argv[3] ?? 8);
const TENANTS = 20;
const CONNECTIONS = 50;
const PORT = 4777;
const ORIGIN = 'https://load.example.test';
const PASSWORD = 'a load test only';

const agent = new Agent({ keepAlive: true, maxSockets: CONNECTIONS });

function call(method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const text = body && JSON.stringify(body);
    const req = request(
      {
        ...{ agent, host: '127.0.0.1', port: PORT, method, path: `/api/v1${path}` },
        headers: {
          ...headers,
          ...(text && {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(text),
          }),
        },
      },
      (response) => {
        let answer = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => (answer += chunk));
        response.on('end', () =>
          resolve({ status: response.statusCode, headers: response.headers, text: answer }),
        );
      },
    );
    req.on('error', reject);
    req.end(text);
  });
}

async function must(method, path, options) {
  const answer = await call(method, path, options);
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${answer.text}`);
  return answer.text && JSON.parse(answer.text);
}

/** Customers with a published playlist, and players that are paired. */
async function fill(sql) {
  const passwordHash = await hashPassword(PASSWORD);
  const customers = [];
  for (let index = 0; index < TENANTS; index++) {
    const [tenantId, userId] = [randomUUID(), randomUUID()];
    const email = `${userId}@example.test`;
    await sql`INSERT INTO tenants (id, name, slug) VALUES (${tenantId}::uuid, 'Load', ${tenantId})`;
    await sql`INSERT INTO users (id, email, display_name, password_hash)
      VALUES (${userId}::uuid, ${email}, 'Load', ${passwordHash})`;
    await sql`INSERT INTO tenant_memberships (tenant_id, user_id, role)
      VALUES (${tenantId}::uuid, ${userId}::uuid, 'owner')`;
    const login = await call('POST', '/auth/login', {
      headers: { Origin: ORIGIN, 'X-Forwarded-For': `10.0.0.${index + 1}` },
      body: { email, password: PASSWORD },
    });
    if (login.status !== 204) throw new Error(`Login: ${login.status} ${login.text}`);
    const Cookie = login.headers['set-cookie'].map((one) => one.split(';')[0]).join('; ');
    const headers = { Origin: ORIGIN, Cookie, 'X-Tenant-Id': tenantId };

    const media = Array.from({ length: 10 }, () => randomUUID());
    for (const id of media) {
      const sha256 = createHash('sha256').update(id).digest('hex');
      await sql`INSERT INTO media_assets
          (id, tenant_id, name, mime_type, size_bytes, status, sha256, width, height)
        VALUES (${id}::uuid, ${tenantId}::uuid, 'M', 'image/png', 100, 'ready', ${sha256}, 1920, 1080)`;
      await sql`INSERT INTO media_files
          (tenant_id, asset_id, kind, object_key, mime_type, size_bytes, sha256, width, height)
        VALUES (${tenantId}::uuid, ${id}::uuid, 'original', ${id}, 'image/png', 100, ${sha256}, 1920, 1080)`;
    }
    const { id } = await must('POST', '/playlists', { headers, body: { name: 'P' } });
    const items = media.map((mediaId) => ({ mediaId }));
    await must('PATCH', `/playlists/${id}`, { headers, body: { items } });
    await must('POST', `/playlists/${id}/publish`, { headers });
    const content = { type: 'playlist', id };
    await must('PUT', '/default-content', {
      headers,
      body: { scope: { type: 'tenant' }, content },
    });
    customers.push({ tenantId, headers, playlistId: id, media });
  }
  const players = [];
  for (let index = 0; index < PLAYERS; index++) {
    const customer = customers[index % TENANTS];
    const [id, credential] = [randomUUID(), randomUUID()];
    const hash = createHash('sha256').update(credential).digest('hex');
    await sql`INSERT INTO players (id, tenant_id, name)
      VALUES (${id}::uuid, ${customer.tenantId}::uuid, 'Load')`;
    await sql`INSERT INTO player_credentials (tenant_id, player_id, credential_hash, confirmed_at)
      VALUES (${customer.tenantId}::uuid, ${id}::uuid, ${hash}, now())`;
    players.push({ customer, headers: { Authorization: `Bearer ${credential}` }, sentAt: 0 });
  }
  return { customers, players };
}

const results = [];
async function measure(name, work, times = Infinity) {
  const took = [];
  const failures = new Map();
  let next = 0;
  const start = performance.now();
  const one = async () => {
    while (performance.now() - start < SECONDS * 1000 && next < times) {
      const index = next++;
      const began = performance.now();
      const { status } = await work(index);
      took.push(performance.now() - began);
      if (status >= 300) failures.set(status, (failures.get(status) ?? 0) + 1);
    }
  };
  await Promise.all(Array.from({ length: CONNECTIONS }, one));
  const seconds = (performance.now() - start) / 1000;
  took.sort((a, b) => a - b);
  const at = (part) => `${took[Math.floor(took.length * part)].toFixed(0)} ms`;
  results.push({
    ...{ part: name, requests: took.length, 'per second': Math.round(took.length / seconds) },
    ...{ p50: at(0.5), p95: at(0.95), p99: at(0.99) },
    failures: [...failures].map(([status, count]) => `${count}x ${status}`).join(', ') || 'none',
  });
}

const database = await createTemporaryDatabase();
let api;
try {
  await database.prisma('migrate', 'deploy');
  let output = '';
  api = spawn('node', ['dist/main.js'], {
    cwd: new URL('../apps/api', import.meta.url).pathname,
    env: {
      ...process.env,
      ...{ NODE_ENV: 'production', DATABASE_URL: database.url, API_PORT: String(PORT) },
      ...{ TRUSTED_PROXIES: '1', WEB_ORIGIN: ORIGIN, QUEUE_PREFIX: `load-${randomUUID()}` },
      ...{ SMTP_URL: 'smtp://localhost:1', LOG_LEVEL: 'info' },
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [api.stdout, api.stderr]) {
    stream.on('data', (data) => (output = (output + data).slice(-2000)));
  }
  for (let tries = 0; ; tries++) {
    try {
      await call('GET', '/unknown');
      break;
    } catch (error) {
      if (tries > 100) throw new Error(`The API does not start: ${output}`, { cause: error });
      await sleep(200);
    }
  }

  const { createDatabase } = await import('../database/dist/index.js');
  const { default: pg } = await import(
    new URL('../database/node_modules/pg/lib/index.js', import.meta.url).href
  );
  const pool = new pg.Pool({ connectionString: database.url });
  const db = createDatabase(pool);
  const { customers, players } = await fill(db.$executeRaw.bind(db));
  await pool.query('ANALYZE');
  console.log(`${PLAYERS} players of ${TENANTS} customers, ${CONNECTIONS} connections`);
  console.log(
    `${cpus().length} cores, ${Math.round(totalmem() / 1024 ** 3)} GB, all on one machine\n`,
  );

  const player = (index) => players[index % players.length];
  // Everybody at once, as after a new publication or a power cut.
  await measure(
    'first manifest',
    (index) => call('GET', '/players/manifest', { headers: player(index).headers }),
    PLAYERS,
  );
  await measure('manifest, nothing new', (index) =>
    call('GET', '/players/manifest?have=1', { headers: player(index).headers }),
  );
  await measure('heartbeat', (index) => {
    const who = player(index);
    who.sentAt = Math.max(who.sentAt + 1, Date.now());
    return call('POST', '/players/heartbeat', {
      headers: who.headers,
      body: {
        ...{ sentAt: new Date(who.sentAt).toISOString(), state: 'playing' },
        ...{ softwareVersion: '1.0.0', uptimeSeconds: 60, diskFreeBytes: 10, diskTotalBytes: 20 },
        ...{
          temperatureC: 50,
          network: { type: 'wifi', signalPercent: 80, localIp: '192.168.1.20' },
        },
      },
    });
  });
  await measure('100 playback events', (index) => {
    const { headers, customer } = player(index);
    const now = Date.now();
    const events = Array.from({ length: 100 }, (_, at) => ({
      ...{ eventId: randomUUID(), manifestVersion: 1, contentType: 'playlist' },
      ...{ contentId: customer.playlistId, mediaId: customer.media[at % 10] },
      ...{ startedAt: new Date(now - 20_000).toISOString(), endedAt: new Date(now).toISOString() },
      ...{ result: 'completed', errorCode: null },
    }));
    return call('POST', '/players/events/playback', {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      body: { events },
    });
  });
  await measure('dashboard, list of players', (index) =>
    call('GET', '/players?limit=50', { headers: customers[index % TENANTS].headers }),
  );
  const { rows } = await pool.query('SELECT count(*)::int AS events FROM playback_events');
  await pool.end();
  console.table(results);
  console.log(`${rows[0].events} playback events stored`);
  if (results.some(({ failures }) => failures !== 'none')) process.exitCode = 1;
} finally {
  agent.destroy();
  if (api) {
    api.kill();
    await new Promise((done) => (api.exitCode === null ? api.once('exit', done) : done()));
  }
  await database.drop();
}
