import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { callsOf, Connection, Player } from './player';
import { login, png, unique } from './support';

const SECOND = 1_000;

async function video(directory: string): Promise<Buffer> {
  const file = path.join(directory, 'clip.mp4');
  const seed = Math.floor(Math.random() * 1_000_000);
  await promisify(execFile)('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=25:duration=6`],
    ...['-vf', `noise=alls=20:all_seed=${seed}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file],
  ]);
  return readFile(file);
}

/** Writes down when every item becomes visible, and where the video is all the time. */
const watchScreen = () => {
  const log = { changes: [] as [string, number][], video: [] as [number, number][] };
  Object.assign(window, { log });
  let last = '';
  const look = () => {
    const shown = [...document.querySelectorAll('#stage .zone > :is(img, video):not(.waiting)')];
    const now = performance.timeOrigin + performance.now();
    const front = shown.at(-1);
    const name = front instanceof HTMLImageElement ? `${front.naturalWidth}` : front ? 'video' : '';
    if (name !== last) log.changes.push([name, now]);
    last = name;
    if (front instanceof HTMLVideoElement && !front.seeking) {
      log.video.push([now, front.currentTime]);
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};
interface Log {
  changes: [string, number][];
  video: [number, number][];
}
const logOf = (screen: Page) => screen.evaluate(() => (window as unknown as { log: Log }).log);

test('screens of a group play the same at the same moment, and become one large picture', async ({
  page,
  browser,
}) => {
  test.setTimeout(240 * SECOND);
  page.setDefaultTimeout(20 * SECOND);
  const id = unique();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-player-'));
  const connection = new Connection();
  const server = await connection.open();
  const players = ['Links', 'Rechts'].map((name) => ({
    name: `${name} ${id}`,
    software: new Player(server, path.join(directory, name)),
  }));
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  try {
    await login(page, 'owner@cafe-demo.test');
    await page.getByRole('link', { name: 'Café Demo' }).click();
    await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
    const base = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
    const api = callsOf(page, base.split('/')[2] ?? '');
    const make = async (url: string, body: object) =>
      (await api.send<{ id: string }>('POST', url, body)).id;

    const [one, two, clip, group, list] = await Promise.all([
      api.upload(`Een ${id}`, 'image/png', png(401, 200)),
      api.upload(`Twee ${id}`, 'image/png', png(402, 200)),
      video(directory).then((bytes) => api.upload(`Film ${id}`, 'video/mp4', bytes)),
      make('/screen-groups', { name: `Muur ${id}` }),
      make('/playlists', { name: `Muurlijst ${id}` }),
    ]);
    await api.publish(list, [
      { mediaId: one, durationMs: 2_000 },
      { mediaId: two, durationMs: 1_500 },
      { mediaId: clip },
    ]);
    await api.send('PUT', '/default-content', {
      scope: { type: 'screen_group', id: group },
      content: { type: 'playlist', id: list },
    });
    await page.goto(`${base}/players/groepen`);
    await page.getByText(`Muur ${id}: elk voor zich`).click();
    await page.getByLabel('Hoe spelen deze schermen').selectOption('together');
    await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
    await expect(page.getByText(`Muur ${id}: gelijk`)).toBeVisible();

    const screens: Page[] = [];
    for (const { name, software } of players) {
      const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
      contexts.push(context);
      const screen = await context.newPage();
      screen.on('pageerror', ({ message }) => errors.push(message));
      await screen.addInitScript(watchScreen);
      const playerId = await make('/players', { name, screenGroupId: group });
      await screen.goto(await software.start());
      const code = await screen.locator('#pairing strong').textContent();
      await api.send('POST', `/players/${playerId}/pair`, { code });
      screens.push(screen);
    }
    const [left, right] = screens as [Page, Page];

    // The second one starts later, and joins in the middle of a round.
    await expect(async () => {
      const log = await logOf(right);
      expect(log.changes.map(([name]) => name).join()).toContain('401,402,video,401,402,video,401');
    }).toPass({ timeout: 90 * SECOND });
    const [a, b] = [await logOf(left), await logOf(right)];
    const late = b.changes.slice(-6, -1).map(([name, at]) => {
      const others = a.changes.filter(([other]) => other === name);
      return Math.min(...others.map(([, time]) => Math.abs(time - at)));
    });
    console.log('Differences between the changes, in ms:', late.map(Math.round));
    expect(Math.max(...late)).toBeLessThan(200);
    // Compares where both videos are at about the same moment, without the first second.
    const apart = b.video
      .filter(([, position]) => position > 1.5)
      .flatMap(([at, position]) => {
        const near = a.video.find(([time]) => Math.abs(time - at) < 10);
        return near && near[1] > 1
          ? [Math.abs(near[1] - near[0] / 1_000 - (position - at / 1_000))]
          : [];
      })
      .sort((x, y) => x - y);
    expect(apart.length).toBeGreaterThan(20);
    const middle = apart[Math.floor(apart.length / 2)] ?? Infinity;
    console.log('Typical difference between the videos, in ms:', Math.round(middle * 1_000));
    expect(middle).toBeLessThan(0.1);

    // Next to each other as one picture. Behind the edges there is a part that nobody sees.
    await page.getByText(`Muur ${id}: gelijk`).click();
    await page.getByLabel('Hoe spelen deze schermen').selectOption('wall');
    await page.getByLabel('Schermen onder elkaar').fill('1');
    await page.getByLabel(/^Breedte van het beeld/).fill('1000');
    await page.getByLabel(/^Afstand tussen/).fill('100');
    await page.getByLabel('Rij 1, plaats 1').selectOption(players[0]!.name);
    await expect(page.getByText(`Nog zonder plaats: ${players[1]!.name}`)).toBeVisible();
    await page.getByLabel('Rij 1, plaats 2').selectOption(players[1]!.name);
    await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
    await expect(page.getByText(`Muur ${id}: videomuur`)).toBeVisible();
    const placeOf = (screen: Page) => screen.locator('#stage').boundingBox();
    const size = { y: 0, width: 640 * 2.1, height: 360 };
    await expect.poll(() => placeOf(left), { timeout: 45 * SECOND }).toEqual({ x: 0, ...size });
    await expect
      .poll(async () => (await placeOf(right))?.x, { timeout: 45 * SECOND })
      .toBeCloseTo(-704);
    await expect(right.locator('.zone > :not(.waiting)').first()).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(players.map(({ software }) => software.cutPower()));
    connection.close();
    await Promise.all(contexts.map((context) => context.close()));
    await rm(directory, { recursive: true });
  }
});
