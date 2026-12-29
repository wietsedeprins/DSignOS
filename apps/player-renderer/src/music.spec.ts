import { expect, it } from 'vitest';
import { orderOf } from './music';

const urls = ['a', 'b', 'c', 'd'];

it('plays tracks in their order', () => {
  expect(orderOf({ urls, shuffle: false }, 'd')).toEqual(urls);
});

it('plays every track once per round, and never the same one twice in a row', () => {
  for (let i = 0; i < 200; i++) {
    const order = orderOf({ urls, shuffle: true }, 'b');
    expect([...order].sort()).toEqual(urls);
    expect(order[0]).not.toBe('b');
  }
  expect(orderOf({ urls: ['a'], shuffle: true }, 'a')).toEqual(['a']);
});
