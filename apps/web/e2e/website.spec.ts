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

test('the numbers need a login', async ({ page }) => {
  await page.goto('/website');
  await expect(page).toHaveURL(/\/login/);
});
