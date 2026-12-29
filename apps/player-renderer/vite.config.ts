import { defineConfig } from 'vite';

export default defineConfig({
  build: { target: 'chrome120', outDir: 'dist', assetsInlineLimit: 0, modulePreload: false },
});
