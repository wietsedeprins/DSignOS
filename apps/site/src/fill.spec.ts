import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { details as current } from '../site.config';
import { fill, missing, type SiteDetails } from './fill';

const page = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const drawing = (name: string) =>
  readFileSync(new URL(`./drawings/${name}.svg`, import.meta.url), 'utf8');

const none: SiteDetails = {
  url: null,
  dashboardUrl: null,
  email: null,
  phone: null,
  company: null,
  address: null,
  enterpriseNumber: null,
};
const all: SiteDetails = {
  url: 'https://www.voorbeeld.be',
  dashboardUrl: 'https://app.voorbeeld.be',
  email: 'demo@voorbeeld.be',
  phone: '+32 (0)9 000 00 00',
  company: 'Jansen & Co',
  address: 'Dorpsstraat 1, 9000 Gent',
  enterpriseNumber: 'BE 0000.000.000',
};

describe('fill', () => {
  it('says what is missing and keeps search engines away', () => {
    expect(missing(none)).toHaveLength(5);
    const html = fill(page('index.html'), none, '/', drawing);
    expect(html).toContain('content="noindex"');
    expect(html).toContain('Nog in te vullen: e-mailadres');
    expect(html).not.toContain('mailto:');
    expect(html).not.toContain('Inloggen');
  });

  it('opens the website to search engines once everything is known', () => {
    expect(missing(all)).toEqual([]);
    const html = fill(page('index.html'), all, '/', drawing);
    expect(html).not.toContain('noindex');
    expect(html).not.toContain('Nog in te vullen');
    expect(html).toContain('href="https://www.voorbeeld.be/"');
    expect(html).toContain('href="mailto:demo@voorbeeld.be?subject=Demo%20van%20DSignOS"');
    expect(html).toContain('href="tel:+3290000000"');
    expect(html).toContain('href="https://app.voorbeeld.be"');
    expect(html).toContain('Jansen &amp; Co');
  });

  it.each(['index.html', 'privacy.html'])('leaves nothing unfilled in %s', (name) => {
    for (const details of [none, all, current])
      expect(fill(page(name), details, '/', drawing)).not.toContain('<!--');
  });

  it('refuses a part that does not exist', () => {
    expect(() => fill('<!-- telefoon -->', all, '/', drawing)).toThrow('telefoon');
  });
});
