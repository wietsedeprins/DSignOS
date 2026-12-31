import { expect, test } from '@playwright/test';
import { seeNotice, choosePassword, login, loginAsPlatformAdmin, unique } from './support';

test('an admin agrees on prices, and the customer sees them', async ({ page }) => {
  const id = unique();
  const customer = `Bistro ${id}`;
  const owner = `owner-${id}@example.test`;
  const password = `wachtwoord ${id}`;

  await loginAsPlatformAdmin(page);
  await page.goto('/klanten/nieuw');
  await page.getByLabel('Naam van de organisatie').fill(customer);
  await page.getByLabel('Naam', { exact: true }).fill('Bea Bistro');
  await page.getByLabel('E-mailadres').fill(owner);
  await page.getByRole('button', { name: 'Klant toevoegen' }).click();
  await expect(page.getByText(`${customer} is aangemaakt`)).toBeVisible();

  await test.step('a subscription to offer', async () => {
    await page.getByRole('link', { name: 'Facturatie' }).click();
    await page.getByRole('link', { name: 'Abonnementen' }).click();
    await page.getByLabel(/^Naam/).fill(`Plan ${id}`);
    await page.getByLabel(/^Prijs per scherm/).fill('15.5');
    await page.getByLabel(/^Opslag/).fill('30');
    await page.getByLabel(/^AI-aanvragen/).fill('25');
    await page.getByRole('checkbox', { name: 'Schermen overnemen' }).check();
    await page.getByRole('button', { name: 'Abonnement toevoegen' }).click();
    const card = page.getByRole('listitem').filter({ hasText: `Plan ${id}` });
    await expect(card).toContainText(/15,50 per scherm per maand, 30 GB opslag, 25 AI-aanvragen/);
    await expect(card).toContainText('Met Schermen overnemen.');
  });

  await test.step('the agreement', async () => {
    await page.goto('/klanten');
    await page.getByRole('link', { name: `Contract van ${customer}` }).click();
    await expect(page.getByText('Deze klant heeft geen abonnement.')).toBeVisible();
    await page.getByText('Abonnement geven').click();
    await page.getByRole('combobox', { name: 'Abonnement' }).selectOption(`Plan ${id}`);
    await page.getByLabel(/^Prijs per scherm/).fill('12');
    await page.getByRole('button', { name: 'Abonnement vastleggen' }).click();
    await expect(page.getByText(/Plan .*12,00 per scherm per maand, vanaf/)).toBeVisible();

    await page.getByText('Verhuur toevoegen').click();
    await page.getByLabel(/^Wat/).fill('scherm 43 inch');
    await page.getByLabel('Aantal').fill('2');
    await page.getByLabel(/^Prijs per stuk/).fill('19.99');
    await page.getByRole('button', { name: 'Verhuur vastleggen' }).click();
    await expect(page.getByText(/2 × scherm 43 inch, .*19,99 per stuk/)).toBeVisible();
  });

  await test.step('something extra for this customer', async () => {
    const extra = page.getByRole('group', { name: 'Niet in het abonnement' });
    await expect(extra.getByLabel('Schermen overnemen')).toHaveCount(0);
    await extra.getByLabel('Reclame met rapport').check();
    await page.getByRole('button', { name: 'Extra functies opslaan' }).click();
    await seeNotice(page, 'Extra functies opgeslagen');
  });

  await test.step('a draft', async () => {
    await page.getByRole('link', { name: 'Facturen' }).click();
    await page.getByRole('button', { name: 'Ontbrekende concepten maken' }).click();
    await page.getByRole('button', { name: 'Ja, maken' }).click();
    const card = page.getByRole('listitem').filter({ hasText: customer });
    await expect(card).toContainText('concept');
    await expect(card).toContainText('48,38');
    await expect(card).toContainText('Vul eerst de factuurgegevens in');
  });

  await test.step('what goes out by itself', async () => {
    await page.getByRole('link', { name: 'Openstaand' }).click();
    await expect(page.getByRole('heading', { name: 'Openstaande facturen' })).toBeVisible();
    await page.getByRole('link', { name: 'Automatisch versturen' }).click();
    const reminders = page.getByLabel(/^Herinneringen sturen/);
    const second = page.getByLabel(/^Tweede herinnering/);
    const save = async () => {
      await page.getByRole('button', { name: 'Opslaan' }).click();
      await seeNotice(page, 'Instellingen opgeslagen');
    };
    await expect(reminders).not.toBeChecked();
    await reminders.check();
    await second.fill('2');
    await page.getByRole('button', { name: 'Opslaan' }).click();
    await expect(
      page.locator('main').getByText('Elke herinnering moet later komen dan de vorige.'),
    ).toBeVisible();
    await second.fill('12');
    await save();
    await page.reload();
    await expect(reminders).toBeChecked();
    await expect(second).toHaveValue('12');
    await reminders.uncheck();
    await second.fill('10');
    await save();
  });

  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await choosePassword(page, owner, password);
  await login(page, owner, password);
  await page.getByRole('link', { name: customer }).click();
  await page.getByRole('link', { name: 'Facturatie' }).click();
  await expect(page.getByText(`Plan ${id}`)).toBeVisible();
  await expect(page.getByText(/2 × scherm 43 inch/)).toBeVisible();
  await expect(page.getByText('Er zijn nog geen facturen.')).toBeVisible();
  await expect(page.getByText('Schermen overnemen; Reclame met rapport')).toBeVisible();

  await test.step('what is in the subscription, and what is not', async () => {
    const billing = page.url();
    const open = (path: string) => page.goto(billing.replace('facturatie', path));
    const note = page.getByRole('note').filter({ hasText: 'zit niet in je abonnement' });
    await open('producten/acties');
    await expect(note).toContainText('Acties en happy hour');
    await expect(page.getByRole('button', { name: /toevoegen/ })).toHaveCount(0);
    await open('apps/nieuw');
    await expect(page.getByRole('button', { name: /^Webpagina/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Klok/ })).toBeEnabled();
    await open('planning/overnemen');
    await expect(page.getByRole('button', { name: 'Nu overnemen' })).toBeVisible();
    await expect(note).toHaveCount(0);
    await page.goto(billing);
  });

  await page.getByLabel('Officiële naam').fill(`${customer} BV`);
  await page.getByLabel('Ondernemingsnummer').fill('0403.170.702');
  await page.getByLabel('E-mailadres voor facturen').fill(owner);
  await page.getByLabel('Straat en nummer').fill('Markt 1');
  await page.getByLabel('Postcode').fill('9000');
  await page.getByLabel('Plaats').fill('Gent');
  const save = page.getByRole('button', { name: 'Factuurgegevens opslaan' });
  await save.click();
  await expect(page.locator('main').getByText(/Controleer het ondernemingsnummer/)).toBeVisible();
  await page.getByLabel('Ondernemingsnummer').fill('BE 0403.170.701');
  await save.click();
  await seeNotice(page, 'Factuurgegevens opgeslagen');
});
