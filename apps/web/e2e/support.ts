import { randomUUID } from 'node:crypto';
import { loadEnvFile } from 'node:process';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';

loadEnvFile(path.join(import.meta.dirname, '../../../deploy/.env'));

/** Differs for every run, because customers and accounts stay in the development database. */
export const unique = () => randomUUID().slice(0, 8);

export async function login(page: Page, email: string, password = process.env.SEED_PASSWORD ?? '') {
  await page.goto('/login');
  await page.getByLabel('E-mailadres').fill(email);
  await page.getByLabel('Wachtwoord', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Inloggen' }).click();
  await expect(page.getByText(`(${email})`)).toBeVisible();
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
  return link.pathname + link.hash;
}
