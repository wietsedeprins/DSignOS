import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { loginAsPlatformAdmin, unique } from './support';

test('a platform admin sees where visits to the website come from', async ({ page, request }) => {
  const source = `${unique()}.example`;
  // As the web server of the website passes it on.
  const send = async (data: object) => {
    const url = 'http://localhost:4000/api/v1/website/events';
    const answer = await request.post(url, { data, headers: { 'User-Agent': 'Firefox' } });
    expect(answer.status()).toBe(204);
  };
  const campaign = `flyer ${unique()}`;
  await send({ type: 'view', page: '/', source, campaign });
  await send({ type: 'view', page: '/', source });
  await send({ type: 'demo', way: 'mail', source, campaign });
  const visit = { bounced: false, sections: ['horeca', 'prijzen'] };
  await send({ type: 'leave', page: '/', seconds: 65, visit });

  await loginAsPlatformAdmin(page);
  await page.goto('/klanten');
  await page.getByRole('link', { name: 'Website' }).click();
  await expect(page.getByRole('heading', { name: 'Bezoek op je website' })).toBeVisible();
  const table = (name: string) => page.getByRole('table', { name, exact: true });
  /** The row for this, also when there are so many that it is not shown at once. */
  const cells = async (name: string, text: string) => {
    const more = page.locator('section', { has: table(name) }).getByRole('button');
    if (await more.isVisible()) await more.click();
    return table(name).getByRole('row').filter({ hasText: text }).getByRole('cell');
  };
  const fromSource = [source, '2', /%$/, '1'];
  await expect(await cells('Websites', source)).toHaveText(fromSource);
  await expect(await cells('Campagnes', campaign)).toHaveText([campaign, '1', /%$/, '1']);
  await expect((await cells('De weg naar een demo', 'Prijzen')).nth(1)).not.toHaveText('0');
  await page.getByLabel('7 dagen').check();
  await expect(await cells('Websites', source)).toHaveText(fromSource);
  await expect(page.getByRole('img', { name: /^Bezoeken per dag, / })).toBeVisible();
  await expect(page.getByRole('img', { name: /^Bezoeken per uur/ })).toBeVisible();
});

test('a platform admin follows a visitor who agreed to cookies', async ({ page, request }) => {
  const visitor = randomUUID();
  const send = async (visit: string, data: object) => {
    const who = { visitor, visit, timeZone: 'Europe/Brussels' };
    const url = 'http://localhost:4000/api/v1/website/events';
    const headers = { 'User-Agent': 'Firefox' };
    const answer = await request.post(url, { data: { ...data, who }, headers });
    expect(answer.status()).toBe(204);
  };
  const first = randomUUID();
  await send(first, { type: 'accept', page: '/', source: 'google.com' });
  await send(first, { type: 'section', section: 'prijzen' });
  const second = randomUUID();
  await send(second, { type: 'view', page: '/', source: '', campaign: 'flyer' });
  await send(second, { type: 'demo', way: 'mail', source: '' });

  await loginAsPlatformAdmin(page);
  await page.goto('/website');
  await expect(page.getByText(/^Van wie antwoordde, zei \d+% ja/)).toBeVisible();
  await expect(page.getByRole('table', { name: 'Landen' })).toContainText('België');
  await expect(page.getByRole('table', { name: 'Meest gevolgde wegen' })).toBeVisible();

  const search = page.getByLabel('Zoek een bezoeker op nummer');
  await search.fill(visitor);
  await search.press('Enter');
  const found = page.getByRole('heading', {
    name: `Bezoeken van bezoeker ${visitor.slice(0, 8)}`,
  });
  await expect(found).toBeVisible();
  const visits = page.getByRole('group').filter({ hasText: /, bezoek \d/ });
  await expect(visits).toHaveCount(2);
  await expect(visits.first()).toContainText('bezoek 2, klikte voor een demo');
  await visits.first().locator('summary').click();
  await expect(visits.first()).toContainText('Kwam via rechtstreeks, campagne flyer');
  await expect(visits.first().getByRole('listitem')).toHaveText([
    'Startpagina',
    'klikte op “E-mailadres (demo)”',
  ]);
  await page.getByRole('button', { name: 'Toon alle bezoekers' }).click();
  await expect(search).toBeVisible();
});

test('the numbers need a login', async ({ page }) => {
  await page.goto('/website');
  await expect(page).toHaveURL(/\/login/);
});
