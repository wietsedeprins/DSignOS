import { expect, type Page, test } from '@playwright/test';

/** What the website sends to be counted. The API is not there in these tests. */
async function counted(page: Page): Promise<unknown[]> {
  const events: unknown[] = [];
  await page.route('**/tellen', async (route) => {
    events.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  return events;
}
test.beforeEach(async ({ page }) => {
  await counted(page);
});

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

/** As when the visitor closes the page or goes to another tab. */
const hide = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
const views = (events: unknown[]) =>
  events.filter((event) => (event as { type: string }).type === 'view');

test('counts a visit once, with only the name of the website before it', async ({ page }) => {
  const events = await counted(page);
  await page.goto('/', { referer: 'https://www.voorbeeld.be/zoek?q=geheim' });
  const visit = { type: 'view', page: '/', source: 'www.voorbeeld.be', campaign: '' };
  await expect.poll(() => views(events)).toEqual([visit]);
  await page.reload();
  await page.getByRole('link', { name: 'Privacy' }).click();
  const second = { type: 'view', page: '/privacy.html', source: null, campaign: '' };
  await expect.poll(() => views(events)).toEqual([visit, second]);
  expect(JSON.stringify(events)).not.toContain('geheim');
});

test('counts the clicks, and the link of the owner that led to a demo', async ({ page }) => {
  const events = await counted(page);
  await page.goto('/?utm_source=Flyer&utm_campaign=opening@zaak&andere=geheim');
  // Without the mail program of the computer, or the dashboard.
  await page.evaluate(() => addEventListener('click', (event) => event.preventDefault()));
  await page.getByRole('link', { name: 'Kom eens kijken' }).click();
  await page.getByRole('link', { name: 'Vraag een demo' }).click();
  await page.getByRole('navigation').getByRole('link', { name: 'Inloggen' }).click();
  const from = { source: '', campaign: 'Flyer / opening-zaak' };
  await expect
    .poll(() => events)
    .toEqual([
      { type: 'view', page: '/', ...from },
      { type: 'click', on: 'look' },
      { type: 'demo', way: 'mail', ...from },
      { type: 'click', on: 'login' },
    ]);
  await hide(page);
  await expect
    .poll(() => events.at(-1))
    .toMatchObject({ type: 'leave', page: '/', visit: { bounced: false } });
});

test('tells once which parts were looked at, and who left at once', async ({ page }) => {
  const events = await counted(page);
  await page.goto('/');
  await page.locator('#prijzen').evaluate((part) => part.scrollIntoView({ behavior: 'instant' }));
  await page.waitForTimeout(1500);
  // Too short to have read anything.
  await page.locator('#horeca').evaluate((part) => part.scrollIntoView({ behavior: 'instant' }));
  await page.waitForTimeout(200);
  await hide(page);
  await hide(page);
  await expect.poll(() => events).toHaveLength(2);
  expect(events[1]).toMatchObject({
    ...{ type: 'leave', page: '/' },
    visit: { bounced: true, sections: ['prijzen'] },
  });
});

test('works when nothing can be counted', async ({ page }) => {
  await page.route('**/tellen', (route) => route.abort());
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto('/');
  await page.getByRole('link', { name: 'Privacy' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy', level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});
