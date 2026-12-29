import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowsEmbedding, checkRadio, checkStream, checkWebPage } from './address-check.js';
import { type FetchPolicy, isPublicAddress } from './safe-fetch.js';

it.each([
  ['', '', true],
  ['DENY', '', false],
  ['sameorigin', '', false],
  // Browsers ignore this one.
  ['ALLOW-FROM https://a.example', '', true],
  ['', "default-src 'self'", true],
  ['', "frame-ancestors 'self'", false],
  ['', "frame-ancestors 'none'", false],
  ['', 'default-src x; frame-ancestors https:', false],
  ['', 'frame-ancestors *', true],
  // The newer rule wins.
  ['DENY', 'frame-ancestors *', true],
  ['', "frame-ancestors *, frame-ancestors 'self'", false],
])('reads who may show a page from %j and %j', (options, policy, expected) => {
  expect(allowsEmbedding(options, policy)).toBe(expected);
});

const ANSWERS: Record<string, [headers: Record<string, string>, body: string | null]> = {
  '/page': [{ 'content-type': 'text/html' }, '<p>'],
  '/closed': [{ 'x-frame-options': 'DENY' }, '<p>'],
  '/open.m3u8': [{ 'access-control-allow-origin': '*' }, '#EXTM3U\n'],
  '/ours.m3u8': [{ 'access-control-allow-origin': 'http://127.0.0.1:8750' }, '#EXTM3U\n'],
  '/own.m3u8': [{}, '#EXTM3U\n'],
  '/film': [{ 'content-length': '900000000', 'access-control-allow-origin': '*' }, null],
  // Null: it goes on forever.
  '/radio': [{ 'content-type': 'audio/mpeg' }, null],
  '/list': [{ 'content-type': 'audio/x-mpegurl' }, 'https://a.example/radio'],
};

describe('an address', () => {
  let server: Server;
  let policy: FetchPolicy;
  let origin: string;
  beforeAll(async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'dsignos-tls-'));
    const [key, cert] = [path.join(directory, 'key.pem'), path.join(directory, 'cert.pem')];
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'],
        ...['-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost'],
        ...['-addext', 'subjectAltName=DNS:localhost'],
      ],
      { stdio: 'ignore' },
    );
    const ca = readFileSync(cert, 'utf8');
    server = createServer({ key: readFileSync(key), cert: ca }, ({ url = '' }, response) => {
      const [headers, body] = ANSWERS[url] ?? [];
      response.writeHead(headers ? 200 : 404, headers);
      if (body === null) response.write('x');
      else response.end(body);
    });
    rmSync(directory, { recursive: true });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    origin = `https://localhost:${port}`;
    policy = { port, ca, isAllowed: (address) => ['127.0.0.1', '::1'].includes(address) };
  });
  afterAll(() => {
    server.close();
    server.closeAllConnections();
  });

  it.each([
    [checkWebPage, '/page', 'none'],
    [checkWebPage, '/closed', 'no_embedding'],
    [checkWebPage, '/gone', 'refused'],
    [checkStream, '/open.m3u8', 'none'],
    [checkStream, '/ours.m3u8', 'none'],
    [checkStream, '/own.m3u8', 'no_sharing'],
    [checkStream, '/page', 'not_a_stream'],
    [checkStream, '/film', 'not_a_stream'],
    [checkRadio, '/radio', 'none'],
    [checkRadio, '/open.m3u8', 'none'],
    [checkRadio, '/list', 'not_audio'],
    [checkRadio, '/page', 'not_audio'],
  ])('%o of %s gives %s', async (check, url, expected) => {
    const problem = await check(origin + url, policy).then(
      () => 'none',
      (error: { problem: string }) => error.problem,
    );
    expect(problem).toBe(expected);
  });

  it('in a private network is not opened', async () => {
    const strict = { ...policy, isAllowed: isPublicAddress };
    await expect(checkWebPage(`${origin}/page`, strict)).rejects.toMatchObject({
      problem: 'not_allowed',
    });
  });
});
