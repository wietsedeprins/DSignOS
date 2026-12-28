import { describe, expect, it } from 'vitest';
import { nameOf, problemWith } from './upload';

const MB = 1024 * 1024;

describe('problemWith', () => {
  it.each([
    ['image/png', 25 * MB, null],
    ['video/mp4', 1024 * MB, null],
    ['image/png', 25 * MB + 1, /Te groot/],
    ['video/mp4', 1024 * MB + 1, /Te groot/],
    ['image/svg+xml', 10, /Alleen JPEG/],
    ['video/quicktime', 10, /Alleen JPEG/],
    ['', 10, /Alleen JPEG/],
    ['image/png', 0, /leeg/],
  ])('%s of %i bytes', (type, size, expected) => {
    const problem = problemWith({ type, size });
    if (expected === null) expect(problem).toBeNull();
    else expect(problem).toMatch(expected);
  });
});

it.each([
  ['menu herfst.final.jpg', 'menu herfst.final'],
  ['foto', 'foto'],
  ['.png', 'Zonder naam'],
  [`${'a'.repeat(200)}.png`, 'a'.repeat(120)],
])('names %s after the file', (fileName, name) => {
  expect(nameOf(fileName)).toBe(name);
});
