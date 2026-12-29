import { describe, expect, it } from 'vitest';
import { addressIn, newDraft, toSaveApp } from './app-forms';

describe('addressIn', () => {
  it.each([
    ['https://a.example/', 'https://a.example/'],
    [
      '<iframe width="5" src="https://a.example/?a=1&amp;b=2"></iframe>',
      'https://a.example/?a=1&b=2',
    ],
    ["<div><IFRAME SRC='//a.example/x'>", 'https://a.example/x'],
    ['<iframe data-src="https://a.example/">', '<iframe data-src="https://a.example/">'],
  ])('finds the address in %s', (text, address) => expect(addressIn(text)).toBe(address));
});

describe('toSaveApp', () => {
  const save = (type: 'webpage' | 'stream' | 'music' | 'camera', changes: object) => {
    const draft = newDraft(type, 'Test', 'Europe/Brussels');
    Object.assign(draft.app.settings, changes);
    return toSaveApp(draft);
  };

  it('explains what is wrong with an address', () => {
    expect(save('webpage', { url: 'http://a.example' })).toMatch(/https/);
    expect(save('stream', { url: 'https://youtu.be/x' })).toMatch(/YouTube/);
    expect(save('music', {})).toMatch(/muziekbestand/);
  });

  it('accepts what is complete', () => {
    expect(save('webpage', { url: 'https://a.example/' })).toMatchObject({ type: 'webpage' });
    expect(save('camera', {})).toMatchObject({ settings: { device: '' } });
  });
});
