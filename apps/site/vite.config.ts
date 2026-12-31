import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { details } from './site.config.ts';
import { fill, missing } from './src/fill.ts';

const file = (name: string) => path.join(import.meta.dirname, name);

const pages: Plugin = {
  name: 'pages',
  transformIndexHtml: {
    order: 'pre',
    handler: (html, { path: page }) =>
      fill(html, details, page === '/index.html' ? '/' : page, (name) =>
        readFileSync(file(`src/drawings/${name}.svg`), 'utf8'),
      ),
  },
  closeBundle() {
    const open = missing(details);
    if (open.length > 0) this.warn(`Not ready to go online. Missing: ${open.join(', ')}`);
  },
};

/** The tests must meet the same rules as a visitor, so there is one place for them. */
const policy = /Content-Security-Policy "([^"]+)"/.exec(
  readFileSync(file('Caddyfile'), 'utf8'),
)![1]!;

export default defineConfig({
  preview: { headers: { 'Content-Security-Policy': policy } },
  plugins: [pages],
  build: {
    assetsInlineLimit: 0,
    modulePreload: false,
    rolldownOptions: { input: [file('index.html'), file('privacy.html')] },
  },
});
