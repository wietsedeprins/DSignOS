import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, request as forward, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { promisify } from 'node:util';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { login, png, unique } from './support';

const PLAYER = path.join(import.meta.dirname, '../../player-agent/dist/agent.mjs');
const RENDERER = path.join(import.meta.dirname, '../../player-renderer/dist');

/** Stands between the player and the API, to cut the connection. */
class Connection {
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
class Player {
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

/** The average of all pixels of an image, from 0 for black. */
async function brightness(image: Locator): Promise<number> {
  const url = await image.getAttribute('src');
  const bytes = Buffer.from(await (await fetch(url ?? '')).arrayBuffer());
  return image.page().evaluate(async (base64) => {
    const picture = new Image();
    picture.src = `data:image/jpeg;base64,${base64}`;
    await picture.decode();
    const canvas = new OffscreenCanvas(32, 18);
    const context = canvas.getContext('2d');
    context?.drawImage(picture, 0, 0, 32, 18);
    const { data } = context?.getImageData(0, 0, 32, 18) ?? { data: [] };
    return [...data].filter((_, i) => i % 4 !== 3).reduce((sum, it) => sum + it, 0) / (32 * 18 * 3);
  }, bytes.toString('base64'));
}

async function video(directory: string): Promise<Buffer> {
  const file = path.join(directory, 'clip.mp4');
  // Noise with another start every time, so that no other run has uploaded the same file.
  const seed = Math.floor(Math.random() * 1_000_000);
  await promisify(execFile)('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=25:duration=2`],
    ...['-vf', `noise=alls=20:all_seed=${seed}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file],
  ]);
  return readFile(file);
}

/** Calls the API as the person who is logged in on this page. */
function callsOf(page: Page, tenantId: string) {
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
  return { send, upload, publish };
}

test('a screen plays, survives a power cut, catches up, and goes back to an earlier version', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const id = unique();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-player-'));
  const connection = new Connection();
  const player = new Player(await connection.open(), directory);
  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await login(page, 'owner@cafe-demo.test');
    await page.getByRole('link', { name: 'Café Demo' }).click();
    await page.getByRole('link', { name: 'Players' }).click();
    await page.getByRole('link', { name: 'Player toevoegen' }).click();
    await page.getByLabel('Naam van het scherm').fill(`Echt scherm ${id}`);
    await page.getByRole('button', { name: 'Player toevoegen' }).click();
    await expect(page.getByRole('heading', { name: `Echt scherm ${id}` })).toBeVisible();
    const [, tenantId = '', playerId = ''] =
      /klanten\/([\w-]+)\/players\/([\w-]+)/.exec(page.url()) ?? [];

    const api = callsOf(page, tenantId);
    const image = await api.upload(`Beeld ${id}`, 'image/png', png(640, 360));
    const clip = await api.upload(`Video ${id}`, 'video/mp4', await video(directory));
    const playlist = await api.send<{ id: string }>('POST', '/playlists', { name: `Lijst ${id}` });
    await api.publish(playlist.id, [{ mediaId: image, durationMs: 1_500 }, { mediaId: clip }]);
    await api.send('PUT', '/default-content', {
      scope: { type: 'player', id: playerId },
      content: { type: 'playlist', id: playlist.id },
    });

    // Pairing: the code on the screen goes into the dashboard.
    await screen.goto(await player.start());
    const code = await screen.locator('#pairing strong').textContent();
    await page.getByLabel('Code op het scherm').fill(code ?? '');
    await page.getByRole('button', { name: 'Koppelen' }).click();
    await expect(page.getByText('Het toestel is gekoppeld.')).toBeVisible();

    const picture = screen.locator('.zone img:not(.waiting)');
    const movie = screen.locator('.zone video:not(.waiting)');
    await expect(picture).toBeVisible();
    await expect(screen.locator('#pairing')).toBeHidden();
    const isMoving = () =>
      movie.evaluate((element: HTMLVideoElement) => element.currentTime > 0.3, null, {
        timeout: 5_000,
      });
    await expect(async () => expect(await isMoving()).toBe(true)).toPass({ timeout: 20_000 });
    await expect(picture).toBeVisible();
    await expect(page.getByText('online', { exact: true })).toBeVisible({ timeout: 20_000 });

    // The dashboard sees the same as the people in front of the screen.
    await expect(page.locator('dd', { hasText: `Lijst ${id}` })).toBeVisible({ timeout: 45_000 });
    await expect(page.locator('dd', { hasText: /^bijgewerkt$/ })).toBeVisible();
    await page.getByRole('button', { name: 'Schermafdruk maken' }).click();
    const shot = page.getByAltText(`Wat Echt scherm ${id} toonde`);
    await expect(shot).toBeVisible({ timeout: 45_000 });
    await expect(async () => {
      const size = await shot.evaluate((it: HTMLImageElement) => [
        it.naturalWidth,
        it.naturalHeight,
      ]);
      expect(size).toEqual([1280, 720]);
    }).toPass({ timeout: 10_000 });
    expect(await brightness(shot)).toBeGreaterThan(40);

    await page.getByLabel(/^Volume: 100%/).fill('30');
    await page.getByRole('button', { name: 'Volume instellen' }).click();
    await expect(async () => {
      const volume = await screen
        .locator('.zone video')
        .first()
        .evaluate((element: HTMLVideoElement) => element.volume, null, { timeout: 2_000 });
      expect(volume).toBeCloseTo(0.3);
    }).toPass({ timeout: 45_000 });
    await expect(page.getByText(/[1-9]\d* keer volledig getoond/)).toBeVisible({
      timeout: 45_000,
    });

    // No internet and no power. Everything must come from the disk of the player.
    connection.close();
    await player.cutPower();
    await screen.goto(await player.start());
    await expect(picture).toBeVisible();
    await expect(async () => expect(await isMoving()).toBe(true)).toPass({ timeout: 20_000 });
    await expect(screen.locator('#pairing')).toBeHidden();

    // Something else was published in the meantime.
    const newest = await api.upload(`Nieuw ${id}`, 'image/png', png(200, 300));
    await api.publish(playlist.id, [{ mediaId: newest, durationMs: 2_000 }]);
    await connection.open();
    await expect(async () => {
      const width = await picture.evaluate((element: HTMLImageElement) => element.naturalWidth);
      expect(width).toBe(200);
    }).toPass({ timeout: 60_000 });
    await expect(screen.locator('.zone video')).toHaveCount(0);

    // That was a mistake: back to what played before, and then forward again.
    const widthBecomes = (wanted: number) =>
      expect(async () => {
        const width = await picture.evaluate(
          (element: HTMLImageElement) => element.naturalWidth,
          null,
          { timeout: 2_000 },
        );
        expect(width).toBe(wanted);
      }).toPass({ timeout: 60_000 });
    const versions = page.getByRole('table', { name: 'Versies' }).getByRole('row');
    await expect(versions.nth(1)).toContainText('speelt nu', { timeout: 45_000 });
    await versions.nth(2).getByRole('button', { name: 'Terugzetten' }).click();
    await page.getByRole('button', { name: 'Ja, terugzetten' }).click();
    await expect(page.getByText(/Dit scherm is teruggezet naar versie/)).toBeVisible();
    await widthBecomes(640);
    await page.getByRole('button', { name: 'Planning weer volgen' }).click();
    await page.getByRole('button', { name: 'Ja, tonen' }).click();
    await expect(page.getByText(/Dit scherm is teruggezet naar versie/)).toBeHidden();
    await widthBecomes(200);
  } finally {
    await screen.close();
    await player.cutPower();
    connection.close();
    await rm(directory, { recursive: true, force: true });
  }
});
