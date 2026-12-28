// Checks the full Docker stack from the outside, through Caddy on https://localhost.
import { request } from 'node:https';
import { setTimeout as sleep } from 'node:timers/promises';

function get(path) {
  return new Promise((resolve, reject) => {
    // Caddy signs the localhost certificate with its own CA, which this machine does not trust.
    const options = { host: 'localhost', path, rejectUnauthorized: false, timeout: 5_000 };
    const req = request(options, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => (body += chunk));
      response.on('end', () => resolve({ status: response.statusCode, body }));
    });
    req.on('timeout', () => req.destroy(new Error('No answer within 5 s')));
    req.on('error', reject);
    req.end();
  });
}

async function check(name, path, accept) {
  const deadline = Date.now() + 60_000;
  let last;
  do {
    try {
      const response = await get(path);
      if (accept(response)) {
        console.log(`ok    ${name}`);
        return;
      }
      last = `HTTP ${response.status}: ${response.body.slice(0, 300)}`;
    } catch (error) {
      last = error.message || error.code;
    }
    await sleep(1_000);
  } while (Date.now() < deadline);
  console.error(`FAIL  ${name}: ${last}`);
  process.exitCode = 1;
}

await check(
  'dashboard shows database, Redis and storage as reachable',
  '/',
  ({ status, body }) => status === 200 && body.split('<dd>Bereikbaar</dd>').length === 4,
);
await check(
  'API answers under /api with the error envelope',
  '/api/v1/unknown',
  ({ status, body }) => status === 404 && JSON.parse(body).error.code === 'NOT_FOUND',
);
