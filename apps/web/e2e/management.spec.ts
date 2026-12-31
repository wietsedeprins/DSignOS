import { expect, test } from '@playwright/test';
import { seeNotice, appCode, choosePassword, login, loginAsPlatformAdmin, unique } from './support';

test('a new customer gets an owner, who manages locations and members', async ({ page }) => {
  const id = unique();
  const customer = `Brasserie ${id}`;
  const owner = `owner-${id}@example.test`;
  const colleague = `collega-${id}@example.test`;
  const password = `wachtwoord ${id}`;

  await loginAsPlatformAdmin(page);
  await page.getByRole('link', { name: 'Klanten van DSignOS' }).click();
  await page.getByRole('link', { name: 'Klant toevoegen' }).click();
  await page.getByLabel('Naam van de organisatie').fill(customer);
  await expect(page.getByLabel(/^Korte naam/)).toHaveValue(`brasserie-${id}`);
  await page.getByLabel('Naam', { exact: true }).fill('Els Eigenaar');
  await page.getByLabel('E-mailadres').fill(owner);
  await page.getByRole('button', { name: 'Klant toevoegen' }).click();
  await expect(page.getByText(`${customer} is aangemaakt`)).toBeVisible();
  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await expect(page.getByRole('heading', { name: 'Inloggen' })).toBeVisible();

  await choosePassword(page, owner, password);
  await login(page, owner, password);
  await page.getByRole('link', { name: customer }).click();

  await test.step('organisation', async () => {
    await expect(page.getByText('Er zijn nog geen players.')).toBeVisible();
    await page.getByRole('link', { name: 'Gegevens' }).click();
    await page.getByLabel('Naam', { exact: true }).fill(`${customer} BV`);
    await page.getByRole('button', { name: 'Wijzigingen opslaan' }).click();
    await seeNotice(page, 'Gegevens opgeslagen');
    await expect(page.getByText(`${customer} BV`, { exact: true })).toBeVisible();
  });

  await test.step('locations', async () => {
    await page.getByRole('link', { name: 'Locaties' }).click();
    await expect(page.getByText('Er zijn nog geen locaties.')).toBeVisible();
    await page.getByRole('link', { name: 'Locatie toevoegen' }).click();
    await page.getByLabel('Naam', { exact: true }).fill('Terras');
    await page.getByLabel('Straat en nummer').fill('Korenmarkt 1');
    await page.getByLabel('Postcode').fill('9000');
    await page.getByLabel('Plaats', { exact: true }).fill('Gent');
    await page.getByRole('button', { name: 'Locatie toevoegen' }).click();
    const row = page.getByRole('row', { name: /Terras/ });
    await expect(row).toContainText('Korenmarkt 1, 9000 Gent');
    await expect(row).toContainText('Europe/Brussels');

    await row.getByRole('link').click();
    await expect(page.getByRole('combobox', { name: 'Land' })).toHaveValue('BE');
    await page.getByRole('combobox', { name: 'Soort' }).selectOption('evenement');
    await page.getByLabel('Straat en nummer').clear();
    await page.getByRole('button', { name: 'Wijzigingen opslaan' }).click();
    await expect(row).toContainText('evenement');
    await expect(row).not.toContainText('Korenmarkt');

    await row.getByRole('link').click();
    await page.getByRole('button', { name: 'Locatie verwijderen' }).click();
    await page.getByRole('button', { name: 'Annuleren' }).click();
    await page.getByRole('button', { name: 'Locatie verwijderen' }).click();
    await page.getByRole('button', { name: 'Ja, verwijderen' }).click();
    await expect(page.getByText('Er zijn nog geen locaties.')).toBeVisible();
  });

  await test.step('members', async () => {
    await page.getByRole('link', { name: 'Leden' }).click();
    const add = async () => {
      await page.getByLabel('Naam', { exact: true }).fill('Cas Collega');
      await page.getByLabel('E-mailadres').fill(colleague);
      await page.getByRole('combobox', { name: 'Rol', exact: true }).selectOption('redacteur');
      await page.getByRole('button', { name: 'Lid toevoegen' }).click();
    };
    await add();
    const row = page.getByRole('row', { name: /Cas Collega/ });
    await expect(row).toContainText('Heeft nog geen wachtwoord gekozen');
    await expect(page.getByLabel('E-mailadres')).toHaveValue('');
    await add();
    await expect(page.locator('main').getByText('Deze persoon is al lid.')).toBeVisible();

    const role = page.getByLabel('Rol van Cas Collega');
    await expect(role).toHaveValue('editor');
    await role.selectOption('beheerder');
    await row.getByRole('button', { name: 'Rol opslaan' }).click();
    await page.reload();
    await expect(role).toHaveValue('admin');

    await page.getByRole('button', { name: 'Organisatie verlaten' }).click();
    await page.getByRole('button', { name: 'Ja, verlaten' }).click();
    await expect(page.locator('main').getByText(/heeft minstens één eigenaar nodig/)).toBeVisible();

    await row.getByRole('button', { name: 'Verwijderen' }).click();
    await page.getByRole('button', { name: 'Ja, verwijderen' }).click();
    await expect(row).toBeHidden();
  });
});

test('staff enter a customer only in support mode and cannot change members', async ({ page }) => {
  await loginAsPlatformAdmin(page);
  await page.goto('/klanten');
  await page.getByRole('link', { name: 'Café Demo', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Supportmodus voor Café Demo' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeHidden();
  await page.getByLabel(/^Reden/).fill('Vraag van de klant over locaties');
  await page.getByRole('button', { name: 'Supportmodus starten' }).click();

  const banner = page.getByRole('complementary', { name: 'Supportmodus' });
  await expect(banner).toContainText('Vraag van de klant over locaties');
  await page.getByRole('link', { name: 'Leden' }).click();
  await expect(page.getByRole('cell', { name: 'owner@cafe-demo.test' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Lid toevoegen' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Rol opslaan' })).toBeHidden();

  await banner.getByRole('button', { name: 'Supportmodus beëindigen' }).click();
  await banner.getByRole('button', { name: 'Ja, beëindigen' }).click();
  await expect(page.getByRole('heading', { name: 'Supportmodus voor Café Demo' })).toBeVisible();
});

test('a viewer sees locations without controls, and nothing of another customer', async ({
  page,
  browser,
}) => {
  const otherPage = await browser.newPage();
  await login(otherPage, 'viewer@winkel-demo.test');
  const otherPath = await otherPage.getByRole('link', { name: 'Winkel Demo' }).getAttribute('href');
  await otherPage.close();
  if (!otherPath) throw new Error('No link to the other customer');

  await login(page, 'viewer@cafe-demo.test');
  await page.getByRole('link', { name: 'Café Demo' }).click();
  await page.getByRole('link', { name: 'Gegevens' }).click();
  await expect(page.getByRole('heading', { name: 'Gegevens' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Wijzigingen opslaan' })).toBeHidden();
  await expect(page.getByRole('link', { name: 'Leden' })).toBeHidden();
  await page.getByRole('link', { name: 'Locaties' }).click();
  await expect(page.getByRole('cell', { name: 'Café Demo Gent' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Locatie toevoegen' })).toBeHidden();

  await page.goto(`${otherPath}/locaties`);
  await expect(page.getByText(/je hebt er geen toegang toe/)).toBeVisible();
  await expect(page.getByText('Winkel Demo')).toBeHidden();
});

test('an admin cannot touch the owner', async ({ page }) => {
  await login(page, 'admin@winkel-demo.test');
  await page.getByRole('link', { name: 'Winkel Demo' }).click();
  await page.getByRole('link', { name: 'Leden' }).click();
  const owner = page.getByRole('row', { name: /owner@winkel-demo\.test/ });
  await expect(owner).toContainText('eigenaar');
  await expect(owner.getByRole('button')).toHaveCount(0);
  await expect(
    page.getByRole('combobox', { name: 'Rol', exact: true }).getByRole('option'),
  ).toHaveCount(4);
});

test('staff log in with a code from their phone', async ({ page }) => {
  const { email, password, key } = await loginAsPlatformAdmin(page);
  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await page.goto('/login');
  await page.getByLabel('E-mailadres').fill(email);
  await page.getByLabel('Wachtwoord', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Inloggen' }).click();
  const code = page.getByLabel(/^Code uit de app/);
  await code.fill('000000');
  await page.getByRole('button', { name: 'Inloggen' }).click();
  await expect(page.getByText('De code klopt niet, of is al gebruikt.')).toBeVisible();
  await code.fill(appCode(key));
  await page.getByRole('button', { name: 'Inloggen' }).click();
  await expect(page.getByText(`(${email})`)).toBeVisible();
});

test('without a login, a customer screen leads to the login page', async ({ page }) => {
  await page.goto('/klanten');
  await expect(page.getByRole('heading', { name: 'Inloggen' })).toBeVisible();
});
