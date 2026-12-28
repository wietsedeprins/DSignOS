import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { buildOpenApiDocument, OPENAPI_FILE } from './openapi.js';

it('matches the committed openapi.json (run `pnpm openapi` after changing the API)', async () => {
  const committed: unknown = JSON.parse(await readFile(OPENAPI_FILE, 'utf8'));
  // Through JSON, because the generated document can hold keys that are undefined.
  expect(JSON.parse(JSON.stringify(await buildOpenApiDocument()))).toEqual(committed);
});
