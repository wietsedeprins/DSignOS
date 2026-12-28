// Creates deploy/.env from the example, with a random value for every CHANGE_ME_* placeholder.
// When the file exists, it only adds settings that are missing from it.
import { randomBytes } from 'node:crypto';
import { appendFile, readFile, writeFile } from 'node:fs/promises';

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
  const existing = await readFile(target, 'utf8');
  const nameOf = (line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1];
  const known = new Set(existing.split('\n').map(nameOf));
  const missing = content.split('\n').filter((line) => nameOf(line) && !known.has(nameOf(line)));
  if (missing.length === 0) {
    console.log('deploy/.env already exists and is complete, left unchanged');
  } else {
    await appendFile(target, `\n# Added by pnpm env:init\n${missing.join('\n')}\n`);
    console.log(`Added to deploy/.env: ${missing.map(nameOf).join(', ')}`);
  }
}
