import { spawn } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { seeNotice, login, unique } from './support';

const TEST_PLAYER = path.join(import.meta.dirname, '../../../scripts/test-player.mjs');

test('an owner pairs a player, gives it a command and revokes its access', async ({ page }) => {
  const id = unique();
  await login(page, 'owner@cafe-demo.test');
  await page.getByRole('link', { name: 'Café Demo' }).click();
  await page.getByRole('link', { name: 'Players' }).click();

  await page.getByRole('link', { name: 'Schermgroepen' }).click();
  await page.getByLabel('Naam', { exact: true }).fill(`Groep ${id}`);
  await page.getByRole('button', { name: 'Schermgroep toevoegen' }).click();
  await expect(page.getByLabel(`Naam van Groep ${id}`)).toBeVisible();
  await page.getByRole('link', { name: 'Players', exact: true }).click();

  await page.getByRole('link', { name: 'Player toevoegen' }).click();
  await page.getByLabel('Naam van het scherm').fill(`Toog ${id}`);
  await page.getByRole('combobox', { name: 'Locatie' }).selectOption('Café Demo Gent');
  await page.getByRole('combobox', { name: 'Schermgroep' }).selectOption(`Groep ${id}`);
  await page.getByRole('button', { name: 'Player toevoegen' }).click();
  await expect(page.getByRole('heading', { name: `Toog ${id}` })).toBeVisible();
  await expect(page.getByText('nog niet gekoppeld')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Toestel herstarten' })).toBeHidden();

  const code = page.getByLabel('Code op het scherm');
  await code.fill('0000-0000');
  await page.getByRole('button', { name: 'Koppelen' }).click();
  await expect(page.locator('main').getByText(/Deze code klopt niet of is verlopen/)).toBeVisible();

  const device = spawn(process.execPath, [TEST_PLAYER, 'http://localhost:4000', '5']);
  try {
    const shown = await new Promise<string>((resolve, reject) => {
      let output = '';
      device.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString();
        const found = /[0-9A-Z]{4}-[0-9A-Z]{4}/.exec(output)?.[0];
        if (found) resolve(found);
      });
      device.on('exit', () => reject(new Error(`No code: ${output}`)));
    });
    await code.fill(shown);
    await page.getByRole('button', { name: 'Koppelen' }).click();
    await expect(page.getByText('Het toestel is gekoppeld.')).toBeVisible();
    await expect(page.getByText('online', { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(code).toBeHidden();
    await expect(page.getByText('20 GB van 32 GB')).toBeVisible();

    await page.getByRole('button', { name: 'Toestel herstarten' }).click();
    await page.getByRole('button', { name: 'Ja, versturen' }).click();
    const command = page.getByRole('row', { name: /herstarten/ });
    await expect(command).toContainText('wacht op de player');
    await expect(command).toContainText('bevestigd door de player', { timeout: 25_000 });

    // The same for the whole group, of which this is the only screen.
    await page.getByRole('link', { name: 'Players', exact: true }).click();
    await page.getByRole('link', { name: 'Schermgroepen' }).click();
    const group = page.getByRole('combobox', { name: 'Schermgroep' });
    await group.selectOption({ label: `Groep ${id} (1)` });
    await page.getByRole('combobox', { name: 'Opdracht' }).selectOption('Volume instellen');
    await page.getByLabel(/^Volume in procent/).fill('20');
    await page.getByRole('button', { name: 'Versturen naar de groep' }).click();
    await expect(page.getByText('Klaargezet voor 1 player.')).toBeVisible();
    await page.getByRole('link', { name: 'Players', exact: true }).click();
    await page.getByRole('link', { name: `Toog ${id}` }).click();
    await expect(page.getByRole('row', { name: /volume 20%/ })).toContainText(
      'bevestigd door de player',
      { timeout: 25_000 },
    );
    await expect(page.getByRole('img', { name: /^Temperatuur in °C/ })).toBeVisible();

    const stopped = new Promise((resolve) => device.on('exit', resolve));
    await page.getByRole('button', { name: 'Toegang intrekken' }).click();
    await page.getByRole('button', { name: 'Ja, intrekken' }).click();
    await seeNotice(page, 'Toegang ingetrokken');
    await expect(page.getByText('toegang ingetrokken')).toBeVisible();
    expect(await stopped).toBe(2);
  } finally {
    device.kill();
  }

  await page.getByRole('button', { name: 'Player verwijderen' }).click();
  await page.getByRole('button', { name: 'Ja, verwijderen' }).click();
  await expect(page.getByRole('heading', { name: 'Players' })).toBeVisible();
  await expect(page.getByText(`Toog ${id}`)).toBeHidden();
});

test('an owner chooses who hears about a screen that is offline', async ({ page }) => {
  await login(page, 'owner@winkel-demo.test');
  await page.getByRole('link', { name: 'Winkel Demo' }).click();
  await page.getByRole('link', { name: 'Players' }).click();
  await page.getByRole('link', { name: 'Meldingen' }).click();
  await page.getByLabel(/zonder teken van leven/).fill('25');
  const viewer = page.getByRole('checkbox', { name: /viewer@winkel-demo\.test/ });
  const before = await viewer.isChecked();
  await viewer.setChecked(!before);
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await seeNotice(page, 'Instellingen opgeslagen');
  await page.reload();
  await expect(page.getByLabel(/zonder teken van leven/)).toHaveValue('25');
  await expect(viewer).toBeChecked({ checked: !before });
});

test('a viewer sees players without controls', async ({ page, browser }) => {
  const name = `Raam ${unique()}`;
  const ownerPage = await browser.newPage();
  await login(ownerPage, 'owner@winkel-demo.test');
  await ownerPage.getByRole('link', { name: 'Winkel Demo' }).click();
  await ownerPage.getByRole('link', { name: 'Players' }).click();
  await ownerPage.getByRole('link', { name: 'Player toevoegen' }).click();
  await ownerPage.getByLabel('Naam van het scherm').fill(name);
  await ownerPage.getByRole('button', { name: 'Player toevoegen' }).click();
  await expect(ownerPage.getByRole('heading', { name })).toBeVisible();

  await login(page, 'viewer@winkel-demo.test');
  await page.getByRole('link', { name: 'Winkel Demo' }).click();
  await page.getByRole('link', { name: 'Players' }).click();
  await expect(page.getByRole('link', { name: 'Player toevoegen' })).toBeHidden();
  await page.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByRole('main').getByRole('button')).toHaveText(['Status verversen']);

  await ownerPage.getByRole('button', { name: 'Player verwijderen' }).click();
  await ownerPage.getByRole('button', { name: 'Ja, verwijderen' }).click();
  await expect(ownerPage.getByRole('heading', { name: 'Players' })).toBeVisible();
  await ownerPage.close();
});
