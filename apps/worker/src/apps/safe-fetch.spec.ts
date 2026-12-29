import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchText, type FetchPolicy, isPublicAddress } from './safe-fetch.js';

describe('isPublicAddress', () => {
  it.each([
    ...['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '0.0.0.0'],
    ...['100.100.0.1', '224.0.0.1', '255.255.255.255', '::', '::1', 'fe80::1', 'fd00::1'],
    ...['::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001::1'],
    ...['localhost', ''],
  ])('refuses %s', (address) => expect(isPublicAddress(address)).toBe(false));
  it.each(['1.1.1.1', '172.32.0.1', '2a00:1450:4001::1', '2606:4700::1111'])(
    'accepts %s',
    (address) => expect(isPublicAddress(address)).toBe(true),
  );
});

describe('fetchText', () => {
  let server: Server;
  let policy: FetchPolicy;
  let origin: string;
  const asked: string[] = [];

  beforeAll(async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'dsignos-tls-'));
    const [key, cert] = [path.join(directory, 'key.pem'), path.join(directory, 'cert.pem')];
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'],
        ...['-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost'],
        ...['-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'],
      ],
      { stdio: 'ignore' },
    );
    const ca = readFileSync(cert, 'utf8');
    server = createServer({ key: readFileSync(key), cert: ca }, (request, response) => {
      asked.push(request.url ?? '');
      const redirect = (location: string) => response.writeHead(302, { location }).end();
      switch (request.url) {
        case '/ok':
          return response.end('BEGIN:VCALENDAR');
        case '/moved':
          return redirect('/ok');
        case '/loop':
          return redirect('/loop');
        case '/inside':
          return redirect('https://169.254.169.254/latest/meta-data');
        case '/plain':
          return redirect('http://localhost/ok');
        case '/large':
          return response.end(Buffer.alloc(6 * 1024 * 1024));
        case '/busy':
          return response.writeHead(503).end();
        default:
          return response.writeHead(404).end();
      }
    });
    rmSync(directory, { recursive: true });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    origin = `https://localhost:${port}`;
    policy = { port, ca, isAllowed: (address) => ['127.0.0.1', '::1'].includes(address) };
  });
  afterAll(() => server.close());

  const problem = (url: string, rules = policy) =>
    fetchText(url, rules).then(
      () => 'none',
      (error: { problem: string }) => error.problem,
    );

  it('gives the text, also after a redirect', async () => {
    expect(await fetchText(`${origin}/ok`, policy)).toBe('BEGIN:VCALENDAR');
    expect(await fetchText(`${origin}/moved`, policy)).toBe('BEGIN:VCALENDAR');
  });

  it('never connects to a private address, whatever the name or the redirect says', async () => {
    asked.length = 0;
    const strict = { ...policy, isAllowed: isPublicAddress };
    expect(await problem(`${origin}/ok`, strict)).toBe('not_allowed');
    expect(await problem(origin.replace('localhost', '127.0.0.1'), strict)).toBe('not_allowed');
    expect(await problem(origin.replace('localhost', '[::1]'), strict)).toBe('not_allowed');
    // Another way to write 127.0.0.1.
    expect(await problem(origin.replace('localhost', '2130706433'), strict)).toBe('not_allowed');
    expect(asked).toEqual([]);
    expect(await problem(`${origin}/inside`)).toBe('not_allowed');
  });

  it('refuses another port and an address without encryption', async () => {
    expect(await problem('https://localhost:5432/')).toBe('not_allowed');
    expect(await problem(`${origin}/plain`)).toBe('not_allowed');
  });

  it('explains what else can go wrong', async () => {
    expect(await problem(`${origin}/gone`)).toBe('refused');
    expect(await problem(`${origin}/loop`)).toBe('refused');
    expect(await problem(`${origin}/busy`)).toBe('unreachable');
    expect(await problem(`${origin}/large`)).toBe('too_large');
    expect(await problem(origin, { ...policy, ca: undefined })).toBe('unreachable');
  });
});
