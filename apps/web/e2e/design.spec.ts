import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { callsOf, Connection, Player } from './player';
import { seeNotice, login, pdf, png, unique } from './support';

async function open(page: Page, account: string, customer: string) {
  await login(page, account);
  await page.getByRole('link', { name: customer }).click();
  await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
  return /klanten\/([\w-]+)/.exec(page.url())?.[1] ?? '';
}

async function tab(page: Page, name: string) {
  const tabs = page.getByRole('navigation', { name: 'Organisatie' });
  await tabs.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name, exact: true, level: 1 })).toBeVisible();
}

const part = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('a design in the house style, partly locked, on a screen', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const id = unique();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-player-'));
  const connection = new Connection();
  const player = new Player(await connection.open(), directory);
  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const blocked: string[] = [];
  for (const watched of [page, screen]) {
    watched.on('console', (message) => {
      if (message.text().includes('Content Security Policy')) blocked.push(message.text());
    });
  }
  try {
    const tenantId = await open(page, 'admin@winkel-demo.test', 'Winkel Demo');
    const api = callsOf(page, tenantId);
    await api.upload(`Logo ${id}`, 'image/png', png(200, 100));

    // The house style: a font of the customer, two colours and a logo.
    await tab(page, 'Huisstijl');
    const file = createRequire(
      path.join(import.meta.dirname, '../../../packages/app-views/package.json'),
    ).resolve('@fontsource/pacifico/files/pacifico-latin-400-normal.woff2');
    const existing = page.getByRole('list', { name: 'Eigen lettertypes' });
    await expect(page.getByLabel('Kies bestanden')).toBeAttached();
    // An earlier run can have left it, and a file can be in the library only once.
    if ((await existing.getByText(/^Letter/).count()) === 0) {
      await page
        .getByLabel('Kies bestanden')
        .setInputFiles({ name: `Letter ${id}.woff2`, mimeType: '', buffer: await readFile(file) });
    }
    const font = existing
      .getByRole('listitem')
      .filter({ hasText: /^Letter/ })
      .first();
    const fontName = (await font.locator('.what').textContent()) ?? '';
    const titles = page.getByLabel('Voor titels');
    await expect(titles.getByRole('option', { name: fontName })).toBeAttached();
    await titles.selectOption(fontName);
    const colors = page.getByRole('list', { name: 'Kleuren' }).getByRole('listitem');
    while ((await colors.count()) < 2) {
      await page.getByRole('button', { name: 'Kleur toevoegen' }).click();
    }
    await page.getByLabel('Kleur 1', { exact: true }).fill('#114477');
    await page.getByLabel('Kleur 2', { exact: true }).fill('#ffcc00');
    await page.getByRole('button', { name: 'Logo kiezen uit media' }).click();
    await page.getByLabel('Media zoeken').fill(`Logo ${id}`);
    await page.getByRole('button', { name: `Logo ${id}` }).click();
    await page.getByRole('button', { name: 'Huisstijl opslaan' }).click();
    await seeNotice(page, 'Huisstijl opgeslagen');

    // A template takes over the house style. A manager locks parts and keeps it as a template.
    await tab(page, 'Schermindelingen');
    await page.getByRole('link', { name: 'Schermindeling maken' }).click();
    await page.getByLabel('Naam').fill(`Welkom ${id}`);
    const templates = page.getByRole('list', { name: 'Sjablonen', exact: true });
    await templates.getByRole('button', { name: 'Welkom Evenement, liggend' }).click();
    await expect(page.getByRole('heading', { name: `Welkom ${id}` })).toBeVisible();
    await part(page, 'Tekst Naam').click();
    await expect(page.getByLabel('Lettertype').locator('option:checked')).toHaveText(fontName);
    const letterLoaded = (on: Page) =>
      on.evaluate(() =>
        [...document.fonts].some(
          ({ family, status }) =>
            family.replaceAll('"', '').startsWith('own-') && status === 'loaded',
        ),
      );
    await expect.poll(() => letterLoaded(page)).toBe(true);
    const lock = page.getByLabel('Wat mogen redacteurs hieraan wijzigen');
    await lock.selectOption('Alleen de inhoud');
    await page.getByLabel('Kies een onderdeel').selectOption('Rand');
    await lock.selectOption('Niets');
    await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
    await expect(page.getByText('Je wijzigingen zijn nog niet opgeslagen.')).toBeHidden();
    await page.getByLabel('Naam van de kopie').fill(`Sjabloon ${id}`);
    await page.getByLabel(/Bewaren als sjabloon/).check();
    await page.getByRole('button', { name: 'Kopie maken' }).click();
    await expect(page.getByRole('heading', { name: `Sjabloon ${id}` })).toBeVisible();
    await expect(page.getByText('Schermen tonen het nooit.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publiceren' })).toBeHidden();

    // An editor makes a layout of it, and can only change what is not locked.
    const other = await browser.newContext({ baseURL: 'http://localhost:3000' });
    const editor = await other.newPage();
    await open(editor, 'editor@winkel-demo.test', 'Winkel Demo');
    await tab(editor, 'Schermindelingen');
    await editor.getByRole('link', { name: 'Schermindeling maken' }).click();
    await editor.getByLabel('Naam').fill(`Onthaal ${id}`);
    await editor
      .getByRole('list', { name: 'Eigen sjablonen' })
      .getByRole('button', { name: `Sjabloon ${id}` })
      .click();
    await expect(editor.getByRole('heading', { name: `Onthaal ${id}` })).toBeVisible();
    await part(editor, 'Tekst Naam').click();
    await expect(editor.getByLabel('Lettergrootte')).toBeDisabled();
    const left = await editor.getByLabel('Van links').inputValue();
    await part(editor, 'Tekst Naam').press('ArrowRight');
    await expect(editor.getByLabel('Van links')).toHaveValue(left);
    await expect(editor.getByRole('button', { name: 'Onderdeel verwijderen' })).toBeDisabled();
    await editor.getByRole('textbox', { name: 'Tekst', exact: true }).fill(`<i>Feest</i> ${id}`);
    await part(editor, 'Tekst Datum').click();
    await editor.getByRole('button', { name: 'Onderdeel verwijderen' }).click();
    await editor.getByRole('button', { name: 'Vorm toevoegen' }).click();
    await editor.getByRole('combobox', { name: 'Vorm', exact: true }).selectOption('pijl');
    await editor.getByRole('button', { name: 'Publiceren' }).click();
    await expect(editor.getByText(/Schermen tonen versie 1/)).toBeVisible();
    const layoutId = editor.url().split('/').at(-1);
    await other.close();

    // The screen shows it with the font of the customer, also without a connection.
    const { id: playerId } = await api.send<{ id: string }>('POST', '/players', {
      name: `Ontwerp ${id}`,
    });
    await api.send('PUT', '/default-content', {
      ...{ scope: { type: 'player', id: playerId }, content: { type: 'layout', id: layoutId } },
    });
    await screen.goto(await player.start());
    const code = await screen.locator('#pairing strong').textContent();
    await api.send('POST', `/players/${playerId}/pair`, { code });
    // Text of a customer stays text, whatever it looks like.
    const words = screen.getByText(`<i>Feest</i> ${id}`);
    await expect(words).toBeVisible({ timeout: 30_000 });
    await expect(screen.locator('.element-shape')).toHaveCount(2);
    await expect.poll(() => letterLoaded(screen)).toBe(true);
    connection.close();
    await player.cutPower();
    await screen.goto(await player.start());
    await expect(words).toBeVisible();
    await expect.poll(() => letterLoaded(screen)).toBe(true);
    expect(blocked).toEqual([]);
  } finally {
    await screen.close();
    await player.cutPower();
    connection.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('the pages of a document in a folder become a playlist', async ({ page }) => {
  const id = unique();
  await open(page, 'editor@cafe-demo.test', 'Café Demo');
  await tab(page, 'Media');
  await page.getByRole('button', { name: 'Map maken' }).click();
  await page.getByLabel('Naam van de nieuwe map').fill(`Documenten ${id}`);
  await page.getByRole('button', { name: 'Map opslaan' }).click();
  const here = page.getByRole('navigation', { name: 'Map' });
  await expect(here).toContainText(`Documenten ${id}`);
  await page.getByLabel('Kies bestanden').setInputFiles({
    ...{ name: `Weekmenu ${id}.pdf`, mimeType: 'application/pdf' },
    buffer: pdf([`Soep ${id}`, `Pasta ${id}`, `Vis ${id}`]),
  });

  // Every page is an image, in a folder with the name of the document.
  await page.getByRole('button', { name: `Weekmenu ${id}` }).click({ timeout: 30_000 });
  const media = page.getByRole('list', { name: 'Media', exact: true }).getByRole('listitem');
  await expect(media).toHaveCount(3);
  await media
    .filter({ hasText: `Weekmenu ${id} 1` })
    .getByRole('link')
    .click();
  await expect(page.getByText('WEBP, omgezet uit PDF')).toBeVisible();
  await page.goBack();

  // One of them goes to the folder around it.
  await page.getByRole('button', { name: `Documenten ${id}` }).click();
  await page.getByRole('button', { name: `Weekmenu ${id}` }).click();
  await page.getByRole('button', { name: 'Meerdere kiezen' }).click();
  await page.getByRole('checkbox', { name: `Weekmenu ${id} 3` }).check();
  await page.getByLabel('Naar map').selectOption(`Documenten ${id}`);
  await page.getByRole('button', { name: 'Verplaatsen' }).click();
  await expect(media).toHaveCount(2);
  await page.getByRole('button', { name: 'Klaar met kiezen' }).click();
  await page.getByRole('button', { name: 'Map verwijderen' }).click();
  await page.getByRole('button', { name: 'Ja, verwijderen' }).click();
  await expect(page.locator('main').getByText('Deze map is niet leeg.')).toBeVisible();

  await page.getByRole('button', { name: 'Afspeellijst maken van deze map' }).click();
  await page.getByRole('button', { name: 'Ja, maken' }).click();
  await expect(page.getByRole('heading', { name: `Weekmenu ${id}` })).toBeVisible();
  const items = page.getByRole('list', { name: 'Items' }).getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText(`Weekmenu ${id} 1`);
});

test('an emergency message is ready with one click', async ({ page }) => {
  const id = unique();
  const tenantId = await open(page, 'admin@cafe-demo.test', 'Café Demo');
  await callsOf(page, tenantId).send('POST', '/players', { name: `Inkom ${id}` });
  await tab(page, 'Planning');
  await page.getByRole('link', { name: 'Noodmelding' }).click();
  await page.getByLabel('Schermen hangen').selectOption('staand');
  await page.getByRole('button', { name: 'Ontruiming' }).click();
  await expect(page.getByText('staat klaar')).toBeVisible();
  await expect(page.getByLabel('Wat speelt er').locator('option:checked')).toHaveText(
    'Noodmelding: Ontruiming (staand)',
  );
  await page.getByRole('textbox', { name: 'Naam' }).fill(`Oefening ${id}`);
  await page.getByRole('checkbox', { name: `Inkom ${id}` }).check();
  await page.getByRole('button', { name: 'Noodmelding opslaan' }).click();
  const row = page.getByRole('table').getByRole('row', { name: `Oefening ${id}` });
  await expect(row).toContainText('tot iemand het stopt');
  // Leaves nothing on for others that use this customer.
  await row.getByRole('button', { name: 'Uitschakelen' }).click();
  await row.getByRole('button', { name: 'Ja, uitschakelen' }).click();
  await expect(row).toContainText('uitgeschakeld');
});

test('explains that free photos are not switched on', async ({ page }) => {
  test.skip(Boolean(process.env.PEXELS_API_KEY), 'This server has a key for the photos');
  await open(page, 'editor@winkel-demo.test', 'Winkel Demo');
  await tab(page, 'Media');
  await page.getByRole('button', { name: 'Gratis foto’s zoeken' }).click();
  await page.getByLabel('Waarnaar zoek je').fill('koffie');
  await page.getByRole('button', { name: 'Foto’s zoeken', exact: true }).click();
  await expect(page.getByText('nog niet ingeschakeld')).toBeVisible();
});
