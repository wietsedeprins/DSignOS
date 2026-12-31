import { expect, test } from '@playwright/test';
import { loginAsPlatformAdmin, unique } from './support';

test('a platform admin sees where visits to the website come from', async ({ page, request }) => {
  const source = `${unique()}.example`;
  // As the web server of the website passes it on.
  const send = async (data: object) => {
    const url = 'http://localhost:4000/api/v1/platform/website/events';
    const answer = await request.post(url, { data, headers: { 'User-Agent': 'Firefox' } });
    expect(answer.status()).toBe(204);
  };
  await send({ type: 'view', page: '/', source });
  await send({ type: 'view', page: '/', source });
  await send({ type: 'demo', way: 'mail' });

  await loginAsPlatformAdmin(page);
  await page.goto('/klanten');
  await page.getByRole('link', { name: 'Website' }).click();
  await expect(page.getByRole('heading', { name: 'Bezoek op je website' })).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: source });
  await expect(row.getByRole('cell').nth(1)).toHaveText('2');
  await page.getByLabel('7 dagen').check();
  await expect(row.getByRole('cell').nth(1)).toHaveText('2');
  await expect(page.getByRole('img', { name: /^Bezoeken per dag/ })).toBeVisible();
});

test('the numbers need a login', async ({ page }) => {
  await page.goto('/website');
  await expect(page).toHaveURL(/\/login/);
});
