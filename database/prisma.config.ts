import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'prisma/config';

const envFile = path.join(import.meta.dirname, '../deploy/.env');
// Variables that are already set win over the file.
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  schema: 'schema.prisma',
  migrations: { path: 'migrations' },
  // Generating the client and building need no database, so a missing URL is not an error here.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
