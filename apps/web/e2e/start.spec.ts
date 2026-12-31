import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { Player } from './player';
import { choosePassword, login, loginAsPlatformAdmin, mailedPath, png, unique } from './support';

test('a new customer goes step by step from the mail to a working screen', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const id = unique();
  const owner = `start-${id}@example.test`;
  const password = `wachtwoord ${id}`;
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-start-'));
  const player = new Player('http://127.0.0.1:4000', directory);
  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const now = page.locator('li[aria-current="step"]');
  try {
    await loginAsPlatformAdmin(page);
    const made = await page.request.post('/api/v1/platform/tenants', {
      headers: { Origin: 'http://localhost:3000' },
      data: {
        ...{ name: `Bistro ${id}`, slug: `bistro-${id}` },
        owner: { email: owner, displayName: 'Els Eigenaar' },
      },
    });
    expect(made.ok()).toBe(true);
    await page.context().clearCookies();

    await test.step('the link in the mail leads to the start', async () => {
      expect(await mailedPath(owner)).toContain('?welkom#');
      await choosePassword(page, owner, password);
      await page.getByRole('link', { name: 'Log nu in' }).click();
      await page.getByLabel('E-mailadres').fill(owner);
      await page.getByLabel('Wachtwoord', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Inloggen' }).click();
      await page.getByRole('link', { name: 'Stap voor stap instellen' }).click();
      await expect(page.getByRole('heading', { name: 'Je eerste scherm' })).toBeVisible();
    });

    await test.step('the place', async () => {
      await expect(now.getByRole('heading')).toHaveText('Je zaak');
      await now.getByLabel('Naam', { exact: true }).fill('Bistro aan de markt');
      await now.getByRole('button', { name: 'Locatie toevoegen' }).click();
    });

    await test.step('a design with a photo and own words', async () => {
      await expect(now.getByRole('heading')).toHaveText('Wat er te zien is');
      await now.getByRole('button', { name: /^Dagschotel/ }).click();
      await now.getByLabel('Gerecht').fill('Vol-au-vent met kroketten');
      await expect(now.getByText('Kies eerst een foto of video.')).toBeVisible();
      await now.getByLabel(/^Kies een foto of video/).setInputFiles({
        ...{ name: 'notities.txt', mimeType: 'text/plain', buffer: Buffer.from('geen foto') },
      });
      await expect(now.getByRole('alert')).toHaveText('Dit soort bestand kan niet op een scherm.');
      await now.getByLabel(/^Kies een foto of video/).setInputFiles({
        ...{ name: 'schotel.png', mimeType: 'image/png', buffer: png(640, 720) },
      });
      await now.getByRole('button', { name: 'Dit tonen op mijn schermen' }).click();
      await expect(now.getByRole('heading')).toHaveText('Je scherm koppelen');
    });

    await test.step('it goes on after a break', async () => {
      await now.getByLabel('Naam van het scherm').fill('Aan de toog');
      await now.getByRole('button', { name: 'Verder' }).click();
      await expect(now.getByLabel('Code op het scherm')).toBeVisible();
      await page.goto(page.url().replace(/\/start$/, ''));
      await expect(page.getByRole('link', { name: 'Aan de toog' })).toBeVisible();
      await page.getByRole('link', { name: 'Stap voor stap instellen' }).click();
      await expect(now.getByLabel('Code op het scherm')).toBeVisible();
    });

    await test.step('another design, before the screen is there', async () => {
      await page.getByRole('button', { name: 'Iets anders kiezen' }).click();
      await page.getByRole('button', { name: 'Toch Dagschotel houden' }).click();
      await expect(now.getByLabel('Code op het scherm')).toBeVisible();
    });

    await test.step('the code brings the screen to life', async () => {
      await now.getByLabel('Code op het scherm').fill('0000-0000');
      await now.getByRole('button', { name: 'Koppelen' }).click();
      await expect(now.getByRole('alert')).toContainText('Deze code klopt niet');
      await screen.goto(await player.start());
      const code = await screen.locator('#pairing strong').textContent();
      await now.getByLabel('Code op het scherm').fill(code ?? '');
      await now.getByRole('button', { name: 'Koppelen' }).click();
      await expect(now.getByRole('heading')).toHaveText('Het speelt');
      await expect(screen.getByText('Vol-au-vent met kroketten')).toBeVisible({ timeout: 45_000 });
      await expect(page.getByRole('heading', { name: 'Je eerste scherm werkt' })).toBeVisible({
        timeout: 60_000,
      });
      await expect(page.locator('main').getByRole('status')).toContainText(
        'Aan de toog toont Dagschotel',
      );
    });

    await page.getByRole('link', { name: 'Naar het overzicht' }).click();
    await expect(page.getByRole('heading', { name: 'Overzicht' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Aan de toog' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Stap voor stap instellen' })).toBeHidden();
  } finally {
    await player.cutPower();
    await screen.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('an editor cannot set up the first screen', async ({ page }) => {
  await login(page, 'editor@winkel-demo.test');
  await page.getByRole('link', { name: 'Winkel Demo' }).click();
  await expect(page.getByRole('region', { name: 'Schermen' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Stap voor stap instellen' })).toBeHidden();
  await page.goto(`${page.url()}/start`);
  await expect(page.getByText(/^Alleen een eigenaar of beheerder/)).toBeVisible();
});
