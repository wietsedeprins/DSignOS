import { describe, expect, it } from 'vitest';
import { nameOf, problemWith } from './upload';

const MB = 1024 * 1024;

describe('problemWith', () => {
  it.each([
    ['foto.png', 25 * MB, null],
    ['Film.MOV', 1024 * MB, null],
    ['menu.docx', 50 * MB, null],
    ['lied.mp3', 200 * MB, null],
    ['lied.flac', 200 * MB + 1, /Te groot/],
    ['foto.png', 25 * MB + 1, /Te groot/],
    ['film.mp4', 1024 * MB + 1, /Te groot/],
    ['menu.pdf', 50 * MB + 1, /Te groot/],
    ['IMG_0001.HEIC', 10, /JPEG/],
    ['programma.exe', 10, /Dit soort bestand/],
    ['letter.woff2', 10, /Dit soort bestand/],
    ['zonder', 10, /Dit soort bestand/],
    ['foto.png', 0, /leeg/],
  ])('%s of %i bytes', (name, size, expected) => {
    const problem = problemWith({ name, size }, ['image', 'video', 'audio', 'document']);
    if (expected === null) expect(problem).toBeNull();
    else expect(problem).toMatch(expected);
  });

  it('takes only fonts where a font is asked', () => {
    expect(problemWith({ name: 'letter.ttf', size: 10 }, ['font'])).toBeNull();
    expect(problemWith({ name: 'foto.png', size: 10 }, ['font'])).toMatch(/lettertype/);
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
