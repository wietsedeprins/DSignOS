import { expect, type Page, test } from '@playwright/test';
import { seeNotice, login, png, unique } from './support';

async function open(page: Page, account: string, customer: string) {
  await login(page, account);
  await page.getByRole('link', { name: customer }).click();
  await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
}

async function tab(page: Page, name: string) {
  const tabs = page.getByRole('navigation', { name: 'Organisatie' });
  await tabs.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name, exact: true, level: 1 })).toBeVisible();
}

async function upload(page: Page, name: string) {
  await tab(page, 'Media');
  await page
    .getByLabel('Kies bestanden')
    .setInputFiles({ name: `${name}.png`, mimeType: 'image/png', buffer: png() });
  const card = page.getByRole('list', { name: 'Media' }).getByRole('listitem');
  await expect(card.filter({ hasText: name }).locator('img')).toBeVisible();
}

async function pick(page: Page, name: string) {
  await page.getByLabel('Media zoeken').fill(name);
  await page.getByRole('button', { name }).click();
}

async function addPlayer(page: Page, name: string) {
  await tab(page, 'Players');
  await page.getByRole('link', { name: 'Player toevoegen' }).click();
  await page.getByLabel('Naam van het scherm').fill(name);
  await page.getByRole('button', { name: 'Player toevoegen' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

async function makePlaylist(page: Page, name: string, media: string[]) {
  await tab(page, 'Afspeellijsten');
  await page.getByRole('textbox', { name: 'Naam' }).fill(name);
  await page.getByRole('button', { name: 'Afspeellijst maken' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  for (const item of media) await pick(page, item);
  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(page.getByText(/Schermen tonen versie 1/)).toBeVisible();
}

async function remove(page: Page, label: string) {
  await page.getByRole('button', { name: label }).click();
  await page.getByRole('button', { name: 'Ja, verwijderen' }).click();
}

test('from media to a screen: playlist, layout, schedule and emergency', async ({ page }) => {
  test.setTimeout(120_000);
  const id = unique();
  const [menu, soup] = [`Menu ${id}`, `Soep ${id}`];
  await open(page, 'owner@cafe-demo.test', 'Café Demo');
  await upload(page, menu);
  await upload(page, soup);
  await addPlayer(page, `Toog ${id}`);

  // Playlist: order, own duration, publish, and a draft that screens do not show yet.
  await makePlaylist(page, `Lunch ${id}`, [menu, soup]);
  const items = page.getByRole('list', { name: 'Items' }).getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(page.getByText('Eén ronde duurt 0:20.')).toBeVisible();
  await page.getByRole('button', { name: `${soup} omhoog` }).click();
  await expect(items.first()).toContainText(soup);
  await page.getByLabel(`Seconden voor ${soup}`).fill('25');
  // A new name leaves the unsaved items alone.
  await page.getByRole('button', { name: 'Naam opslaan' }).click();
  await expect(page.getByLabel(`Seconden voor ${soup}`)).toHaveValue('25');
  await expect(page.getByText('Je wijzigingen zijn nog niet opgeslagen.')).toBeVisible();
  await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(page.getByText('Er zijn opgeslagen wijzigingen')).toBeVisible();
  await expect(items.first()).toContainText(soup);
  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(page.getByText(/Schermen tonen versie 2/)).toBeVisible();
  await expect(page.getByText('Eén ronde duurt 0:35.')).toBeVisible();
  // Dragging does the same as the buttons.
  await items.last().dragTo(items.first());
  await expect(items.first()).toContainText(menu);

  // Media that is in use cannot be deleted.
  await tab(page, 'Media');
  await page.getByRole('link', { name: menu }).click();
  await expect(page.getByRole('link', { name: `Lunch ${id}` })).toBeVisible();
  await remove(page, 'Verwijderen');
  await expect(page.locator('main').getByText('Dit bestand wordt nog gebruikt.')).toBeVisible();

  // A clock in colours of its own. The preview is what screens show.
  await tab(page, 'Apps');
  await page.getByRole('link', { name: 'App maken' }).click();
  await page.getByRole('button', { name: 'Klok en datum' }).click();
  await page.getByRole('textbox', { name: /^Naam Alleen/ }).fill(`Klok ${id}`);
  await page.getByLabel('Titel op het scherm').fill('Welkom');
  await expect(page.getByRole('region', { name: 'Voorbeeld' }).getByText('Welkom')).toHaveCount(2);
  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(page.getByRole('heading', { name: `Klok ${id}` })).toBeVisible();

  // Layout: a playlist with a clock on top, moved with the mouse and with the keyboard.
  await tab(page, 'Schermindelingen');
  await page.getByRole('link', { name: 'Schermindeling maken' }).click();
  await page.getByRole('textbox', { name: 'Naam' }).fill(`Menubord ${id}`);
  await page.getByRole('button', { name: 'Leeg beginnen' }).click();
  await page.getByRole('button', { name: 'Zone toevoegen' }).click();
  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(page.locator('main').getByText(/Elke zone moet inhoud hebben/)).toBeVisible();
  await page.getByRole('combobox', { name: 'Inhoud' }).selectOption('Afspeellijst');
  await page.getByRole('combobox', { name: 'Welke afspeellijst' }).selectOption(`Lunch ${id}`);
  await page.getByRole('button', { name: 'Zone toevoegen' }).click();
  await page.getByLabel('Naam van de zone').fill('Klok');
  await page.getByRole('combobox', { name: 'Inhoud' }).selectOption('App');
  await page
    .getByRole('combobox', { name: 'Welke app' })
    .selectOption(`Klok ${id} (klok en datum)`);
  await page.getByLabel('Breedte').fill('400');
  await page.getByLabel('Hoogte').fill('200');
  await page.getByLabel('Hoogte').blur();
  const clock = page.getByRole('button', { name: 'Zone Klok' });
  // Scrolls until nothing covers the zone.
  await clock.hover();
  const box = await clock.boundingBox();
  if (!box) throw new Error('The zone is not visible');
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  // Far past the corner: the zone stays on the canvas.
  await page.mouse.move(x + 1500, y - 300, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByLabel('Van links')).toHaveValue('1520');
  await expect(page.getByLabel('Van boven')).toHaveValue('0');
  await clock.press('ArrowDown');
  await expect(page.getByLabel('Van boven')).toHaveValue('10');
  await page.getByRole('button', { name: 'Publiceren' }).click();
  await expect(page.getByText(/Schermen tonen versie 1/)).toBeVisible();
  await expect(page.getByRole('img', { name: 'liggend scherm' })).toBeVisible();
  await page.getByRole('combobox', { name: /^Scherm/ }).selectOption('staand');
  await expect(page.getByRole('img', { name: 'staand scherm' })).toBeVisible();

  // Two schedules at the same time give a warning first.
  const plan = async (name: string, content: string, from: string, to: string) => {
    await tab(page, 'Planning');
    await page.getByRole('link', { name: 'Inplannen' }).click();
    await page.getByRole('textbox', { name: 'Naam' }).fill(name);
    await page.getByRole('combobox', { name: 'Wat speelt er' }).selectOption(content);
    await page.getByRole('checkbox', { name: `Toog ${id}` }).check();
    await page.getByLabel('Beginuur').fill(from);
    await page.getByLabel('Einduur').fill(to);
    await page.getByRole('button', { name: 'Opslaan', exact: true }).click();
  };
  const table = page.getByRole('table');
  await plan(`Dag ${id}`, `Menubord ${id}`, '00:00', '00:00');
  await expect(table.getByRole('row', { name: `Dag ${id}` })).toContainText('elke dag van 00:00');
  await plan(`Avond ${id}`, `Lunch ${id}`, '18:00', '02:00');
  await expect(page.getByText(`Overlapt met “Dag ${id}”`)).toBeVisible();
  await page.getByRole('combobox', { name: 'Prioriteit' }).selectOption('hoog');
  await page.getByRole('button', { name: 'Opslaan', exact: true }).click();

  // The calendar shows both, for this screen. An evening past midnight is on two days.
  await page.getByRole('combobox', { name: 'Scherm' }).selectOption(`Toog ${id}`);
  const calendar = page.getByRole('region', { name: 'Kalender' });
  await page.getByRole('button', { name: 'Volgende' }).click();
  await expect(calendar.getByRole('link', { name: `Dag ${id}` })).toHaveCount(7);
  await expect(calendar.getByRole('link', { name: `Avond ${id}` })).toHaveCount(14);
  await page.getByRole('combobox', { name: 'Weergave' }).selectOption('Dag');
  await expect(calendar.getByRole('link', { name: `Avond ${id}` })).toHaveText([
    /00:00–02:00/,
    /18:00–24:00/,
  ]);

  // An emergency takes over at once, until somebody stops it.
  await page.getByRole('link', { name: 'Noodmelding' }).click();
  await page.getByRole('textbox', { name: 'Naam' }).fill(`Brand ${id}`);
  await page.getByRole('combobox', { name: 'Wat speelt er' }).selectOption(`Lunch ${id}`);
  await page.getByRole('checkbox', { name: `Toog ${id}` }).check();
  await page.getByRole('button', { name: 'Noodmelding opslaan' }).click();
  const alarm = table.getByRole('row', { name: `Brand ${id}` });
  await expect(alarm).toContainText('tot iemand het stopt');
  const nowPlaying = async (level: string) => {
    await tab(page, 'Players');
    await page.getByRole('link', { name: `Toog ${id}` }).click();
    await expect(page.getByRole('row', { name: /^Nu/ })).toContainText(level);
    await tab(page, 'Planning');
  };
  await nowPlaying('noodmelding');
  await alarm.getByRole('button', { name: 'Uitschakelen' }).click();
  await alarm.getByRole('button', { name: 'Ja, uitschakelen' }).click();
  await expect(alarm).toContainText('uitgeschakeld');
  await nowPlaying('gepland');

  // Default content, and cleaning up in the order that the dashboard asks for.
  await page.getByRole('link', { name: 'Standaardinhoud' }).click();
  await page.getByLabel(`Standaardinhoud voor Toog ${id}`).selectOption(`Menubord ${id}`);
  await seeNotice(page, 'Standaardinhoud opgeslagen');
  await tab(page, 'Schermindelingen');
  await page.getByRole('link', { name: `Menubord ${id}` }).click();
  await remove(page, 'Schermindeling verwijderen');
  await expect(
    page.locator('main').getByText('Deze schermindeling wordt nog gebruikt.'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: `Toog ${id}` })).toBeVisible();
  for (const name of [`Dag ${id}`, `Avond ${id}`, `Brand ${id}`]) {
    await tab(page, 'Planning');
    await table.getByRole('link', { name }).click();
    await remove(page, 'Planning verwijderen');
    await expect(page.getByRole('heading', { name: 'Alle planningen' })).toBeVisible();
    await expect(table.getByRole('link', { name })).toBeHidden();
  }
  await tab(page, 'Players');
  await page.getByRole('link', { name: `Toog ${id}` }).click();
  await remove(page, 'Player verwijderen');
  await expect(page.getByRole('heading', { name: 'Players' })).toBeVisible();
  await tab(page, 'Schermindelingen');
  await page.getByRole('link', { name: `Menubord ${id}` }).click();
  await remove(page, 'Schermindeling verwijderen');
  await expect(page.getByRole('heading', { name: 'Schermindelingen' })).toBeVisible();
  await tab(page, 'Apps');
  await page.getByRole('link', { name: `Klok ${id}` }).click();
  await remove(page, 'App verwijderen');
  await expect(page.getByRole('heading', { name: 'Apps' })).toBeVisible();
  await tab(page, 'Afspeellijsten');
  await page.getByRole('link', { name: `Lunch ${id}` }).click();
  await remove(page, 'Afspeellijst verwijderen');
  await expect(page.getByRole('heading', { name: 'Afspeellijsten' })).toBeVisible();
  for (const name of [menu, soup]) {
    await tab(page, 'Media');
    await page.getByRole('link', { name }).click();
    await remove(page, 'Verwijderen');
    await expect(page.getByRole('heading', { name: 'Media' })).toBeVisible();
  }
});

test('an editor plans, but cannot send an emergency', async ({ page }) => {
  await open(page, 'editor@winkel-demo.test', 'Winkel Demo');
  await tab(page, 'Planning');
  await expect(page.getByRole('link', { name: 'Inplannen' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Noodmelding' })).toBeHidden();
  await page.goto(`${page.url()}/noodmelding`);
  await expect(page.getByText('Je rol laat dit niet toe.')).toBeVisible();
});

test('a viewer sees playlists, layouts and planning without controls', async ({ page }) => {
  await open(page, 'viewer@winkel-demo.test', 'Winkel Demo');
  await tab(page, 'Apps');
  await expect(page.getByRole('link', { name: 'App maken' })).toBeHidden();
  for (const [name, button] of [
    ['Afspeellijsten', 'Afspeellijst maken'],
    ['Huisstijl', 'Huisstijl opslaan'],
  ] as const) {
    await tab(page, name);
    await expect(page.getByRole('heading', { name })).toBeVisible();
    await expect(page.getByText('Laden…')).toBeHidden();
    await expect(page.getByRole('button', { name: button })).toBeHidden();
  }
  await tab(page, 'Schermindelingen');
  await expect(page.getByText('Laden…')).toBeHidden();
  await expect(page.getByRole('link', { name: 'Schermindeling maken' })).toBeHidden();
  await tab(page, 'Planning');
  await expect(page.getByRole('region', { name: 'Kalender' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Inplannen' })).toBeHidden();
});
