import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { callsOf, Connection, Player } from './player';
import { login, unique } from './support';

const LOOK = { language: 'nl', color: '#ffffff', accent: '#ffcc00', background: '#204060' };
const ALL_DAY = {
  ...{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '00:00', endTime: '00:00' },
  ...{ firstDate: null, lastDate: null, enabled: true },
};

type Api = ReturnType<typeof callsOf>;

async function openProducts(page: Page) {
  const tabs = page.getByRole('navigation', { name: 'Organisatie' });
  await tabs.getByRole('link', { name: 'Producten' }).click();
}

async function apiOf(page: Page) {
  await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
  const [, tenantId = ''] = /klanten\/([\w-]+)/.exec(page.url()) ?? [];
  return callsOf(page, tenantId);
}

/** The development database stays, and a customer can have only so many categories. */
async function emptyCategory(api: Api, name: string): Promise<string | undefined> {
  const { categories } = await api.send<{
    categories: { id: string; name: string; products: { id: string }[] }[];
  }>('GET', '/catalog');
  const category = categories.find((it) => it.name === name);
  for (const { id } of category?.products ?? []) {
    await api.send('DELETE', `/catalog/products/${id}`);
  }
  return category?.id;
}

async function removeCategory(api: Api, name: string) {
  const id = await emptyCategory(api, name);
  if (id) await api.send('DELETE', `/catalog/categories/${id}`);
}

test('an editor fills in products, a happy hour and a menu', async ({ page }) => {
  const id = unique();
  const category = `Dranken ${id}`;
  await login(page, 'editor@winkel-demo.test');
  await page.getByRole('link', { name: 'Winkel Demo' }).click();
  const api = await apiOf(page);
  await openProducts(page);

  await page.getByLabel('Naam van de categorie').fill(category);
  await page.getByRole('button', { name: 'Categorie toevoegen' }).click();
  const section = page.getByRole('region', { name: category });
  await section.getByText(`Product toevoegen aan ${category}`).click();
  const add = section.getByRole('button', { name: 'Product toevoegen' });
  await section.getByLabel('Naam van het product').fill('Pils');
  await section.getByLabel('Prijs in euro').fill('drie');
  await add.click();
  await expect(section.getByText('Schrijf een prijs zoals 3,50.')).toBeVisible();
  await section.getByLabel('Prijs in euro').fill('3');
  await section.getByRole('button', { name: /^Nog een prijs/ }).click();
  await section.getByLabel('Waarvoor').first().fill('25 cl');
  await section.getByLabel('Prijs in euro').nth(1).fill('5,50');
  await section.getByLabel('Waarvoor').nth(1).fill('50 cl');
  await section.getByLabel('Ik heb de allergenen nagekeken').check();
  await section.getByLabel('gluten').check();
  await add.click();
  const pils = section.getByRole('listitem').filter({ hasText: 'Pils' });
  await expect(pils).toContainText('25 cl € 3,00, 50 cl € 5,50');
  await expect(pils).toContainText('Bevat: gluten');

  // The form is empty again for the next one. This one has no allergens filled in.
  await section.getByLabel('Naam van het product').fill('Kriek');
  await section.getByLabel('Prijs in euro').fill('4');
  await add.click();
  await expect(section.getByText('Allergenen nog niet nagekeken')).toBeVisible();
  await section.getByRole('button', { name: 'Kriek omhoog' }).click();
  await expect(section.getByRole('listitem').first()).toContainText('Kriek');

  // Everything so far is only saved. Another test can publish this customer's products too.
  const publishing = page.getByRole('region', { name: 'Publiceren' });
  await publishing.getByRole('button', { name: 'Publiceren' }).click();
  await expect(publishing).toContainText(/Schermen tonen versie \d+/);
  await expect(publishing).not.toContainText('Er zijn opgeslagen wijzigingen');

  await page.getByRole('link', { name: 'Acties en happy hour' }).click();
  await page.getByLabel('Naam op het scherm').last().fill(`Happy ${id}`);
  await page.getByLabel('Procent').last().fill('50');
  await page.getByLabel(`Alles in ${category}`).last().check();
  await page.getByLabel('De hele dag').last().check();
  await page.getByRole('button', { name: 'Actie toevoegen' }).click();
  const card = page.getByRole('listitem').filter({ hasText: `Happy ${id}` });
  await expect(card).toContainText('50% korting, elke dag de hele dag · loopt nu');

  const tabs = page.getByRole('navigation', { name: 'Organisatie' });
  await tabs.getByRole('link', { name: 'Apps' }).click();
  await page.getByRole('link', { name: 'App maken' }).click();
  await page.getByRole('button', { name: 'Menukaart of prijslijst' }).click();
  await page.getByRole('textbox', { name: /^Naam Alleen/ }).fill(`Kaart ${id}`);
  await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(page.locator('main').getByText('Kies minstens één categorie.')).toBeVisible();
  await page.getByLabel(`${category} (2)`).check();
  const preview = page.getByRole('region', { name: 'Voorbeeld' }).locator('.app-menu').first();
  await expect(preview).toContainText('Kriek');
  await expect(preview).toContainText('2,00');
  await expect(preview).toContainText('Vraag ons gerust naar allergenen.');
  await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(page.getByRole('heading', { name: `Kaart ${id}` })).toBeVisible();
  const [, appId = ''] = /apps\/([\w-]+)/.exec(page.url()) ?? [];

  // One click, and the menu shows it.
  await openProducts(page);
  await page.getByRole('button', { name: 'Kriek uitverkocht' }).click();
  await expect(page.getByRole('button', { name: 'Kriek weer beschikbaar' })).toBeVisible();

  const promotions = await api.send<{ promotions: { id: string; name: string }[] }>(
    'GET',
    '/catalog',
  );
  const happy = promotions.promotions.find(({ name }) => name === `Happy ${id}`);
  await api.send('DELETE', `/catalog/promotions/${happy?.id}`);
  await api.send('DELETE', `/apps/${appId}`);
  await removeCategory(api, category);
});

test('an editor imports products from Excel', async ({ page }) => {
  await login(page, 'editor@winkel-demo.test');
  await page.getByRole('link', { name: 'Winkel Demo' }).click();
  const api = await apiOf(page);
  await removeCategory(api, 'Excel-soepen');
  await removeCategory(api, 'Excel-bieren');
  await openProducts(page);
  await page.getByRole('link', { name: 'Excel', exact: true }).click();
  const choose = page.getByLabel(/^Kies een bestand/);

  await choose.setInputFiles({
    ...{ name: 'kaart.xlsx', mimeType: 'application/octet-stream' },
    buffer: Buffer.from('dit is geen spreadsheet'),
  });
  await expect(page.getByText('met minstens de titels Categorie en Naam')).toBeVisible();

  // Made with a real spreadsheet library, see the fixture.
  const file = path.join(import.meta.dirname, 'fixtures/producten.xlsx');
  await choose.setInputFiles(file);
  await expect(page.getByText('Rij 6: Tripel: “veel” is geen prijs.')).toBeVisible();
  await expect(
    page.getByRole('row', { name: /Tomatensoep € 6,50 gluten, selderij/ }),
  ).toBeVisible();
  await expect(page.getByRole('row', { name: /Pils <vat> 25 cl € 3,00, 50 cl/ })).toBeVisible();
  await page.getByRole('button', { name: '3 producten bewaren' }).click();
  await expect(page.getByText('Klaar: 3 toegevoegd, 0 aangepast')).toBeVisible();

  await choose.setInputFiles(file);
  await page.getByRole('button', { name: '3 producten bewaren' }).click();
  await expect(page.getByText('0 toegevoegd, 0 aangepast, 3 ongewijzigd')).toBeVisible();

  // What is downloaded can be imported again.
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Mijn producten downloaden' }).click();
  const list = await readFile(await (await waiting).path());
  expect(list.toString()).toContain('Excel-soepen;Tomatensoep;Met balletjes & room;6,50');
  await choose.setInputFiles({ name: 'producten.csv', mimeType: 'text/csv', buffer: list });
  await page.getByRole('button', { name: /producten bewaren$/ }).click();
  await expect(page.getByText(/0 toegevoegd, 0 aangepast/)).toBeVisible();

  await page.getByRole('link', { name: 'Bekijk je producten' }).click();
  await expect(page.getByRole('button', { name: 'Pompoensoep weer beschikbaar' })).toBeVisible();
  await removeCategory(api, 'Excel-soepen');
  await removeCategory(api, 'Excel-bieren');
});

test('a screen follows sold out and a promotion, and keeps its menu offline', async ({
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
    const api = await apiOf(page);
    const make = async (url: string, body: object) =>
      (await api.send<{ id: string }>('POST', url, body)).id;

    // Menus of earlier runs still show it, so it cannot be removed.
    const category = 'Voor de schermtest';
    const categoryId =
      (await emptyCategory(api, category)) ??
      (await make('/catalog/categories', { name: category }));
    const product = (name: string, cents: number) => ({
      ...{ categoryId, name, description: '', allergens: [] },
      prices: [{ label: '', cents }],
    });
    const soup = await make('/catalog/products', product('Tomatensoep', 650));
    const name = '<b>Kaaskroketten</b>';
    await make('/catalog/products', product(name, 1200));
    const appId = await api.newApp({
      ...{ name: `Kaart ${id}`, type: 'menu' },
      settings: {
        ...{ ...LOOK, title: 'Vandaag', categoryIds: [categoryId], columns: 1 },
        ...{ showDescriptions: true, showAllergens: true, soldOut: 'strike' },
      },
    });
    const playlist = await make('/playlists', { name: `Menu ${id}` });
    await api.publish(playlist, [{ appId, durationMs: 60_000 }]);
    const playerId = await make('/players', { name: `Scherm ${id}` });
    await api.send('PUT', '/default-content', {
      ...{ scope: { type: 'player', id: playerId }, content: { type: 'playlist', id: playlist } },
    });
    await screen.goto(await player.start());
    const code = await screen.locator('#pairing strong').textContent();
    await api.send('POST', `/players/${playerId}/pair`, { code });

    // The next round is prepared behind it, which is the same menu.
    const menu = screen.locator('.app-menu').first();
    await expect(menu).toContainText('6,50', { timeout: 30_000 });
    // Text of a customer stays text.
    await expect(menu).toContainText(name);
    await expect(menu).not.toContainText('Uitverkocht');

    await api.send('PUT', `/catalog/products/${soup}/sold-out`, { soldOut: true });
    await expect(menu).toContainText('Uitverkocht', { timeout: 45_000 });
    const promotion = await make('/catalog/promotions', {
      ...{ ...ALL_DAY, name: 'Happy hour', discount: { type: 'percent', percent: 25 } },
      ...{ categoryIds: [categoryId], productIds: [] },
    });
    await api.send('POST', '/catalog/publish');
    await expect(menu).toContainText('9,00', { timeout: 45_000 });
    await expect(menu).toContainText('Happy hour');

    connection.close();
    await player.cutPower();
    await screen.goto(await player.start());
    await expect(menu).toContainText('9,00');
    await expect(menu).toContainText('Uitverkocht');
    expect(errors).toEqual([]);
    await api.send('DELETE', `/catalog/promotions/${promotion}`);
  } finally {
    await screen.close();
    await player.cutPower();
    connection.close();
    await rm(directory, { recursive: true, force: true });
  }
});
