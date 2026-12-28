import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { deflateSync, crc32 } from 'node:zlib';
import { expect, type Page, test } from '@playwright/test';
import { login, unique } from './support';

/** A PNG of random pixels, so that no other run has uploaded the same file. */
function png(width = 320, height = 180): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const [length, checksum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const rows = Array.from({ length: height }, () =>
    Buffer.concat([Buffer.alloc(1), randomBytes(width * 3)]),
  );
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function mp4(file: string): void {
  const source = 'testsrc=size=640x360:rate=25:duration=2';
  const title = `title=${unique()}`;
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', source, '-c:v', 'libx264', '-pix_fmt', 'yuv420p'],
    ...['-metadata', title, file],
  ]);
}

async function openMedia(page: Page, account: string, customer: string) {
  await login(page, account);
  await page.getByRole('link', { name: customer }).click();
  await page.getByRole('link', { name: 'Media' }).click();
  await expect(page.getByRole('heading', { name: 'Media' })).toBeVisible();
}

const card = (page: Page, name: string) =>
  page.getByRole('list', { name: 'Media' }).getByRole('listitem').filter({ hasText: name });

test('an editor uploads, finds, tags, archives and deletes media', async ({ page }, testInfo) => {
  const id = unique();
  await openMedia(page, 'editor@cafe-demo.test', 'Café Demo');
  const chooser = page.getByLabel('Kies bestanden');
  const image = png();
  const film = testInfo.outputPath(`Film ${id}.mp4`);
  mp4(film);

  await chooser.setInputFiles({ name: `Menu ${id}.png`, mimeType: 'image/png', buffer: image });
  await chooser.setInputFiles(film);
  const menu = card(page, `Menu ${id}`);
  await expect(menu.locator('img')).toBeVisible();
  await expect(menu.getByText('wordt gecontroleerd')).toBeHidden();
  await expect(card(page, `Film ${id}`).getByText('0:02')).toBeVisible();
  await expect(card(page, `Film ${id}`).locator('img')).toBeVisible();

  // The browser must really be able to show the thumbnail and play the video.
  const width = () => menu.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth);
  await expect.poll(width).toBe(320);

  await menu.getByRole('link').click();
  await expect(page.getByText('320 × 180')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Downloaden' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`Menu ${id}.png`);
  await page.getByLabel('Naam', { exact: true }).fill(`Kaart ${id}`);
  await page.getByLabel('Tags').fill(`Lunch-${id}, zomer`);
  await page.getByRole('button', { name: 'Wijzigingen opslaan' }).click();
  await expect(page.getByText('Opgeslagen.')).toBeVisible();
  await page.getByRole('link', { name: 'Terug naar media' }).click();

  await page.getByRole('combobox', { name: 'Tag' }).selectOption(`lunch-${id}`);
  await expect(card(page, id)).toHaveCount(1);
  await expect(card(page, `Kaart ${id}`)).toBeVisible();
  await page.getByRole('combobox', { name: 'Tag' }).selectOption('');
  await page.getByLabel('Zoeken op naam').fill(`film ${id}`);
  await expect(card(page, `Kaart ${id}`)).toBeHidden();
  await expect(card(page, `Film ${id}`)).toBeVisible();
  await page.getByLabel('Zoeken op naam').fill(id);

  await card(page, `Kaart ${id}`).getByRole('link').click();
  await page.getByRole('button', { name: 'Archiveren' }).click();
  await page.getByRole('button', { name: 'Ja, archiveren' }).click();
  await expect(page.getByText('klaar voor gebruik, in het archief')).toBeVisible();
  await page.getByRole('link', { name: 'Terug naar media' }).click();
  await expect(card(page, `Film ${id}`)).toBeVisible();
  await expect(card(page, `Kaart ${id}`)).toBeHidden();
  await page.getByRole('combobox', { name: 'Toon' }).selectOption('Archief');
  await expect(card(page, `Kaart ${id}`)).toBeVisible();
  await card(page, `Kaart ${id}`).getByRole('link').click();
  await deleteMedia(page);

  await card(page, `Film ${id}`).getByRole('link').click();
  await expect(page.getByLabel(`Voorbeeld van Film ${id}`)).toBeVisible();
  await deleteMedia(page);
  await expect(card(page, id)).toHaveCount(0);
});

async function deleteMedia(page: Page) {
  await page.getByRole('button', { name: 'Verwijderen' }).click();
  await page.getByRole('button', { name: 'Ja, verwijderen' }).click();
  await expect(page.getByRole('heading', { name: 'Media' })).toBeVisible();
}

test('says what is wrong with a file', async ({ page }) => {
  const id = unique();
  await openMedia(page, 'admin@cafe-demo.test', 'Café Demo');
  const chooser = page.getByLabel('Kies bestanden');
  const uploads = page.getByRole('list', { name: 'Uploads' });

  await chooser.setInputFiles({
    name: 'logo.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg/>'),
  });
  await expect(uploads.getByRole('alert')).toHaveText(/Alleen JPEG, PNG, WebP en MP4/);
  await uploads.getByRole('button', { name: 'Sluiten' }).click();

  // Poses as a picture. Only the contents give it away.
  const fake = { name: `Vals ${id}.png`, mimeType: 'image/png', buffer: Buffer.from('<html>') };
  await chooser.setInputFiles(fake);
  await expect(card(page, `Vals ${id}`).getByText('geweigerd')).toBeVisible();
  await card(page, `Vals ${id}`).getByRole('link').click();
  await expect(page.getByText('Dit is geen JPEG-, PNG-, WebP- of MP4-bestand')).toBeVisible();
  await deleteMedia(page);

  const buffer = png();
  await chooser.setInputFiles({ name: `Een ${id}.png`, mimeType: 'image/png', buffer });
  await expect(card(page, `Een ${id}`).locator('img')).toBeVisible();
  await chooser.setInputFiles({ name: `Twee ${id}.png`, mimeType: 'image/png', buffer });
  await expect(card(page, `Twee ${id}`).getByText('geweigerd')).toBeVisible();
  await card(page, `Twee ${id}`).getByRole('link').click();
  await page.getByRole('link', { name: 'Bekijk het bestaande bestand' }).click();
  await expect(page.getByRole('heading', { name: `Een ${id}` })).toBeVisible();
  await deleteMedia(page);
  await card(page, `Twee ${id}`).getByRole('link').click();
  await deleteMedia(page);
});

test('an interrupted upload can be tried again, and a running one cancelled', async ({ page }) => {
  const id = unique();
  await openMedia(page, 'editor@winkel-demo.test', 'Winkel Demo');
  const chooser = page.getByLabel('Kies bestanden');
  const uploads = page.getByRole('list', { name: 'Uploads' });
  const toStorage = (url: URL) => url.pathname.includes('/uploads/');

  await page.route(toStorage, (route) => route.abort('connectionreset'), { times: 1 });
  await chooser.setInputFiles({ name: `Raam ${id}.png`, mimeType: 'image/png', buffer: png() });
  await expect(uploads.getByRole('alert')).toHaveText(/onderbroken/);
  await uploads.getByRole('button', { name: 'Opnieuw proberen' }).click();
  await expect(card(page, `Raam ${id}`).locator('img')).toBeVisible();
  await expect(uploads).toBeHidden();

  await page.route(toStorage, () => undefined);
  await chooser.setInputFiles({ name: `Stop ${id}.png`, mimeType: 'image/png', buffer: png() });
  await expect(uploads.getByRole('progressbar')).toBeVisible();
  await uploads.getByRole('button', { name: 'Annuleren' }).click();
  await expect(uploads).toBeHidden();

  await card(page, `Raam ${id}`).getByRole('link').click();
  await deleteMedia(page);
});

test('a viewer sees media without controls', async ({ page }) => {
  await openMedia(page, 'viewer@winkel-demo.test', 'Winkel Demo');
  await expect(page.getByLabel('Zoeken op naam')).toBeVisible();
  await expect(page.getByLabel('Kies bestanden')).toBeHidden();
});
