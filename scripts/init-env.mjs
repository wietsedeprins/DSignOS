// Creates deploy/.env from the example, with a random value for every CHANGE_ME_* placeholder.
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const example = new URL('../deploy/.env.example', import.meta.url);
const target = new URL('../deploy/.env', import.meta.url);

const secrets = new Map();
const content = (await readFile(example, 'utf8')).replace(/^(?!#).*$/gm, (line) =>
  line.replace(/CHANGE_ME_\w+/g, (name) => {
    // The same placeholder gets the same value, so a password also fits its connection URL.
    if (!secrets.has(name)) secrets.set(name, randomBytes(24).toString('hex'));
    return secrets.get(name);
  }),
);

try {
  await writeFile(target, content, { flag: 'wx', mode: 0o600 });
  console.log('Created deploy/.env');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('deploy/.env already exists, left unchanged');
}
