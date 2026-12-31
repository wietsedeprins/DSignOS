import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { callsOf, Connection, Player } from './player';
import { login, unique } from './support';

const LOOK = { language: 'nl', color: '#ffffff', accent: '#ffcc00', background: '#204060' };

async function newApp(page: Page, kind: string) {
  const tabs = page.getByRole('navigation', { name: 'Organisatie' });
  await tabs.getByRole('link', { name: 'Apps' }).click();
  await page.getByRole('link', { name: 'App maken' }).click();
  await page.getByRole('button', { name: kind }).click();
}

test('an editor makes apps and puts one in a playlist', async ({ page }) => {
  const id = unique();
  await login(page, 'editor@winkel-demo.test');
  await page.getByRole('link', { name: 'Winkel Demo' }).click();
  const preview = page.getByRole('region', { name: 'Voorbeeld' });
  const save = page.getByRole('button', { name: 'Opslaan', exact: true });

  // A wifi password that is too short is explained, and nothing is saved.
  await newApp(page, 'Wifi delen');
  await page.getByRole('textbox', { name: /^Naam Alleen/ }).fill(`Wifi ${id}`);
  await page.getByLabel('Naam van het netwerk').fill('Gasten');
  await expect(preview.getByText('Vul de velden in')).toBeVisible();
  await page.getByLabel('Wachtwoord', { exact: true }).fill('koffie123');
  await expect(preview.locator('svg').first()).toBeVisible();
  const box = await preview.locator('.screen').first().boundingBox();
  expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(16 / 9, 1);
  await save.click();
  await expect(page.getByRole('heading', { name: `Wifi ${id}` })).toBeVisible();
  // Saving is not publishing.
  await expect(page.getByText('Nog niet gepubliceerd')).toBeVisible();
  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(page.getByText('Gepubliceerd. Schermen')).toBeVisible();
  await page.getByLabel('Naam van het netwerk').fill('Gasten 2');
  await save.click();
  await expect(page.getByText('Er zijn opgeslagen wijzigingen')).toBeVisible();
  await expect(save).toBeDisabled();

  // The weather needs a place, and is then fetched by the server.
  await newApp(page, 'Weer');
  await page.getByRole('textbox', { name: /^Naam Alleen/ }).fill(`Weer ${id}`);
  await save.click();
  await expect(page.locator('main').getByText('Kies eerst een plaats.')).toBeVisible();
  await page.getByLabel('Plaats zoeken').fill('luik');
  await page.getByRole('button', { name: 'Luik' }).first().click();
  await expect(page.getByLabel('Naam op het scherm')).toHaveValue('Luik');
  await save.click();
  await expect(page.getByRole('heading', { name: `Weer ${id}` })).toBeVisible();
  // Without a contact for the source in deploy/.env, the page says so.
  if (!process.env.WEATHER_CONTACT) {
    await expect(page.getByText('nog niet ingeschakeld')).toBeVisible({ timeout: 30_000 });
  }

  const tabs = page.getByRole('navigation', { name: 'Organisatie' });
  await tabs.getByRole('link', { name: 'Afspeellijsten' }).click();
  await page.getByRole('textbox', { name: 'Naam', exact: true }).fill(`Lijst ${id}`);
  await page.getByRole('button', { name: 'Afspeellijst maken' }).click();
  await page.getByRole('button', { name: `Wifi ${id} toevoegen` }).click();
  await expect(page.getByText('Eén ronde duurt 0:15.')).toBeVisible();
  await page.getByLabel(`Seconden voor Wifi ${id}`).fill('20');
  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(page.getByText(/Schermen tonen versie 1/)).toBeVisible();
  await expect(page.getByText('Eén ronde duurt 0:20.')).toBeVisible();

  await tabs.getByRole('link', { name: 'Apps' }).click();
  await page.getByRole('link', { name: `Wifi ${id}` }).click();
  await expect(page.getByRole('link', { name: `Lijst ${id}` })).toBeVisible();
  await page.getByRole('button', { name: 'App verwijderen' }).click();
  await page.getByRole('button', { name: 'Ja, verwijderen' }).click();
  await expect(page.locator('main').getByText('Deze app wordt nog gebruikt.')).toBeVisible();
});

test('a screen shows apps, follows a change after publishing, and goes on offline', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const id = unique();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-player-'));
  const connection = new Connection();
  const player = new Player(await connection.open(), directory);
  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  screen.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('Content Security Policy')) {
      errors.push(message.text());
    }
  });
  try {
    await login(page, 'owner@cafe-demo.test');
    await page.getByRole('link', { name: 'Café Demo' }).click();
    await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
    const [, tenantId = ''] = /klanten\/([\w-]+)/.exec(page.url()) ?? [];
    const api = callsOf(page, tenantId);
    const make = async (url: string, body: object) =>
      (await api.send<{ id: string }>('POST', url, body)).id;

    const text = {
      ...{ name: `Tekst ${id}`, type: 'text' },
      settings: { ...LOOK, title: 'Dagsoep', body: '<b>Pompoen</b>', align: 'left' },
    };
    const textId = await api.newApp(text);
    const tickerId = await api.newApp({
      ...{ name: `Lichtkrant ${id}`, type: 'ticker' },
      settings: { ...LOOK, lines: ['Happy hour'], speed: 'fast' },
    });
    // Nothing was fetched for this one, so the playlist skips it.
    const agendaId = await api.newApp({
      ...{ name: `Agenda ${id}`, type: 'agenda', source: { url: 'https://127.0.0.1/a.ics' } },
      settings: { ...LOOK, title: 'Leeg', days: 7, maxEvents: 5, showLocation: true },
    });
    const playlist = await make('/playlists', { name: `Apps ${id}` });
    await api.publish(playlist, [
      { appId: agendaId, durationMs: 60_000 },
      { appId: textId, durationMs: 60_000 },
    ]);
    const layout = await make('/layouts', { name: `Raam ${id}`, width: 1920, height: 1080 });
    const zone = { x: 0, width: 1920, fit: 'contain' };
    await api.send('PATCH', `/layouts/${layout}`, {
      zones: [
        { ...zone, name: 'Boven', y: 0, height: 900, content: { type: 'playlist', id: playlist } },
        { ...zone, name: 'Onder', y: 900, height: 180, content: { type: 'app', id: tickerId } },
      ],
    });
    await api.send('POST', `/layouts/${layout}/publish`);
    const playerId = await make('/players', { name: `Scherm ${id}` });
    await api.send('PUT', '/default-content', {
      ...{ scope: { type: 'player', id: playerId }, content: { type: 'layout', id: layout } },
    });

    await screen.goto(await player.start());
    const code = await screen.locator('#pairing strong').textContent();
    await api.send('POST', `/players/${playerId}/pair`, { code });

    // The next item is prepared behind it, which here is the same app.
    const shown = (text: string) => screen.getByText(text).first();
    // Text of a customer stays text, whatever it looks like.
    await expect(shown('<b>Pompoen</b>')).toBeVisible({ timeout: 30_000 });
    await expect(screen.getByText('Leeg')).toHaveCount(0);
    const ticker = screen.locator('.app-ticker');
    await expect(ticker).toContainText('Happy hour');
    const place = () => ticker.evaluate((element) => element.getBoundingClientRect().x);
    const before = await place();
    await expect.poll(place).not.toBe(before);
    // As large as possible, but completely inside its zone.
    const fits = await screen
      .locator('.app-body')
      .first()
      .evaluate((element) => {
        const [body, zone] = [element.getBoundingClientRect(), element.closest('.zone')];
        const box = zone?.getBoundingClientRect();
        return box && body.bottom <= box.bottom && body.right <= box.right && body.height > 60;
      });
    expect(fits).toBe(true);

    await api.send('PUT', `/apps/${textId}`, {
      ...{ ...text, settings: { ...text.settings, body: 'Tomaat' } },
    });
    await api.send('POST', `/apps/${textId}/publish`);
    await expect(shown('Tomaat')).toBeVisible({ timeout: 45_000 });

    connection.close();
    await player.cutPower();
    await screen.goto(await player.start());
    await expect(shown('Tomaat')).toBeVisible();
    await expect(ticker).toContainText('Happy hour');
    expect(errors).toEqual([]);
  } finally {
    await screen.close();
    await player.cutPower();
    connection.close();
    await rm(directory, { recursive: true, force: true });
  }
});
