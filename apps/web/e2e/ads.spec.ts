import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { callsOf, Connection, Player } from './player';
import { login, png, unique } from './support';

async function open(page: Page, account: string): Promise<string> {
  await login(page, account);
  await page.getByRole('link', { name: 'Café Demo' }).click();
  await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
  return /klanten\/([\w-]+)/.exec(page.url())?.[1] ?? '';
}

async function ads(page: Page, name: string) {
  const tabs = page.getByRole('navigation', { name: 'Organisatie' });
  await tabs.getByRole('link', { name: 'Reclame' }).click();
  const link = page.getByRole('navigation', { name: 'Reclame' }).getByRole('link', { name });
  await link.click();
  await expect(link).toHaveAttribute('aria-current', 'page');
}

async function confirm(page: Page, label: string, yes: string) {
  await page.getByRole('button', { name: label, exact: true }).click();
  await page.getByRole('button', { name: yes }).click();
}

async function newCampaign(page: Page, name: string, advertiser: string) {
  await ads(page, 'Adverteerders');
  await page.getByRole('textbox', { name: 'Naam' }).last().fill(advertiser);
  await page.getByRole('button', { name: 'Adverteerder toevoegen' }).click();
  await expect(page.getByRole('heading', { name: advertiser })).toBeVisible();
  await ads(page, 'Campagnes');
  await page.getByRole('textbox', { name: 'Naam' }).fill(name);
  await page.getByLabel('Adverteerder').selectOption(advertiser);
  await page.getByRole('button', { name: 'Campagne maken' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

test('an advertisement goes from booking to a screen, and into the report', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const id = unique();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-player-'));
  const connection = new Connection();
  const player = new Player(await connection.open(), directory);
  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    const tenantId = await open(page, 'owner@cafe-demo.test');
    const api = callsOf(page, tenantId);
    const upload = (name: string) => api.upload(`${name} ${id}`, 'image/png', png(640, 360));
    const [own, poster] = [await upload('Menu'), await upload('Poster')];
    const create = (url: string, name: string) =>
      api.send<{ id: string }>('POST', url, { name: `${name} ${id}` });
    const { id: playerId } = await create('/players', 'Reclamescherm');
    const { id: playlistId } = await create('/playlists', 'Lijst');
    await api.publish(playlistId, [{ mediaId: own, durationMs: 1_500 }]);
    await api.send('PUT', '/default-content', {
      scope: { type: 'player', id: playerId },
      content: { type: 'playlist', id: playlistId },
    });

    // A place in the playlist of the customer.
    await ads(page, 'Reclameplaatsen');
    await page.getByRole('textbox', { name: 'Naam' }).last().fill(`Plaats ${id}`);
    await page.getByLabel('Seconden').last().fill('3');
    await page.getByRole('button', { name: 'Reclameplaats toevoegen' }).click();
    await expect(page.getByRole('heading', { name: `Plaats ${id}` })).toBeVisible();
    await page.goto(`/klanten/${tenantId}/afspeellijsten/${playlistId}`);
    await page.getByRole('button', { name: `Plaats ${id} toevoegen` }).click();
    await expect(page.getByRole('list', { name: 'Items' }).getByRole('listitem')).toHaveCount(2);
    await page.getByRole('button', { name: 'Publiceren' }).click();
    await expect(page.getByText(/Schermen tonen versie 2/)).toBeVisible();

    // The campaign.
    await newCampaign(page, `Zomer ${id}`, `Brouwerij ${id}`);
    await page.getByLabel('Media zoeken').fill(`Poster ${id}`);
    await page.getByRole('button', { name: `Poster ${id}` }).click();
    await expect(page.getByRole('list', { name: 'Advertenties' })).toContainText(`Poster ${id}`);
    await page.getByLabel('Reclameplaats').selectOption({ label: `Plaats ${id} (liggend, 3 s)` });
    await page.getByRole('checkbox', { name: `Reclamescherm ${id}` }).check();
    await page.getByLabel(/Hoogstens per dag/).fill('500');
    await page.getByRole('button', { name: 'Boeking toevoegen' }).click();
    const bookings = page.getByRole('list', { name: 'Boekingen' });
    await expect(bookings).toContainText('elke dag de hele dag');
    await expect(bookings).toContainText('0 weergaven, hoogstens 500 per dag op elk scherm');

    // The screen, with nothing but its own content.
    await screen.goto(await player.start());
    const code = await screen.locator('#pairing strong').textContent();
    await api.send('POST', `/players/${playerId}/pair`, { code });
    const picture = (media: string) => screen.locator(`.zone img:not(.waiting)[src="${media}"]`);
    const shaOf = async (mediaId: string) =>
      (await api.send<{ sha256: string }>('GET', `/media/${mediaId}`)).sha256;
    const [menu, ad] = [
      picture(`/media/${await shaOf(own)}`),
      picture(`/media/${await shaOf(poster)}`),
    ];
    await expect(menu).toBeVisible({ timeout: 60_000 });

    // The campaign alone is not enough: somebody must have looked at the poster too.
    await confirm(page, 'Campagne goedkeuren', 'Ja, goedkeuren');
    await expect(page.getByText('Status: loopt')).toBeVisible();
    await expect(page.getByText('Er is nog geen goedgekeurde afbeelding')).toBeVisible();
    await expect(ad).toBeHidden();
    await confirm(page, 'Goedkeuren', 'Ja, goedkeuren');
    await expect(page.getByText('Er is nog geen goedgekeurde afbeelding')).toBeHidden();
    await expect(ad).toBeVisible({ timeout: 30_000 });
    await expect(menu).toBeVisible();

    // Without a connection it goes on, and the plays arrive later.
    connection.close();
    for (let round = 0; round < 2; round++) {
      await expect(ad).toBeVisible();
      await expect(menu).toBeVisible();
    }
    await connection.open();
    const plays = async () =>
      (
        await api.send<{ items: { name: string; plays: number }[] }>(
          'GET',
          '/ad-campaigns?limit=100',
        )
      ).items.find(({ name }) => name === `Zomer ${id}`)?.plays ?? 0;
    await expect.poll(plays, { timeout: 60_000 }).toBeGreaterThanOrEqual(3);

    // Pausing takes it off the screen, and leaves the rest.
    await confirm(page, 'Pauzeren', 'Ja, pauzeren');
    await expect(page.getByText('Status: gepauzeerd')).toBeVisible();
    await expect(async () => {
      for (let i = 0; i < 12; i++) {
        expect(await ad.count()).toBe(0);
        await screen.waitForTimeout(500);
      }
    }).toPass({ timeout: 60_000 });
    await expect(menu).toBeVisible();

    await page.getByRole('link', { name: /geverifieerde weergaven/ }).click();
    const table = page.getByRole('table', { name: 'Weergaven' });
    await expect(table).toContainText('Totaal');
    await page.getByRole('combobox', { name: /^Per/ }).selectOption('scherm');
    await expect(table).toContainText(`Reclamescherm ${id}`);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Downloaden als CSV' }).click();
    const csv = await readFile(await (await download).path(), 'utf8');
    expect(csv).toContain(`;Brouwerij ${id};Zomer ${id};;Poster ${id};Reclamescherm ${id};;`);
  } finally {
    await screen.close();
    await player.cutPower();
    connection.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('an editor proposes a campaign, and an owner says no', async ({ page, browser }) => {
  const id = unique();
  const other = await browser.newContext({ baseURL: 'http://localhost:3000' });
  const owner = await other.newPage();
  const tenantId = await open(owner, 'owner@cafe-demo.test');
  await callsOf(owner, tenantId).send('POST', '/players', { name: `Raam ${id}` });
  await open(page, 'editor@cafe-demo.test');
  const api = callsOf(page, tenantId);
  await api.upload(`Poster ${id}`, 'image/png', png());
  const placement = { orientation: 'landscape', durationMs: 5_000, name: `Plaats ${id}` };
  await api.send('POST', '/ad-placements', placement);
  await newCampaign(page, `Actie ${id}`, `Bakker ${id}`);
  await confirm(page, 'Indienen ter goedkeuring', 'Ja, indienen');
  await expect(
    page.locator('main').getByText('Voeg eerst een afbeelding of video toe'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Annuleren' }).click();
  await page.getByLabel('Media zoeken').fill(`Poster ${id}`);
  await page.getByRole('button', { name: `Poster ${id}` }).click();
  await expect(page.getByRole('list', { name: 'Advertenties' })).toContainText(`Poster ${id}`);
  await page.getByLabel('Reclameplaats').selectOption({ label: `Plaats ${id} (liggend, 5 s)` });
  await page.getByRole('button', { name: 'Boeking toevoegen' }).click();
  await expect(
    page.locator('main').getByText('Kies minstens één scherm of schermgroep.'),
  ).toBeVisible();
  await page.getByRole('checkbox', { name: `Raam ${id}` }).check();
  await page.getByRole('button', { name: 'Boeking toevoegen' }).click();
  await expect(page.getByRole('list', { name: 'Boekingen' })).toContainText(`Raam ${id}`);
  await expect(page.getByText('De adverteerder is niet goedgekeurd')).toBeVisible();
  await expect(page.getByRole('button', { name: /oedkeuren/ })).toHaveCount(0);
  await confirm(page, 'Indienen ter goedkeuring', 'Ja, indienen');
  await expect(page.getByText('Status: wacht op goedkeuring')).toBeVisible();

  await owner.goto(page.url());
  await owner.getByRole('button', { name: 'Afwijzen' }).first().click();
  await owner.getByLabel('Waarom?').fill('Prijs ontbreekt');
  await owner.getByRole('button', { name: 'Afwijzen met deze reden' }).click();
  await expect(owner.getByText('Status: afgewezen')).toBeVisible();
  await other.close();
  await page.reload();
  await expect(page.getByText('(Prijs ontbreekt)')).toBeVisible();
});
