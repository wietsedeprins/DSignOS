import { describe, expect, it } from 'vitest';
import { isYouTube, webAddressSchema } from './index.js';

const passes = (url: string) => webAddressSchema.safeParse(url).success;

describe('an address that a player opens', () => {
  it.each(['https://www.example.be/menu?dag=1#top', 'https://radio.example:8443/live.mp3'])(
    'can be %s',
    (url) => expect(passes(url)).toBe(true),
  );

  // A player stands in the network of the customer.
  it.each([
    ...['http://example.be', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', ''],
    ...['https://127.0.0.1/', 'https://192.168.1.1/', 'https://2130706433/', 'https://0x7f.1/'],
    ...['https://[::1]/', 'https://localhost/', 'https://localhost./', 'https://kassa/'],
    ...['https://printer.local/', 'https://printer.LOCAL./', 'https://router.home.arpa/'],
    ...['https://admin:geheim@example.be/', 'https://www.youtube.com/embed/x'],
  ])('is never %s', (url) => expect(passes(url)).toBe(false));

  it('of YouTube is recognised, also when it is shortened', () => {
    expect(isYouTube('https://youtu.be/abc')).toBe(true);
    expect(isYouTube('https://www.youtube-nocookie.com/embed/abc')).toBe(true);
    expect(isYouTube('https://notyoutube.com/abc')).toBe(false);
    expect(isYouTube('youtube')).toBe(false);
  });
});
