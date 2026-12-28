import { describe, expect, it } from 'vitest';
import { sniffMimeType } from './sniff.js';

const box = (brand: string) => Buffer.from(`\0\0\0\x18ftyp${brand}`, 'latin1');

describe('sniffMimeType', () => {
  it.each([
    [Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'],
    [Buffer.from('\x89PNG\r\n\x1a\n\0\0', 'latin1'), 'image/png'],
    [Buffer.from('RIFF\x10\0\0\0WEBPVP8 ', 'latin1'), 'image/webp'],
    [box('isom'), 'video/mp4'],
    [box('mp42'), 'video/mp4'],
    [box('M4V '), 'video/mp4'],
  ])('recognises %j', (head, type) => {
    expect(sniffMimeType(head)).toBe(type);
  });

  it.each([
    Buffer.from('<!DOCTYPE html>'),
    Buffer.from('<svg xmlns='),
    Buffer.from('GIF89a'),
    Buffer.from('%PDF-1.7'),
    Buffer.from('RIFF\x10\0\0\0WAVEfmt ', 'latin1'),
    box('qt  '),
    box('heic'),
    box('avif'),
    Buffer.alloc(0),
    Buffer.from([0xff, 0xd8]),
  ])('refuses %j', (head) => {
    expect(sniffMimeType(head)).toBeNull();
  });
});
