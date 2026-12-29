import { describe, expect, it } from 'vitest';
import {
  createTotpSecret,
  matchTotp,
  openSecret,
  sealSecret,
  stepAt,
  toBase32,
  totpCode,
  totpUri,
} from './totp.js';

/** The secret and the last six digits of the test vectors in RFC 6238, appendix B. */
const SECRET = Buffer.from('12345678901234567890');

describe('codes of an authenticator app', () => {
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ])('at %i seconds follow the standard', (seconds, code) => {
    expect(totpCode(SECRET, stepAt(seconds * 1000))).toBe(code);
  });

  it('count for one period before and after, and no further', () => {
    const now = 1_800_000_000_000;
    const code = (periods: number) => totpCode(SECRET, stepAt(now) + periods);
    expect([-1, 0, 1].map((periods) => matchTotp(SECRET, code(periods), now))).toEqual(
      [-1, 0, 1].map((periods) => stepAt(now) + periods),
    );
    expect(matchTotp(SECRET, code(-2), now)).toBeNull();
    expect(matchTotp(SECRET, code(2), now)).toBeNull();
    expect(matchTotp(SECRET, 'abcdef', now)).toBeNull();
  });

  it('come from a secret that an app can read', () => {
    expect(toBase32(SECRET)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(totpUri(SECRET, 'a+b@example.test')).toBe(
      'otpauth://totp/DSignOS:a%2Bb%40example.test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=DSignOS',
    );
  });
});

describe('a stored secret', () => {
  it('opens only with the same key and for the same account', () => {
    const secret = createTotpSecret();
    const sealed = sealSecret(secret, 'key one', 'user-1');
    expect(openSecret(sealed, 'key one', 'user-1')).toEqual(secret);
    expect(() => openSecret(sealed, 'key two', 'user-1')).toThrow();
    expect(() => openSecret(sealed, 'key one', 'user-2')).toThrow();
  });
});
