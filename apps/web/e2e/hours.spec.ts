import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { callsOf, Connection, Player } from './player';
import { login, png, unique } from './support';

const SECOND = 1_000;

test('televisions follow the opening hours, and a person can go against them', async ({
  page,
  browser,
}) => {
  test.setTimeout(180 * SECOND);
  page.setDefaultTimeout(20 * SECOND);
  const id = unique();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-player-'));
  const connection = new Connection();
  const player = new Player(await connection.open(), directory);
  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await login(page, 'owner@cafe-demo.test');
    await page.getByRole('link', { name: 'Café Demo' }).click();
    await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
    const base = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
    const api = callsOf(page, base.split('/')[2] ?? '');
    const make = async (url: string, body: object) =>
      (await api.send<{ id: string }>('POST', url, body)).id;
    const place = await make('/locations', { name: `Zaak ${id}`, timezone: 'Europe/Brussels' });
    const picture = await api.upload(`Foto ${id}`, 'image/png', png());
    const playlist = await make('/playlists', { name: `Lijst ${id}` });
    await api.publish(playlist, [{ mediaId: picture }]);
    const television = await make('/players', { name: `Tv ${id}`, locationId: place });
    await api.send('PUT', '/default-content', {
      scope: { type: 'player', id: television },
      content: { type: 'playlist', id: playlist },
    });
    const pair = async () => {
      const code = await screen.locator('#pairing strong').innerText();
      await api.send('POST', `/players/${television}/pair`, { code });
    };

    // The hours of the place: closed on Monday, and an evening that is longer than the others.
    await page.goto(`${base}/locaties/${place}`);
    await page.getByLabel(/^De schermen gaan aan en uit/).check();
    const monday = page.getByRole('group', { name: 'Maandag' });
    await monday.getByLabel('Van').fill('11:00');
    await monday.getByLabel('Tot').fill('01:00');
    await expect(monday.getByText('op de volgende dag')).toBeVisible();
    await page.getByRole('button', { name: 'Alle dagen zoals maandag' }).click();
    await monday.getByRole('button', { name: /verwijderen$/ }).click();
    await expect(monday.getByText('Gesloten')).toBeVisible();
    const sunday = page.getByRole('group', { name: 'Zondag' });
    await sunday.getByRole('button', { name: 'Uren toevoegen' }).click();
    await page.getByLabel('Op een Belgische feestdag').selectOption('closed');
    await page.getByRole('button', { name: 'Uitzondering toevoegen' }).click();
    const exception = page.getByRole('group', { name: 'Uitzondering 1' });
    await exception.getByLabel(/^Naam/).fill('Zomervakantie');
    await exception.getByLabel('Eerste dag').fill('2027-07-12');
    await exception.getByLabel('Laatste dag').fill('2027-07-25');
    await page.getByLabel(/alleen ’s nachts downloaden$/).check();
    await page.getByLabel('De players elke dag herstarten').check();
    await page.getByRole('button', { name: 'Uren opslaan' }).click();
    await expect(page.getByText('Opgeslagen.')).toBeVisible();
    await expect(page.getByText(/Gaat volgens de uren (aan|uit) op/)).toBeVisible();
    await page.reload();
    await expect(monday.getByText('Gesloten')).toBeVisible();
    await expect(sunday.getByLabel('Van')).toHaveCount(2);
    await expect(exception.getByLabel('Laatste dag')).toHaveValue('2027-07-25');

    // This screen has its own idea.
    await page.goto(`${base}/players/${television}`);
    await page.getByText('Uren en manier van uitzetten').click();
    await page.getByLabel('Wanneer staat dit scherm aan').selectOption('always');
    await page.getByLabel('Hoe gaat de tv uit').selectOption('signal');
    await page.getByRole('button', { name: 'Televisie opslaan' }).click();
    await expect(page.getByLabel('Hoe gaat de tv uit')).toHaveValue('signal');

    const address = await player.start();
    await screen.goto(address);
    await pair();
    const image = screen.locator('#stage img');
    await expect(image).toBeVisible({ timeout: 40 * SECOND });
    const order = async () =>
      (await (await fetch(`${address}/api/tv`)).json()) as { wanted: string; how: string };
    expect(await order()).toMatchObject({ wanted: 'on', how: 'signal' });

    await expect(page.getByText('De tv staat aan.')).toBeVisible({ timeout: 30 * SECOND });
    await page.getByRole('button', { name: 'Tv uit' }).click();
    await expect(page.getByText('Verstuurd.')).toBeVisible();
    await expect(image).toBeHidden({ timeout: 30 * SECOND });
    expect(await order()).toMatchObject({ wanted: 'off' });
    await expect(page.getByText('De tv staat uit, omdat iemand het vroeg.')).toBeVisible({
      timeout: 40 * SECOND,
    });
    await page.getByRole('button', { name: 'Uren volgen' }).click();
    await expect(image).toBeVisible({ timeout: 30 * SECOND });

    // The whole day, so that it goes on whenever this test runs.
    await page.goto(`${base}/planning`);
    await page.getByRole('link', { name: 'Volume en tv-ingang' }).click();
    const form = page.getByRole('region', { name: 'Moment toevoegen' });
    await form.getByLabel('Naam').fill(`Match ${id}`);
    await form.getByLabel('Wat moet er gebeuren').selectOption('input');
    await form.getByLabel(/^Op welke HDMI-ingang/).selectOption('2');
    await form.getByLabel('De hele dag').check();
    await form.getByLabel(`Tv ${id}`).check();
    await form.getByRole('button', { name: 'Toevoegen' }).click();
    const card = page
      .getByRole('list', { name: 'Momenten' })
      .getByRole('listitem')
      .filter({
        hasText: `Match ${id}`,
      });
    await expect(card).toContainText('Tv op HDMI 2, elke dag de hele dag');
    await expect(image).toBeHidden({ timeout: 40 * SECOND });
    expect(await order()).toMatchObject({ wanted: 'input', hdmi: 2 });
    await page.goto(`${base}/players`);
    const row = page.getByRole('row').filter({ hasText: `Tv ${id}` });
    await expect(row).toContainText('Tv toont een ander toestel', { timeout: 40 * SECOND });

    await page.goto(`${base}/planning/momenten`);
    await card.getByRole('button', { name: 'Verwijderen' }).click();
    await card.getByRole('button', { name: 'Ja, verwijderen' }).click();
    await expect(card).toBeHidden();
    await expect(image).toBeVisible({ timeout: 40 * SECOND });
  } finally {
    await screen.close();
    await player.cutPower();
    connection.close();
    await rm(directory, { recursive: true, force: true });
  }
});
