import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const envFile = new URL('../deploy/.env', import.meta.url).pathname;
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: { include: ['test/**/*.int-spec.ts'], testTimeout: 30_000, hookTimeout: 60_000 },
});
