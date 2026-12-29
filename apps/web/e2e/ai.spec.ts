import type { LayoutProposal, TextElement, Zone } from '@dsignos/contracts';
import { expect, type Page, test } from '@playwright/test';
import { login, loginAsPlatformAdmin, unique } from './support';

async function open(page: Page, account: string, customer: string) {
  await login(page, account);
  await page.getByRole('link', { name: customer }).click();
  await expect(page.getByRole('navigation', { name: 'Organisatie' })).toBeVisible();
  return /klanten\/([\w-]+)/.exec(page.url())?.[1] ?? '';
}

const zone = (name: string, place: number[], content: Zone['content']): Zone => {
  const [x = 0, y = 0, width = 0, height = 0] = place;
  return { ...{ name, x, y, width, height }, fit: 'cover', lock: 'none', action: null, content };
};
const text = (words: string, size: number): TextElement => ({
  type: 'text',
  align: 'left',
  vertical: 'middle',
  ...{ text: words, font: 'inter', size, bold: true, italic: false },
  ...{ color: '#ffffff', background: null },
});

const PROPOSAL: LayoutProposal = {
  ...{ name: 'Lunchbord', width: 1920, height: 1080, background: '#1d3b2a' },
  zones: [
    zone('Foto', [0, 0, 960, 1080], null),
    zone('Titel', [1040, 120, 800, 200], text('Lunch', 150)),
    zone('Soep', [1040, 420, 800, 160], text('Dagsoep € 4,50', 80)),
  ],
};

/** The tests have no key of a provider, so the browser gets answers as the API gives them. */
async function answerAsAi(page: Page) {
  let used = 0;
  await page.route('**/api/v1/ai', (route) =>
    route.fulfill({ json: { available: true, usedThisMonth: used, monthlyLimit: 200 } }),
  );
  await page.route('**/api/v1/ai/layouts', async (route) => {
    used++;
    await route.fulfill({ json: PROPOSAL });
  });
  await page.route('**/api/v1/ai/texts', async (route) => {
    used++;
    const { texts, task } = route.request().postDataJSON() as {
      texts: string[];
      task: { type: string };
    };
    await route.fulfill({
      json: {
        texts: texts.map((it) => ({
          text: task.type === 'translate' ? it.replace('Dagsoep', 'Soupe du jour') : `${it}!`,
          numbersDiffer: task.type === 'improve',
        })),
      },
    });
  });
}

test('a layout from a description, with better and translated texts', async ({ page }) => {
  await answerAsAi(page);
  const tenantId = await open(page, 'admin@winkel-demo.test', 'Winkel Demo');
  await page.goto(`/klanten/${tenantId}/schermindelingen/nieuw`);
  const wish = page.getByLabel('Wat moet er op het scherm komen?');
  await wish.fill('Een bord voor de lunch met een foto en de dagsoep van € 4,50');
  await expect(page.getByText('Nog 200 van 200 AI-aanvragen')).toBeVisible();
  await page.getByRole('button', { name: 'Voorstel maken met AI' }).click();
  const proposal = page.getByRole('group', { name: 'Voorstel van de AI' });
  await expect(proposal.getByRole('heading', { name: 'Lunchbord' })).toBeVisible();
  await expect(proposal.getByText('Dagsoep € 4,50')).toBeVisible();
  await expect(page.getByText('Nog 199 van 200 AI-aanvragen')).toBeVisible();
  const name = `Lunch ${unique()}`;
  await page.getByLabel('Naam').fill(name);
  await proposal.getByRole('button', { name: 'Dit voorstel gebruiken' }).click();

  // From here it is a layout like any other, stored by the real API.
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await page.getByLabel('Kies een onderdeel').selectOption('Soep');
  const field = page.getByRole('textbox', { name: 'Tekst', exact: true });
  await expect(field).toHaveValue('Dagsoep € 4,50');
  await page.getByText('Hulp van AI bij deze tekst').click();
  await page.getByRole('button', { name: 'Verbeteren' }).click();
  await expect(page.getByText('andere cijfers in dan in jouw tekst')).toBeVisible();
  await expect(field).toHaveValue('Dagsoep € 4,50');
  await page.getByRole('button', { name: 'Overnemen', exact: true }).click();
  await expect(field).toHaveValue('Dagsoep € 4,50!');

  await page.getByText('Alle teksten vertalen met AI').click();
  await page.getByRole('button', { name: '2 teksten vertalen' }).click();
  await expect(page.getByText('nog niet bewaard')).toBeVisible();
  await expect(field).toHaveValue('Soupe du jour € 4,50!');
  await page
    .getByRole('button', { name: /opslaan/i })
    .first()
    .click();
  await expect(page.getByText('nog niet bewaard')).toBeVisible();
  await page.reload();
  await page.getByLabel('Kies een onderdeel').selectOption('Soep');
  await expect(page.getByRole('textbox', { name: 'Tekst', exact: true })).toHaveValue(
    'Soupe du jour € 4,50!',
  );
});

test('no trace of AI on a server without a key', async ({ page }) => {
  await page.route('**/api/v1/ai', (route) =>
    route.fulfill({ json: { available: false, usedThisMonth: 0, monthlyLimit: 200 } }),
  );
  const tenantId = await open(page, 'admin@winkel-demo.test', 'Winkel Demo');
  await page.goto(`/klanten/${tenantId}/schermindelingen/nieuw`);
  await expect(page.getByRole('heading', { name: 'Of begin met een sjabloon' })).toBeVisible();
  await expect(page.getByText(/\bAI\b/)).toHaveCount(0);
});

test('a key for an assistant works until it is revoked', async ({ page, request }) => {
  await open(page, 'admin@winkel-demo.test', 'Winkel Demo');
  await page.getByRole('link', { name: 'Koppelingen' }).click();
  await expect(page.getByRole('heading', { name: 'Koppelingen' })).toBeVisible();
  const name = `Hulp ${unique()}`;
  await page.getByLabel('Naam').fill(name);
  await page.getByLabel('Wat mag de assistent?').selectOption('operate');
  await page.getByRole('button', { name: 'Sleutel maken' }).click();
  const url = await page.getByLabel('Adres van de server (MCP)').inputValue();
  expect(url).toBe('http://localhost:3000/api/v1/mcp');
  const header = await page.getByLabel('Waarde van de header').inputValue();
  const list = () =>
    request.post(url, {
      headers: { Authorization: header, Accept: 'application/json, text/event-stream' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    });
  const answer = await list();
  expect(answer.status()).toBe(200);
  expect(await answer.text()).toContain('show_now');

  await page.getByRole('button', { name: 'Ik heb de sleutel bewaard' }).click();
  await page.reload();
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toContainText('Kijken en bedienen');
  await expect(row).not.toContainText('Nog nooit');
  await expect(page.getByText(header.slice(-20))).toHaveCount(0);
  await row.getByRole('button', { name: 'Intrekken' }).click();
  await row.getByRole('button', { name: 'Ja, intrekken' }).click();
  await expect(row).toHaveCount(0);
  expect((await list()).status()).toBe(401);
});

test('the usage of all customers', async ({ page }) => {
  await loginAsPlatformAdmin(page);
  await page.goto('/facturatie');
  await page.getByRole('link', { name: 'AI-verbruik' }).click();
  await expect(page.getByRole('heading', { name: 'AI-verbruik' })).toBeVisible();
  // Nobody has asked anything here in the first month of the list.
  await page.getByLabel('Maand').selectOption({ index: 0 });
  await expect(page.getByText('Niemand gebruikte de AI in deze maand.')).toBeVisible();
});
