import { execFile } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { connect } from 'node:net';
import { loadEnvFile } from 'node:process';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { promisify } from 'node:util';
import { crc32, deflateSync } from 'node:zlib';
import { expect, type Page } from '@playwright/test';

loadEnvFile(path.join(import.meta.dirname, '../../../deploy/.env'));

/** Differs for every run, because customers and accounts stay in the development database. */
export const unique = () => randomUUID().slice(0, 8);

/**
 * All tests come from one address, and together they log in more often than the API allows one address
 * to. Only that count starts again: the tests of the API check that the limit works.
 */
async function forgetLogins(): Promise<void> {
  const redis = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  const keys = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].map(
    (address) => `rate:login-ip:${createHash('sha256').update(address).digest('hex')}`,
  );
  const commands = [['AUTH', decodeURIComponent(redis.password)], ['DEL', ...keys], ['QUIT']];
  const socket = connect(Number(redis.port || 6379), redis.hostname);
  socket.end(commands.map((words) => `${words.join(' ')}\r\n`).join(''));
  const answer = await text(socket);
  expect(answer, 'Redis takes the commands').toMatch(/^\+OK\r\n:\d+\r\n/);
}

export async function login(page: Page, email: string, password = process.env.SEED_PASSWORD ?? '') {
  await forgetLogins();
  await page.goto('/login');
  await page.getByLabel('E-mailadres').fill(email);
  await page.getByLabel('Wachtwoord', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Inloggen' }).click();
  await expect(page.getByText(`(${email})`)).toBeVisible();
}

/** The code that an authenticator app shows for this key, now or some periods of 30 seconds later. */
export function appCode(key: string, ahead = 0): string {
  const bits = [...key.replaceAll(' ', '')].map((letter) =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter).toString(2).padStart(5, '0'),
  );
  const bytes = (bits.join('').match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + ahead));
  const digest = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const number = digest.readUInt32BE((digest.at(-1) ?? 0) & 0xf) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, '0');
}

/** Makes a new platform admin, like on a server, and logs in with a password and a code. */
export async function loginAsPlatformAdmin(page: Page) {
  const email = `platform-${unique()}@dsignos.test`;
  const password = `wachtwoord ${unique()}`;
  await promisify(execFile)('node', ['dist/create-admin.js', email, 'Petra Platform'], {
    cwd: path.join(import.meta.dirname, '../../../database'),
  });
  await page.goto('/wachtwoord-vergeten');
  await page.getByLabel('E-mailadres').fill(email);
  await page.getByRole('button', { name: 'Stuur mij een link' }).click();
  await choosePassword(page, email, password);
  await login(page, email, password);
  await page.goto('/klanten');
  await page.getByRole('link', { name: 'Nu instellen' }).click();
  await page.getByLabel('Je wachtwoord').fill(password);
  await page.getByRole('button', { name: 'Instellen' }).click();
  const key = await page.locator('code.secret').innerText();
  // The code before the current one, so that the current one can still be used to log in.
  await page.getByLabel(/^Code uit de app/).fill(appCode(key, -1));
  await page.getByRole('button', { name: 'Aanzetten' }).click();
  await expect(page.locator('.codes code')).toHaveCount(10);
  await page.getByRole('button', { name: 'Ik heb ze bewaard' }).click();
  await expect(page.getByText('Staat aan.')).toBeVisible();
  await page.goto('/');
  return { email, password, key };
}

/** Follows the newest mailed link and chooses a password. */
export async function choosePassword(page: Page, email: string, password: string) {
  await page.goto(await mailedPath(email));
  await page.getByLabel(/^Nieuw wachtwoord/).fill(password);
  await page.getByRole('button', { name: 'Wachtwoord opslaan' }).click();
  await expect(page.getByText('Je wachtwoord is ingesteld')).toBeVisible();
}

/** The path of the link in the newest mail to this address, read from Mailpit. */
export async function mailedPath(email: string): Promise<string> {
  const mailpit = `http://localhost:${process.env.MAILPIT_HOST_PORT ?? '8025'}`;
  let link: URL | undefined;
  await expect(async () => {
    const query = encodeURIComponent(`to:${email}`);
    const response = await fetch(`${mailpit}/view/latest.txt?query=${query}`);
    expect(response.ok).toBe(true);
    link = new URL(/https?:\/\/\S+#\S+/.exec(await response.text())?.[0] ?? '');
  }).toPass({ timeout: 15_000 });
  if (!link) throw new Error('No link was mailed');
  return link.pathname + link.search + link.hash;
}

/** A PDF with a page for each of these words, in letters of plain ASCII. */
export function pdf(words: string[]): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${words.length} /Kids [${words.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...words.flatMap((word, i) => {
      const drawing = `BT /F1 72 Tf 100 100 Td (${word}) Tj ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 960 540] /Contents ${5 + 2 * i} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
        `<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`,
      ];
    }),
  ];
  let text = '%PDF-1.4\n';
  const places = objects.map((object, index) => {
    const at = text.length;
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  const count = objects.length + 1;
  return Buffer.from(
    `${text}xref\n0 ${count}\n0000000000 65535 f \n${places.join('')}` +
      `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${text.length}\n%%EOF\n`,
    'latin1',
  );
}

/** A PNG of random pixels, so that no other run has uploaded the same file. */
export function png(width = 320, height = 180): Buffer {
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

/** Waits for the card that says that something worked, and closes it, so the next one is another. */
export async function seeNotice(page: Page, title: string) {
  await expect(page.locator('.notice').getByText(title, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Melding sluiten' }).click();
}
