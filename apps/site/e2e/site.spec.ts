import { expect, test } from '@playwright/test';

for (const path of ['/', '/privacy.html']) {
  test(`${path} fits the screen and loads nothing from others`, async ({ page, context }) => {
    const elsewhere: string[] = [];
    const broken: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).origin !== 'http://localhost:3201') elsewhere.push(request.url());
    });
    page.on('response', (response) => {
      if (!response.ok()) broken.push(response.url());
    });
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('16px Caprasimo'))).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    expect(elsewhere).toEqual([]);
    expect(broken).toEqual([]);
    expect(await context.cookies()).toEqual([]);
  });
}

test('every link in the menu leads to a part of the page', async ({ page }) => {
  await page.goto('/');
  const targets = await page
    .getByRole('navigation')
    .locator('a[href^="#"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')!));
  expect(targets).toEqual(['#horeca', '#winkels', '#evenementen', '#prijzen', '#demo']);
  for (const target of targets) await expect(page.locator(target)).toHaveCount(1);
});

test('shows the approved prices', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.plan h3')).toHaveText(['Start', 'Zaak', 'Keten']);
  await expect(page.locator('.plan .price')).toHaveText(['€ 9', '€ 15', '€ 12']);
});

test('leads to the privacy page and back', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Privacy' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy', level: 1 })).toBeVisible();
  await page.getByRole('navigation').getByRole('link', { name: 'DSignOS' }).click();
  await expect(page.locator('.hero')).toBeVisible();
});

test('keeps the menu on one line and the demo button in shape', async ({ page }) => {
  await page.goto('/');
  const menu = await page.locator('.links').boundingBox();
  expect(menu!.height).toBeLessThan(60);
  const button = await page.locator('#demo .button').boundingBox();
  expect(button!.height).toBeLessThan(60);
});
