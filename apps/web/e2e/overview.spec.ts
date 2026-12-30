import { expect, test } from '@playwright/test';
import { login, unique } from './support';

test('the overview shows the screens, and the search finds one', async ({ page }) => {
  const name = `Etalage ${unique()}`;
  await login(page, 'owner@winkel-demo.test');
  await page.getByRole('link', { name: 'Winkel Demo' }).click();
  await expect(page.getByRole('heading', { name: 'Overzicht' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Vandaag gepland' })).toBeVisible();
  const base = page.url();

  await page.getByRole('link', { name: 'Player toevoegen' }).click();
  await page.getByLabel('Naam van het scherm').fill(name);
  await page.getByRole('button', { name: 'Player toevoegen' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'Zoek een scherm, bestand of product' });
  await search.fill(name.toUpperCase());
  await search.press('Enter');
  const found = page.getByRole('region', { name: 'Players' });
  await expect(found.getByRole('link')).toHaveText([name]);
  await search.fill(`niets ${name}`);
  await search.press('Enter');
  await expect(page.getByText(`Niets gevonden voor “niets ${name}”.`)).toBeVisible();

  await page.goBack();
  await found.getByRole('link', { name }).click();
  await page.getByRole('button', { name: 'Player verwijderen' }).click();
  await page.getByRole('button', { name: 'Ja, verwijderen' }).click();
  await expect(page.getByRole('heading', { name: 'Players' })).toBeVisible();

  await test.step('on a phone, the menu opens and closes', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base);
    const menu = page.getByRole('navigation', { name: 'Organisatie' });
    await expect(page.getByRole('heading', { name: 'Overzicht' })).toBeVisible();
    await expect(menu).toBeHidden();
    await page.getByRole('button', { name: 'Menu' }).click();
    await menu.getByRole('link', { name: 'Locaties' }).click();
    await expect(page.getByRole('heading', { name: 'Locaties' })).toBeVisible();
    await expect(menu).toBeHidden();
  });
});

test('an advertiser sees no screens of the customer', async ({ page }) => {
  await login(page, 'advertiser@winkel-demo.test');
  await page.getByRole('link', { name: 'Winkel Demo' }).click();
  await expect(page.getByText('maar niet tot de schermen')).toBeVisible();
  const menu = page.getByRole('navigation', { name: 'Organisatie' });
  await expect(menu.getByRole('link')).toHaveText(['Gegevens']);
});
