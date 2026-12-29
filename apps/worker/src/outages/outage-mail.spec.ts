import { describe, expect, it } from 'vitest';
import { type OutageLine, outageMail } from './outage-mail.js';

const line = (changes: Partial<OutageLine> = {}): OutageLine => ({
  ...{ player: 'Toog', location: 'Gent', timezone: 'Europe/Brussels' },
  ...{ startedAt: new Date('2026-12-29T22:30:00Z'), endedAt: null },
  ...changes,
});
const mail = (lines: OutageLine[]) => outageMail('Café Test', lines, 'https://x.test/players');

describe('outageMail', () => {
  it('names a single screen, with the time at its own location', () => {
    const { subject, text } = mail([line({ timezone: 'Europe/Lisbon' })]);
    expect(subject).toBe('Toog offline bij Café Test');
    expect(text).toContain('- Toog (Gent): voor het laatst gezien 29 december om 22:30');
    expect(text).toContain('https://x.test/players');
    expect(text).not.toContain('weer online');
  });

  it('puts what went down and what came back in one mail', () => {
    const endedAt = new Date('2026-12-29T23:10:00Z');
    const { subject, text } = mail([line(), line({ player: 'Raam' }), line({ endedAt })]);
    expect(subject).toBe('2 schermen offline, Toog weer online bij Café Test');
    expect(text).toContain('offline van 29 december om 23:30 tot 30 december om 00:10');
  });

  it('stays short when a whole network is down', () => {
    const { text } = mail(Array.from({ length: 100 }, () => line()));
    expect(text.match(/- Toog/g)).toHaveLength(40);
    expect(text).toContain('- en nog 60 andere');
  });
});
