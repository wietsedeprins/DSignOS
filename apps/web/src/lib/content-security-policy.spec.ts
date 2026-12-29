import { expect, it } from 'vitest';
import { contentSecurityPolicy } from './content-security-policy';

it('allows scripts only with the nonce, and media only from the storage', () => {
  const policy = contentSecurityPolicy('abc', {
    mediaOrigin: 'https://media.example.test/bucket',
    development: false,
  });
  const rules = new Map(
    policy.split('; ').map((rule) => {
      const [name = '', ...sources] = rule.split(' ');
      return [name, sources.join(' ')] as const;
    }),
  );
  expect(rules.get('script-src')).toBe("'self' 'nonce-abc' 'strict-dynamic'");
  expect(rules.get('img-src')).toBe(
    "'self' data: blob: https://media.example.test https://images.pexels.com",
  );
  expect(rules.get('font-src')).toBe("'self' https://media.example.test");
  expect(rules.get('connect-src')).toBe("'self' https://media.example.test");
  expect(rules.get('frame-src')).toBe('https:');
  expect(rules.get('frame-ancestors')).toBe("'none'");
});
