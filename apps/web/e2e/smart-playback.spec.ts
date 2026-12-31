import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { callsOf, Connection, Player } from './player';
import { seeNotice, login, png, unique } from './support';

const SECOND = 1_000;

/** The widths of the pictures in sight. Every picture of a test has its own. */
const widthsOn = (screen: Page): Promise<number[]> =>
  screen
    .locator('#stage img:not(.waiting)')
    .evaluateAll((all) => all.map((it) => (it as HTMLImageElement).naturalWidth));

/** Watches until all of these were in sight, and returns everything that was. */
async function watch(screen: Page, wanted: number[], timeout = 60 * SECOND) {
  const seen = new Set<number>();
  await expect(async () => {
    for (const width of await widthsOn(screen)) seen.add(width);
    expect([...seen]).toEqual(expect.arrayContaining(wanted));
  }).toPass({ timeout, intervals: [100] });
  return seen;
}

test('a screen plays lists in lists, tags, layouts and limits, and is taken over for a while', async ({
  page,
  browser,
}) => {
  test.setTimeout(240 * SECOND);
  page.setDefaultTimeout(20 * SECOND);
  const id = unique();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-player-'));
  const connection = new Connection();
  const player = new Player(await connection.open(), directory);
  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  screen.on('pageerror', ({ message }) => errors.push(message));
  try {
    await login(page, 'owner@cafe-demo.test');
    await page.getByRole('link', { name: 'Café Demo' }).click();
    await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
    const base = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
    const api = callsOf(page, base.split('/')[2] ?? '');
    const picture = (name: string, width: number) =>
      api.upload(`${name} ${id}`, 'image/png', png(width, 90));
    const [summer, terrace, nested, zone, , action] = await Promise.all([
      picture('Zomer', 201),
      picture('Terras', 202),
      picture('Genest', 203),
      picture('Zone', 204),
      picture('Elders', 205),
      picture('Actie', 206),
    ]);
    const list = async (name: string, media?: string) => {
      const made = await api.send<{ id: string }>('POST', '/playlists', { name: `${name} ${id}` });
      if (media) await api.publish(made.id, [{ mediaId: media, durationMs: SECOND }]);
      return made.id;
    };
    const [main, , , inZone] = await Promise.all([
      list('Hoofdlijst'),
      list('Binnenlijst', nested),
      list('Actielijst', action),
      list('Zonelijst', zone),
    ]);
    const layout = await api.send<{ id: string }>('POST', '/layouts', {
      ...{ name: `Indeling ${id}`, width: 1920, height: 1080 },
    });
    await api.send('PATCH', `/layouts/${layout.id}`, {
      zones: [
        {
          ...{ name: 'Alles', x: 0, y: 0, width: 1920, height: 1080 },
          ...{ fit: 'contain', content: { type: 'playlist', id: inZone } },
        },
      ],
    });
    await api.send('POST', `/layouts/${layout.id}/publish`);
    // Tags of files decide what is in the playlist, and tags of screens where it plays.
    await api.send('PATCH', `/media/${summer}`, { tags: [`zomer-${id}`] });
    await page.goto(`${base}/players`);
    await page.getByRole('link', { name: 'Player toevoegen' }).click();
    await page.getByLabel('Naam van het scherm').fill(`Raam ${id}`);
    await page.getByLabel(/^Tags/).fill(`raam-${id}, ander-${id}`);
    await page.getByRole('button', { name: 'Player toevoegen' }).click();
    await expect(page.getByRole('heading', { name: `Raam ${id}` })).toBeVisible();
    await expect(page.getByLabel(/^Tags/)).toHaveValue(`ander-${id}, raam-${id}`);
    const playerId = page.url().split('/').at(-1) ?? '';
    // A tag for another screen, so that something can play only there.
    await api.send('POST', '/players', { name: `Toog ${id}`, tags: [`toog-${id}`] });

    await page.goto(`${base}/afspeellijsten/${main}`);
    await page.getByRole('combobox', { name: 'Tag', exact: true }).selectOption(`zomer-${id}`);
    await page.getByRole('button', { name: 'Tag toevoegen' }).click();
    const choose = page.getByRole('combobox', { name: 'Afspeellijst of schermindeling' });
    await choose.selectOption(`Binnenlijst ${id}`);
    await page.getByRole('button', { name: 'Aan de lijst toevoegen' }).click();
    await choose.selectOption(`Indeling ${id}`);
    await page.getByRole('button', { name: 'Aan de lijst toevoegen' }).click();
    await page.getByLabel(`Seconden voor Tag zomer-${id}`).fill('1');
    await page.getByLabel(`Seconden voor Indeling ${id}`).fill('2');
    await page.getByLabel('Media zoeken').fill(`Elders ${id}`);
    await page.getByRole('button', { name: `Elders ${id}` }).click();
    await page.getByRole('button', { name: `Voorwaarden voor Elders ${id}` }).click();
    await page.getByRole('checkbox', { name: `toog-${id}` }).check();
    await page.getByLabel('Alleen op bepaalde dagen en uren').check();
    await page.getByLabel('Eerste dag (mag leeg blijven)').fill('2026-01-01');
    const items = page.getByRole('list', { name: 'Items' }).getByRole('listitem');
    await expect(items.last()).toContainText('elke dag de hele dag, vanaf 01/01/2026');
    await expect(items.last()).toContainText(`alleen op schermen met tag toog-${id}`);
    await page.getByLabel('Overgang').selectOption('vervagen');
    await page.getByLabel('Elke ronde in een andere volgorde').check();
    await page.getByRole('button', { name: 'Publiceren' }).click();
    await expect(page.getByText(/Schermen tonen versie 1/)).toBeVisible();
    await expect(items.first()).toContainText('nu 1 bestand');
    await expect(page.getByLabel('Elke ronde in een andere volgorde')).toBeChecked();

    // A playlist that would never end is refused.
    await page.goto(`${base}/afspeellijsten`);
    await page.getByRole('link', { name: `Binnenlijst ${id}` }).click();
    await choose.selectOption(`Hoofdlijst ${id}`);
    await page.getByRole('button', { name: 'Aan de lijst toevoegen' }).click();
    await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
    await expect(page.locator('main').getByText(/Zo zou ze nooit eindigen/)).toBeVisible();

    await api.send('PUT', '/default-content', {
      scope: { type: 'player', id: playerId },
      content: { type: 'playlist', id: main },
    });
    await screen.goto(await player.start());
    const code = await screen.locator('#pairing strong').textContent();
    await page.goto(`${base}/players/${playerId}`);
    await page.getByLabel('Code op het scherm').fill(code ?? '');
    await page.getByRole('button', { name: 'Koppelen' }).click();
    await expect(page.getByText('Het toestel is gekoppeld.')).toBeVisible();
    await watch(screen, [201, 203, 204]);
    // A second time around, so that the first was not luck.
    expect([...(await watch(screen, [201, 203, 204]))]).not.toContain(205);

    // Hours of a file count at once, and another file with the tag joins without publishing. The
    // screen gets these as separate versions, so the one with the new file is the last.
    await page.goto(`${base}/media/${summer}`);
    await page.getByLabel('Alleen op bepaalde dagen en uren').check();
    await page.getByLabel('Laatste dag (mag leeg blijven)').fill('2026-01-31');
    await page.getByRole('button', { name: 'Dagen en uren opslaan' }).click();
    await expect(page.getByText('elke dag de hele dag, tot en met 31/01/2026')).toBeVisible();
    await page.goto(`${base}/media/${terrace}`);
    await page.getByLabel(/^Tags/).fill(`zomer-${id}`);
    await page.getByRole('button', { name: 'Wijzigingen opslaan' }).click();
    await seeNotice(page, 'Gegevens opgeslagen');
    await watch(screen, [202]);
    expect([...(await watch(screen, [202, 203, 204]))]).not.toContain(201);

    // Now something else, until somebody stops it.
    await page.goto(`${base}/planning`);
    await page.getByRole('link', { name: 'Schermen overnemen' }).click();
    await page.getByLabel('Wat moet er spelen').selectOption(`Actielijst ${id}`);
    await page.getByRole('checkbox', { name: `Raam ${id}` }).check();
    await page.getByLabel('Hoelang').selectOption('1 uur');
    await page.getByRole('button', { name: 'Nu overnemen' }).click();
    const banner = page.getByRole('status').filter({ hasText: `“Actielijst ${id}” neemt nu` });
    await expect(banner).toBeVisible();
    await watch(screen, [206]);
    await expect.poll(() => widthsOn(screen)).toEqual([206]);
    await banner.getByRole('button', { name: 'Stoppen' }).click();
    await banner.getByRole('button', { name: 'Ja, stoppen' }).click();
    await expect(banner).toBeHidden();
    await watch(screen, [202, 203, 204]);

    // It keeps doing all that without internet and after a power cut.
    connection.close();
    await player.cutPower();
    await screen.goto(await player.start());
    const offline = [...(await watch(screen, [202, 203, 204]))];
    expect(offline).not.toContain(201);
    expect(offline).not.toContain(205);
    expect(errors).toEqual([]);
  } finally {
    await screen.close();
    await player.cutPower();
    connection.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('something is planned every month on the second Tuesday', async ({ page }) => {
  const id = unique();
  await login(page, 'owner@cafe-demo.test');
  await page.getByRole('link', { name: 'Café Demo' }).click();
  await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
  const base = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
  const api = callsOf(page, base.split('/')[2] ?? '');
  const media = await api.upload(`Quiz ${id}`, 'image/png', png());
  const list = await api.send<{ id: string }>('POST', '/playlists', { name: `Quizlijst ${id}` });
  await api.publish(list.id, [{ mediaId: media }]);
  await api.send('POST', '/players', { name: `Zaal ${id}` });

  await page.goto(`${base}/planning/nieuw`);
  await page.getByRole('textbox', { name: 'Naam' }).fill(`Quizavond ${id}`);
  await page.getByRole('combobox', { name: 'Wat speelt er' }).selectOption(`Quizlijst ${id}`);
  await page.getByRole('checkbox', { name: `Zaal ${id}` }).check();
  await page.getByLabel('Vanaf').fill('2027-02-09');
  const repeat = page.getByRole('combobox', { name: 'Herhaling' });
  await repeat.selectOption('Elke maand op de tweede dinsdag');
  await page.getByLabel('Beginuur').fill('20:00');
  await page.getByLabel('Einduur').fill('23:00');
  await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
  const row = page.getByRole('table').getByRole('row', { name: `Quizavond ${id}` });
  await expect(row).toContainText(
    'elke maand op de tweede dinsdag van 20:00 tot 23:00, vanaf 09/02/2027',
  );
  // What was chosen is still there, and another date offers what fits that date.
  await row.getByRole('link', { name: `Quizavond ${id}` }).click();
  await expect(repeat.locator('option:checked')).toHaveText('Elke maand op de tweede dinsdag');
  await page.getByRole('textbox', { name: 'Begindatum' }).fill('2027-02-26');
  await expect(repeat.locator('option:checked')).toHaveText('Elke maand op de vierde vrijdag');
  await expect(repeat.locator('option')).toContainText(['Elke maand op de laatste vrijdag']);
});
