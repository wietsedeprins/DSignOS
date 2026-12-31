import { expect, test } from '@playwright/test';
import { login, unique } from './support';

test('a card says what worked and what did not', async ({ page }) => {
  const name = `Zaal ${unique()}`;
  await login(page, 'owner@cafe-demo.test');
  await page.getByRole('link', { name: 'Café Demo' }).click();
  const notice = page.locator('.notice');

  await test.step('stays when another page opens, and goes away by itself', async () => {
    await page.getByRole('link', { name: 'Locaties' }).click();
    await page.getByRole('link', { name: 'Locatie toevoegen' }).click();
    await page.getByLabel('Naam', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Locatie toevoegen' }).click();
    await expect(page.getByRole('link', { name })).toBeVisible();
    await expect(notice).toContainText('Locatie toegevoegd');
    await expect(notice).toContainText(name);
    await expect(notice).toBeHidden({ timeout: 10_000 });
  });

  await test.step('stays while the mouse is on it', async () => {
    await page.getByRole('link', { name }).click();
    await page.getByRole('button', { name: 'Locatie verwijderen' }).click();
    await page.getByRole('button', { name: 'Ja, verwijderen' }).click();
    await expect(notice).toContainText('Locatie verwijderd');
    await notice.hover();
    await page.waitForTimeout(7_000);
    await expect(notice).toBeVisible();
    await page.getByRole('button', { name: 'Melding sluiten' }).click();
    await expect(notice).toBeHidden();
  });

  await test.step('an error stays, and shows the field', async () => {
    await page.getByRole('link', { name: 'Planning', exact: true }).click();
    await page.getByRole('link', { name: 'Volume en tv-ingang' }).click();
    const form = page.getByRole('region', { name: 'Moment toevoegen' });
    await form.getByLabel('Naam', { exact: true }).fill(name);
    await form.getByRole('button', { name: 'Toevoegen', exact: true }).click();
    const text = 'Kies minstens één scherm of schermgroep.';
    await expect(form.getByRole('alert')).toHaveText(text);
    await expect(notice).toContainText('Niet toegevoegd');
    await expect(notice).toContainText(text);
    await page.waitForTimeout(7_000);
    await notice.getByRole('button', { name: 'Toon het veld' }).click();
    const screens = form.getByRole('group', { name: 'Op welke schermen' });
    await expect(screens).toBeInViewport();
    await expect(screens.locator(':focus')).toHaveCount(1);
    await expect(notice).toBeHidden();
    await form.getByRole('button', { name: 'Toevoegen', exact: true }).click();
    await expect(notice).toBeVisible();
    await page.getByRole('link', { name: 'Overzicht' }).click();
    await expect(notice).toBeHidden();
  });
});
