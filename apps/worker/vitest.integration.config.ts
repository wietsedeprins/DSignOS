import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// These tests talk to the real services from deploy/docker-compose.yml.
const envFile = new URL('../../deploy/.env', import.meta.url).pathname;
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ['test/**/*.int-spec.ts'],
    globalSetup: '../../database/test/global-setup.ts',
    setupFiles: ['test/support/quiet-app-feeds.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
