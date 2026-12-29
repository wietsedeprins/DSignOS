import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import { callsOf, Connection, Player } from './player';
import { login, unique } from './support';

const ffmpeg = (...args: string[]) => promisify(execFile)('ffmpeg', ['-v', 'error', ...args]);
const frequency = () => 300 + Math.floor(Math.random() * 3_000);

async function song(directory: string): Promise<Buffer> {
  const file = path.join(directory, `${unique()}.mp3`);
  await ffmpeg('-f', 'lavfi', '-i', `sine=frequency=${frequency()}:duration=4`, file);
  return readFile(file);
}

/** Tries everything that a page must not be able to do, and says what worked. */
const PAGE = `<!doctype html><title>Site</title><body style="margin:0;background:#0a7d4f;color:#fff">
<h1>Menu van vandaag</h1><script>
  const worked = [];
  const attempt = (name, work) => { try { if (work()) worked.push(name); } catch {} };
  attempt('popup', () => window.open('https://site.example/popup'));
  attempt('parent', () => window.parent.document.title);
  attempt('top', () => { window.top.location = 'https://site.example/taken'; return false; });
  attempt('dialog', () => confirm('?'));
  const port = new URLSearchParams(location.search).get('port');
  const tries = [
    fetch('http://127.0.0.1:' + port + '/api/health', { mode: 'no-cors' })
      .then(() => fetch('http://127.0.0.1:' + port + '/api/health'))
      .then(() => worked.push('agent'), () => 0),
    navigator.mediaDevices.getUserMedia({ video: true }).then(() => worked.push('camera'), () => 0),
  ];
  Promise.all(tries).then(() => fetch('/report', { method: 'POST', body: JSON.stringify(worked) }));
</script>`;

/** The internet of this test, because the addresses must look like real ones. */
async function serveInternet(screen: Page, directory: string) {
  const reports: string[] = [];
  const opened: string[] = [];
  let isUp = true;
  await ffmpeg(
    ...['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=60'],
    ...['-f', 'lavfi', '-i', 'sine=duration=60'],
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '50'],
    ...['-c:a', 'aac', '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0'],
    path.join(directory, 'live.m3u8'),
  );
  await ffmpeg('-f', 'lavfi', '-i', 'sine=duration=60', path.join(directory, 'radio.mp3'));
  const files = async (url: string, contentType: string) => ({
    headers: { 'Access-Control-Allow-Origin': '*' },
    ...{ contentType, body: await readFile(path.join(directory, path.basename(url))) },
  });
  await screen.context().route(/^https:\/\/(site|tv|radio)\.example\//, async (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    if (!isUp) return route.abort('internetdisconnected');
    if (hostname === 'tv.example') return route.fulfill(await files(pathname, 'video/mp2t'));
    if (hostname === 'radio.example') return route.fulfill(await files(pathname, 'audio/mpeg'));
    opened.push(pathname);
    if (pathname === '/report') reports.push(route.request().postData() ?? '');
    return route.fulfill({ contentType: 'text/html', body: PAGE });
  });
  return { reports, opened, cut: () => (isUp = false) };
}

/** Music is not in the page, so this remembers every player that was made. */
const spyOnMusic = () => {
  const sounds: HTMLAudioElement[] = [];
  Object.assign(window, { sounds });
  window.Audio = class extends Audio {
    constructor() {
      super();
      sounds.push(this);
    }
  };
};
const playingMusic = (screen: Page) =>
  screen.evaluate(() => {
    const { sounds } = window as unknown as { sounds: HTMLAudioElement[] };
    const playing = sounds.filter((it) => !it.paused && it.currentTime > 0);
    return playing.map(({ src, volume }) => ({ src, volume }));
  });

test('a screen shows web pages, live pictures and a camera, with music behind them', async ({
  page,
  playwright,
}) => {
  test.setTimeout(240_000);
  const id = unique();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-player-'));
  const connection = new Connection();
  const player = new Player(await connection.open(), path.join(directory, 'state'));
  const browser = await playwright.chromium.launch({
    args: [
      ...['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const refused: string[] = [];
  screen.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) refused.push(message.text());
  });
  try {
    await screen.addInitScript(spyOnMusic);
    const internet = await serveInternet(screen, directory);
    await login(page, 'owner@cafe-demo.test');
    await page.getByRole('link', { name: 'Café Demo' }).click();
    await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
    const [, tenantId = ''] = /klanten\/([\w-]+)/.exec(page.url()) ?? [];
    const api = callsOf(page, tenantId);
    const make = async (url: string, body: object) =>
      (await api.send<{ id: string }>('POST', url, body)).id;
    const newApp = (type: string, settings: object) =>
      make('/apps', { name: `${type} ${id}`, type, settings });

    const address = await player.start();
    const { port } = new URL(address);
    const songs = [
      await api.upload(`Lied ${id}`, 'audio/mpeg', await song(directory)),
      await api.upload(`Refrein ${id}`, 'audio/mpeg', await song(directory)),
    ];
    const music = await newApp('music', { mediaIds: songs, shuffle: false });
    const radio = await newApp('radio', { url: 'https://radio.example/radio.mp3' });
    const site = await newApp('webpage', {
      ...{ url: `https://site.example/?port=${port}`, zoom: 200, top: 40, refreshMinutes: 0 },
    });
    const stream = await newApp('stream', {
      ...{ url: 'https://tv.example/live.m3u8', fit: 'cover', sound: true },
    });
    const camera = await newApp('camera', { device: 'fake', fit: 'contain', sound: true });
    const text = await newApp('text', {
      ...{ language: 'nl', color: '#ffffff', accent: '#ffcc00', background: '#204060' },
      ...{ title: 'Altijd te zien', body: '', align: 'left' },
    });

    const layout = await make('/layouts', { name: `Live ${id}`, width: 1920, height: 1080 });
    const zone = { width: 960, height: 540, fit: 'contain' };
    await api.send('PATCH', `/layouts/${layout}`, {
      musicAppId: radio,
      zones: [
        { ...zone, name: 'A', x: 0, y: 0, content: { type: 'app', id: site } },
        { ...zone, name: 'B', x: 960, y: 0, content: { type: 'app', id: stream } },
        { ...zone, name: 'C', x: 0, y: 540, content: { type: 'app', id: camera } },
      ],
    });
    await api.send('POST', `/layouts/${layout}/publish`);
    const playerId = await make('/players', { name: `Live ${id}` });
    const show = (type: string, contentId: string) =>
      api.send('PUT', '/default-content', {
        ...{ scope: { type: 'player', id: playerId }, content: { type, id: contentId } },
      });
    await show('layout', layout);

    await screen.goto(address);
    const code = await screen.locator('#pairing strong').textContent();
    await api.send('POST', `/players/${playerId}/pair`, { code });

    // The page, twice as large and without its first pixels.
    const frame = screen.locator('.live-item iframe');
    await expect(
      frame.contentFrame().getByRole('heading', { name: 'Menu van vandaag' }),
    ).toBeVisible({ timeout: 30_000 });
    const box = await frame.boundingBox();
    expect(box).toMatchObject({ x: 0, y: -80, width: 640, height: 440 });
    // Nothing that it tried has worked, and our page is still there.
    await expect.poll(() => internet.reports).toEqual(['[]']);
    expect(internet.opened).not.toContain('/taken');
    expect(internet.opened).not.toContain('/popup');
    expect(screen.url()).toBe(`${address}/`);

    const videos = screen.locator('.live-item video');
    await expect(videos).toHaveCount(2);
    const times = () =>
      videos.evaluateAll((all) => all.map((it) => (it as HTMLVideoElement).currentTime));
    await expect
      .poll(async () => Math.min(...(await times())), { timeout: 20_000 })
      .toBeGreaterThan(1);
    // The music replaces the sound of the stream and the camera.
    const muted = await videos.evaluateAll((all) =>
      all.map((it) => (it as HTMLVideoElement).muted),
    );
    expect(muted).toEqual([true, true]);
    await expect
      .poll(() => playingMusic(screen))
      .toEqual([{ src: 'https://radio.example/radio.mp3', volume: 1 }]);

    // A camera and a web page are never in a screenshot. The stream is.
    await api.send('POST', `/players/${playerId}/commands`, { type: 'screenshot' });
    await page.goto(`/klanten/${tenantId}/players/${playerId}`);
    const shot = page.getByAltText(`Wat Live ${id} toonde`);
    await expect(shot).toBeVisible({ timeout: 45_000 });
    const colours = await shot.evaluate(async (image: HTMLImageElement) => {
      const bytes = await (await fetch(image.src)).blob();
      const canvas = new OffscreenCanvas(1280, 720);
      const context = canvas.getContext('2d')!;
      context.drawImage(await createImageBitmap(bytes), 0, 0, 1280, 720);
      return [...context.getImageData(20, 370, 1, 1).data.slice(0, 3)];
    });
    // The grey of the label, give or take what JPEG does.
    colours.forEach((value, index) =>
      expect(Math.abs(value - [0x27, 0x31, 0x3d][index]!)).toBeLessThan(6),
    );

    // Own music goes on when the pictures change, also without a connection.
    const playlist = await make('/playlists', { name: `Muziek ${id}` });
    await api.send('PATCH', `/playlists/${playlist}`, { musicAppId: music });
    await api.publish(playlist, [
      { appId: site, durationMs: 3_000 },
      { appId: text, durationMs: 3_000 },
    ]);
    await show('playlist', playlist);
    await expect(screen.getByText('Altijd te zien').first()).toBeVisible({ timeout: 45_000 });
    const sources = new Set<string>();
    await expect(async () => {
      const playing = await playingMusic(screen);
      expect(playing.length).toBeLessThanOrEqual(1);
      for (const { src } of playing) sources.add(new URL(src).pathname);
      expect(sources.size).toBe(2);
    }).toPass({ timeout: 30_000, intervals: [250] });
    for (const source of sources) expect(source).toMatch(/^\/media\/[0-9a-f]{64}$/);

    connection.close();
    internet.cut();
    await player.cutPower();
    await screen.goto(await player.start());
    const title = screen.locator('.app-item:not(.waiting)').getByText('Altijd te zien');
    await expect(title.first()).toBeVisible({ timeout: 30_000 });
    await expect(frame).toHaveCount(0);
    await expect.poll(async () => (await playingMusic(screen)).length).toBe(1);
    expect(refused).toEqual([]);
  } finally {
    await browser.close();
    await player.cutPower();
    connection.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('an editor chooses a web page and music in the dashboard', async ({ page }) => {
  const id = unique();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-music-'));
  await page.route('https://www.example.be/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Onze menukaart</h1>' }),
  );
  await login(page, 'editor@winkel-demo.test');
  await page.getByRole('link', { name: 'Winkel Demo' }).click();
  const tabs = page.getByRole('navigation', { name: 'Organisatie' });
  const newApp = async (kind: string, name: string) => {
    await tabs.getByRole('link', { name: 'Apps' }).click();
    await page.getByRole('link', { name: 'App maken' }).click();
    await page.getByRole('button', { name: kind }).click();
    await page.getByRole('textbox', { name: /^Naam Alleen/ }).fill(name);
  };
  const save = page.getByRole('button', { name: 'App opslaan' });

  await newApp('Webpagina', `Site ${id}`);
  const address = page.getByRole('textbox', { name: /^Adres van de pagina/ });
  await address.fill('https://youtu.be/abc');
  await expect(page.getByText('YouTube laat niet toe').first()).toBeVisible();
  // The code of a website to embed it, which is reduced to its address.
  await address.fill('<iframe src="https://www.example.be/kaart?a=1&amp;b=2" width="9"></iframe>');
  await expect(address).toHaveValue('https://www.example.be/kaart?a=1&b=2');
  const preview = page.getByTitle('Voorbeeld van de webpagina').contentFrame();
  await expect(preview.getByText('Onze menukaart')).toBeVisible();
  // In a box with the shape of a screen.
  const { width, height } = (await page.locator('.web-preview').boundingBox())!;
  expect(width).toBeGreaterThan(300);
  expect(width / height).toBeCloseTo(16 / 9, 1);
  await save.click();
  await expect(page.getByRole('heading', { name: `Site ${id}` })).toBeVisible();

  await tabs.getByRole('link', { name: 'Media' }).click();
  await page.locator('input[type=file]').setInputFiles({
    ...{ name: `Lied ${id}.mp3`, mimeType: 'audio/mpeg', buffer: await song(directory) },
  });
  await rm(directory, { recursive: true });
  await page.getByLabel('Soort').selectOption('Muziek');
  const file = page.getByRole('list', { name: 'Media', exact: true }).getByText(`Lied ${id}`);
  await expect(file).toBeVisible();
  await expect(page.getByText('wordt verwerkt')).toHaveCount(0, { timeout: 30_000 });
  await file.click();
  await expect(page.getByLabel(`Voorbeeld van Lied ${id}`)).toBeVisible();
  await expect(page.getByText('M4A, omgezet uit MP3')).toBeVisible();

  await newApp('Eigen muziek', `Muziek ${id}`);
  await page.getByRole('button', { name: `Lied ${id}` }).click();
  await expect(page.getByRole('list', { name: 'Nummers' })).toContainText(`Lied ${id}`);
  await save.click();
  await expect(page.getByRole('heading', { name: `Muziek ${id}` })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Nummers' })).toContainText(`Lied ${id}`);

  await tabs.getByRole('link', { name: 'Afspeellijsten' }).click();
  await page.getByRole('textbox', { name: 'Naam', exact: true }).fill(`Lijst ${id}`);
  await page.getByRole('button', { name: 'Afspeellijst maken' }).click();
  await page.getByRole('button', { name: `Site ${id} toevoegen` }).click();
  await expect(page.getByRole('button', { name: `Muziek ${id} toevoegen` })).toHaveCount(0);
  await page.getByLabel(/^Achtergrondmuziek/).selectOption(`Muziek ${id} (eigen muziek)`);
  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(page.getByText(/Schermen tonen versie 1/)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(/^Achtergrondmuziek/).locator('option:checked')).toHaveText(
    `Muziek ${id} (eigen muziek)`,
  );
});
