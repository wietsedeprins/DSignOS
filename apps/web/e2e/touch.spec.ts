import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { callsOf, Connection, Player } from './player';
import { login, png, unique } from './support';

const SECOND = 1_000;
const SIZE = { width: 1920, height: 1080 };
const LOOK = { language: 'nl', color: '#ffffff', accent: '#ffc845', background: '#16324f' };

/** Only what is in front counts: the previous picture is there until the next one covers it. */
const onScreen = (screen: Page, text: string | RegExp) =>
  screen.locator('#stage > *').last().getByText(text);

test('visitors find their way on a touch screen, and buttons and emergencies come in between', async ({
  page,
  browser,
}) => {
  test.setTimeout(240 * SECOND);
  page.setDefaultTimeout(20 * SECOND);
  const id = unique();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-player-'));
  const connection = new Connection();
  const player = new Player(await connection.open(), directory);
  const screen = await browser.newPage({
    ...{ viewport: { width: 1280, height: 720 }, hasTouch: true },
  });
  const errors: string[] = [];
  screen.on('pageerror', ({ message }) => errors.push(message));
  try {
    await login(page, 'owner@cafe-demo.test');
    await page.getByRole('link', { name: 'Café Demo' }).click();
    await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
    const base = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
    const api = callsOf(page, base.split('/')[2] ?? '');
    const make = async (url: string, body: object) =>
      (await api.send<{ id: string }>('POST', url, body)).id;
    const text = (words: string, place: object, action: object | null = null) => ({
      ...{ name: words.slice(0, 40), x: 0, y: 0, ...SIZE, fit: 'contain', ...place, action },
      content: {
        ...{ type: 'text', text: words, font: 'inter', size: 90, bold: true, italic: false },
        ...{ color: '#ffffff', background: null, align: 'center', vertical: 'middle' },
      },
    });
    const newLayout = async (name: string, zones: object[]) => {
      const made = await make('/layouts', { name: `${name} ${id}`, ...SIZE });
      await api.send('PATCH', `/layouts/${made}`, { zones });
      return made;
    };
    const publish = (layout: string) => api.send('POST', `/layouts/${layout}/publish`);

    // A product gets a photo, and a catalogue shows it.
    const [photo, first, second] = await Promise.all([
      api.upload(`Stoelfoto ${id}`, 'image/png', png(301, 200)),
      api.upload(`Blad een ${id}`, 'image/png', png(302, 200)),
      api.upload(`Blad twee ${id}`, 'image/png', png(303, 200)),
    ]);
    const category = await make('/catalog/categories', { name: `Stoelen ${id}` });
    await api.send('POST', '/catalog/products', {
      ...{ categoryId: category, name: `Stoel ${id}`, description: 'Van eik', allergens: [] },
      prices: [{ label: '', cents: 12_900 }],
    });
    await page.goto(`${base}/producten`);
    await page.getByRole('button', { name: `Stoel ${id} wijzigen` }).click();
    await page.getByRole('button', { name: 'Foto kiezen' }).click();
    await page.getByLabel('Media zoeken').fill(`Stoelfoto ${id}`);
    await page.getByRole('button', { name: `Stoelfoto ${id}` }).click();
    await page.getByRole('button', { name: 'Product opslaan' }).click();
    await expect(page.getByRole('button', { name: 'Product opslaan' })).toBeHidden();

    await page.goto(`${base}/apps/nieuw`);
    await page.getByRole('button', { name: /^Catalogus om aan te raken/ }).click();
    await page.getByLabel(/^Naam/).fill(`Catalogus ${id}`);
    await page.getByLabel(`Stoelen ${id} (1)`).check();
    // The example works like the screen will.
    const example = page.getByRole('region', { name: 'Voorbeeld' }).locator('.landscape');
    await example.getByText(`Stoel ${id}`).click();
    await expect(example.getByText('Van eik')).toBeVisible();
    // A menu or catalogue goes to the screens after its products.
    await page.getByRole('button', { name: 'Publiceren' }).click();
    await expect(page.locator('main').getByText('Publiceer eerst je producten')).toBeVisible();
    await api.send('POST', '/catalog/publish');
    await page.getByRole('button', { name: 'Publiceren' }).click();
    await page.waitForURL(/\/apps\/[\w-]{36}$/);
    const catalog = page.url().split('/').at(-1) ?? '';
    const album = await api.newApp({
      ...{ name: `Album ${id}`, type: 'album' },
      settings: { ...LOOK, mediaIds: [first, second], autoSeconds: 0 },
    });

    const corner = { width: 600, height: 300 };
    const clip = await make('/playlists', { name: `Filmpje ${id}` });
    await api.publish(clip, [{ mediaId: photo, durationMs: 2_000 }]);
    const greeting = await newLayout('Welkom', [text(`Welkom binnen ${id}`, {})]);
    await publish(greeting);
    const detail = await newLayout('Detail', [
      text(`Meer uitleg ${id}`, { y: 400, height: 200 }),
      text('Begin', corner, { type: 'home' }),
      text(
        'Bekijk het filmpje',
        { x: 700, ...corner },
        { type: 'show', content: { type: 'playlist', id: clip } },
      ),
      {
        ...{ name: 'Album', x: 960, y: 640, width: 960, height: 440, fit: 'contain' },
        content: { type: 'app', id: album },
      },
    ]);
    const start = await newLayout('Start', [
      text(`Raak mij aan ${id}`, { width: 1200, height: 300 }),
      text(
        'Over ons',
        { x: 1300, ...corner },
        { type: 'show', content: { type: 'layout', id: greeting } },
      ),
      {
        ...{ name: 'Catalogus', x: 0, y: 300, width: 1920, height: 780, fit: 'contain' },
        content: { type: 'app', id: catalog },
      },
    ]);
    // The first text opens the second layout, which is not published yet.
    await page.goto(`${base}/schermindelingen/${start}`);
    await page.getByLabel('Kies een onderdeel').selectOption({ label: `Raak mij aan ${id}` });
    await page.getByLabel(/^Bij aanraken/).selectOption('Iets anders openen');
    await page
      .getByLabel('Wat gaat er open')
      .selectOption({ label: `Detail ${id} (nog niet gepubliceerd)` });
    await expect(
      page.getByText(/nog niet gepubliceerd. Tot dan doet aanraken niets/),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Publiceren' }).click();
    await expect(page.getByText(/Schermen tonen versie 1/)).toBeVisible();
    await expect(page.getByLabel(/^Bij aanraken/)).toHaveValue('show');
    await publish(detail);
    const alarm = await newLayout('Alarm', [text(`Verlaat de zaal ${id}`, {})]);
    await publish(alarm);

    const playerId = await make('/players', { name: `Zuil ${id}` });
    await api.send('PUT', '/default-content', {
      ...{ scope: { type: 'player', id: playerId }, content: { type: 'layout', id: start } },
    });
    await page.goto(`${base}/planning`);
    await page.getByRole('link', { name: 'Knoppen en sensoren' }).click();
    const form = page.getByRole('region', { name: 'Knop of sensor toevoegen' });
    await form.getByLabel('Naam', { exact: true }).fill(`Deur ${id}`);
    await form.getByPlaceholder('Klik hier en druk op de knop').press('b');
    await expect(form.getByLabel(/^Toets/)).toHaveValue('Toets B');
    await form.getByLabel('Wat moet er verschijnen').selectOption({ label: `Welkom ${id}` });
    await form.getByLabel(/^Hoeveel seconden/).fill('5');
    await form.getByRole('checkbox', { name: `Zuil ${id}` }).check();
    await form.getByRole('button', { name: 'Toevoegen', exact: true }).click();
    const card = page.getByRole('listitem').filter({ hasText: `Deur ${id}` });
    await expect(card).toContainText(`Toont “Welkom ${id}” op Zuil ${id}.`);

    await screen.goto(await player.start());
    const code = await screen.locator('#pairing strong').textContent();
    await api.send('POST', `/players/${playerId}/pair`, { code });
    await expect(onScreen(screen, `Raak mij aan ${id}`)).toBeVisible({ timeout: 45 * SECOND });

    // Through the catalogue. Its photo comes from the disk of the player.
    await onScreen(screen, `Stoel ${id}`).tap();
    await expect(onScreen(screen, 'Van eik')).toBeVisible();
    await expect(onScreen(screen, /129,00/)).toBeVisible();
    const widths = () =>
      screen
        .locator('#stage .app-browse img')
        .evaluateAll((all) => all.map((it) => (it as HTMLImageElement).naturalWidth));
    // Screens get a smaller copy of a photo only when it is larger than they are.
    await expect.poll(widths).toContain(301);

    // To another layout, with its own way back, and an album in it.
    await onScreen(screen, `Raak mij aan ${id}`).tap({ force: true });
    await expect(onScreen(screen, `Meer uitleg ${id}`)).toBeVisible();
    await expect(onScreen(screen, '1 / 2')).toBeVisible();
    await screen.locator('.app-album .app-next').tap();
    await expect(onScreen(screen, '2 / 2')).toBeVisible();
    // A playlist plays once, and then the previous page is there again.
    await onScreen(screen, 'Bekijk het filmpje').tap({ force: true });
    await expect(onScreen(screen, `Meer uitleg ${id}`)).toBeHidden();
    await expect(onScreen(screen, `Meer uitleg ${id}`)).toBeVisible();
    await onScreen(screen, 'Begin').tap({ force: true });
    await expect(onScreen(screen, `Raak mij aan ${id}`)).toBeVisible();

    // A layout without a way back gets a button for it.
    await onScreen(screen, 'Over ons').tap({ force: true });
    await expect(onScreen(screen, `Welkom binnen ${id}`)).toBeVisible();
    await screen.getByRole('button', { name: 'Sluiten' }).tap();
    await expect(onScreen(screen, `Raak mij aan ${id}`)).toBeVisible();

    // A button. The screen goes back by itself, also without a connection.
    connection.close();
    await screen.keyboard.press('b');
    await expect(onScreen(screen, `Welkom binnen ${id}`)).toBeVisible();
    await expect(onScreen(screen, `Raak mij aan ${id}`)).toBeVisible({ timeout: 10 * SECOND });
    await connection.open();

    // A sensor that keeps noticing somebody holds its key down, and that keeps it on the screen.
    for (let second = 0; second < 8; second++) {
      await screen.keyboard.down('b');
      await screen.waitForTimeout(SECOND);
    }
    await expect(onScreen(screen, `Welkom binnen ${id}`)).toBeVisible();
    await screen.keyboard.up('b');
    await expect(onScreen(screen, `Raak mij aan ${id}`)).toBeVisible({ timeout: 10 * SECOND });

    // Nobody can touch an emergency away.
    await screen.keyboard.press('b');
    await expect(onScreen(screen, `Welkom binnen ${id}`)).toBeVisible();
    await api.send('POST', '/schedules', {
      ...{ name: `Alarm ${id}`, content: { type: 'layout', id: alarm }, level: 'emergency' },
      ...{ targets: [{ type: 'player', id: playerId }], timezone: 'Europe/Brussels', priority: 3 },
      ...{ start: '2026-01-01T00:00', end: null, recurrence: null, enabled: true },
    });
    await expect(onScreen(screen, `Verlaat de zaal ${id}`)).toBeVisible({ timeout: 45 * SECOND });
    await screen.keyboard.press('b');
    await screen.waitForTimeout(2 * SECOND);
    await expect(onScreen(screen, `Verlaat de zaal ${id}`)).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await player.cutPower();
    connection.close();
    await screen.close();
    await rm(directory, { recursive: true });
  }
});
