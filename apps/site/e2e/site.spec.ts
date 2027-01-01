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

const NUMBER = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const cookieBox = (page: Page) => page.getByRole('region', { name: 'Cookies' });
const answer = async (page: Page, name: 'Nee, geen cookies' | 'Ja, dat mag') => {
  await cookieBox(page).getByRole('button', { name }).click();
  await expect(cookieBox(page)).toBeHidden();
};

test('recognises nobody before a yes, and remembers a no', async ({ page, context }) => {
  const events = await counted(page);
  await page.goto('/');
  const buttons = cookieBox(page).getByRole('button');
  await expect(buttons).toHaveText(['Nee, geen cookies', 'Ja, dat mag']);
  // A no must be as easy to find as a yes.
  const looks = await buttons.evaluateAll((all) =>
    all.map((button) => {
      const { backgroundColor, color, fontSize } = getComputedStyle(button);
      const { width, height } = button.getBoundingClientRect();
      return [backgroundColor, color, fontSize, Math.round(width), Math.round(height)];
    }),
  );
  expect(looks[0]).toEqual(looks[1]);
  expect(await context.cookies()).toEqual([]);
  await answer(page, 'Nee, geen cookies');
  await expect.poll(() => events).toContainEqual({ type: 'refuse', visitor: null });
  const cookies = await context.cookies();
  expect(cookies.map(({ name, value }) => [name, value])).toEqual([['dsignos_cookies', 'nee']]);
  await page.getByRole('link', { name: 'Privacy' }).click();
  await expect(page.getByText('Je nummer: Je hebt er geen.')).toBeVisible();
  await expect(cookieBox(page)).toBeHidden();
  expect(JSON.stringify(events)).not.toContain('who');
});

test('follows a visitor after a yes, and forgets everything after a no', async ({
  page,
  context,
}) => {
  const events = (await counted(page)) as { type: string; who?: Record<string, string> }[];
  const last = (type: string) => events.findLast((event) => event.type === type);
  await page.goto('/?utm_source=flyer');
  await answer(page, 'Ja, dat mag');
  await expect.poll(() => last('accept')).toMatchObject({ page: '/', campaign: 'flyer' });
  const first = last('accept')!.who!;
  expect(first).toEqual({
    visitor: expect.stringMatching(NUMBER) as unknown,
    visit: expect.stringMatching(NUMBER) as unknown,
    timeZone: expect.any(String) as unknown,
  });
  expect(views(events)).toHaveLength(1);
  await page.locator('#prijzen').evaluate((part) => part.scrollIntoView({ behavior: 'instant' }));
  await expect
    .poll(() => events)
    .toContainEqual({ type: 'section', section: 'prijzen', who: first });

  await page.getByRole('link', { name: 'Privacy' }).click();
  await expect.poll(() => last('view')).toMatchObject({ page: '/privacy.html', who: first });
  await expect(page.getByText(`Je nummer: ${first.visitor}`)).toBeVisible();
  await expect(cookieBox(page)).toBeHidden();

  // Later, from somewhere else: the same visitor, and a new visit.
  await page.goto('/', { referer: 'https://www.voorbeeld.be/' });
  await expect.poll(() => last('view')).toMatchObject({ source: 'www.voorbeeld.be' });
  const second = last('view')!.who!;
  expect(second.visitor).toBe(first.visitor);
  expect(second.visit).not.toBe(first.visit);

  await page.getByRole('button', { name: 'Cookies' }).click();
  await answer(page, 'Nee, geen cookies');
  await expect.poll(() => last('refuse')).toEqual({ type: 'refuse', visitor: first.visitor });
  const values = async () => (await context.cookies()).map(({ value }) => value);
  await expect.poll(values).toEqual(['nee']);
  await page.getByRole('link', { name: 'Privacy' }).click();
  await expect.poll(() => last('view')).toMatchObject({ page: '/privacy.html' });
  expect(last('view')).not.toHaveProperty('who');
});

test('stops at once after a no, and removes what is known later if it has to', async ({
  page,
  context,
}) => {
  const value = async () => (await context.cookies()).map((cookie) => cookie.value);
  await page.goto('/');
  await answer(page, 'Ja, dat mag');
  const [visitor] = await value();
  await page.route('**/tellen', (route) => route.fulfill({ status: 503 }));
  await page.getByRole('button', { name: 'Cookies' }).click();
  await answer(page, 'Nee, geen cookies');
  expect(await value()).toEqual([`nee.${visitor}`]);
  const events = await counted(page);
  await page.getByRole('link', { name: 'Privacy' }).click();
  await expect.poll(() => events).toContainEqual({ type: 'refuse', visitor });
  await expect.poll(value).toEqual(['nee']);
  expect(JSON.stringify(events)).not.toContain('who');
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
