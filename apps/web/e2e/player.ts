import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, request as forward, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { expect, type Page } from '@playwright/test';

const PLAYER = path.join(import.meta.dirname, '../../player-agent/dist/agent.mjs');
const RENDERER = path.join(import.meta.dirname, '../../player-renderer/dist');

/** Stands between the player and the API, to cut the connection. */
export class Connection {
  private server: Server | undefined;
  private port = 0;

  async open(): Promise<string> {
    this.server = createServer((incoming, outgoing) => {
      const { method, headers, url: target } = incoming;
      const onward = forward(
        { host: '127.0.0.1', port: 4000, path: target, method, headers },
        (answer) => {
          if (!target?.endsWith('/heartbeat')) {
            outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(outgoing);
            return;
          }
          // Asks for a heartbeat much more often than normal, so that this test does not take long.
          void text(answer).then((body) => {
            const headers = { ...answer.headers };
            delete headers['content-length'];
            outgoing.writeHead(answer.statusCode ?? 502, headers);
            outgoing.end(body.replace('"heartbeatSeconds":30', '"heartbeatSeconds":7'));
          });
        },
      );
      onward.on('error', () => outgoing.destroy());
      incoming.pipe(onward);
    });
    this.server.listen(this.port, '127.0.0.1');
    await once(this.server, 'listening');
    this.port = (this.server.address() as AddressInfo).port;
    return `http://127.0.0.1:${this.port}`;
  }

  close(): void {
    this.server?.close();
    this.server?.closeAllConnections();
  }
}

/** The real player software, with this browser as its screen. */
export class Player {
  private child: ChildProcess | undefined;

  constructor(
    private readonly server: string,
    private readonly directory: string,
  ) {}

  async start(): Promise<string> {
    const child = spawn(process.execPath, [PLAYER], {
      env: {
        NODE_ENV: 'production',
        PATH: process.env.PATH,
        DSIGNOS_SERVER: this.server,
        DSIGNOS_PORT: '0',
        DSIGNOS_STATE_DIR: this.directory,
        DSIGNOS_RENDERER_DIR: RENDERER,
      },
    });
    this.child = child;
    return new Promise((resolve, reject) => {
      let output = '';
      const read = (chunk: Buffer) => {
        output += chunk.toString();
        const address = /screen on (http\S+)/.exec(output)?.[1];
        if (address) resolve(address);
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.on('exit', () => reject(new Error(`The player stopped: ${output}`)));
    });
  }

  /** Without any warning, as when the power fails. */
  async cutPower(): Promise<void> {
    if (!this.child || this.child.exitCode !== null) return;
    const gone = once(this.child, 'exit');
    this.child.kill('SIGKILL');
    await gone;
  }
}

/** Calls the API as the person who is logged in on this page. */
export function callsOf(page: Page, tenantId: string) {
  const headers = { Origin: 'http://localhost:3000', 'X-Tenant-Id': tenantId };
  const send = async <T>(method: string, url: string, data?: object): Promise<T> => {
    const answer = await page.request.fetch(`/api/v1${url}`, { method, headers, data });
    expect(answer.ok(), `${method} ${url}: ${await answer.text()}`).toBe(true);
    const text = await answer.text();
    return (text ? JSON.parse(text) : null) as T;
  };
  const upload = async (name: string, mimeType: string, bytes: Buffer): Promise<string> => {
    const { media, upload } = await send<{
      media: { id: string };
      upload: { url: string; headers: Record<string, string> };
    }>('POST', '/media', { name, mimeType, sizeBytes: bytes.length });
    const stored = await fetch(upload.url, {
      method: 'PUT',
      headers: upload.headers,
      body: new Uint8Array(bytes),
    });
    expect(stored.ok).toBe(true);
    await send('POST', `/media/${media.id}/complete`);
    await expect
      .poll(async () => (await send<{ status: string }>('GET', `/media/${media.id}`)).status, {
        timeout: 30_000,
      })
      .toBe('ready');
    return media.id;
  };
  const publish = async (id: string, items: object[]) => {
    await send('PATCH', `/playlists/${id}`, { items });
    await send('POST', `/playlists/${id}/publish`);
  };
  /** An app that screens can show. A menu can only be published after its products. */
  const newApp = async (body: {
    name: string;
    type: string;
    settings: object;
    source?: object;
  }): Promise<string> => {
    const { id } = await send<{ id: string }>('POST', '/apps', body);
    if (['menu', 'catalog'].includes(body.type)) await send('POST', '/catalog/publish');
    await send('POST', `/apps/${id}/publish`);
    return id;
  };
  return { send, upload, publish, newApp };
}
