import { writeFile } from 'node:fs/promises';
import { buildOpenApiDocument, OPENAPI_FILE } from './openapi.js';

await writeFile(OPENAPI_FILE, `${JSON.stringify(await buildOpenApiDocument(), null, 2)}\n`);
