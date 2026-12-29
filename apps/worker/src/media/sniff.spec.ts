import { describe, expect, it } from 'vitest';
import { sniffMimeType } from './sniff.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ODS = 'application/vnd.oasis.opendocument.spreadsheet';
const PNG = 'image/png';
const text = (value: string) => Buffer.from(value, 'latin1');
const box = (brand: string) => text(`\0\0\0\x18ftyp${brand}`);
const ole = Buffer.from('d0cf11e0a1b11ae1', 'hex');

describe('sniffMimeType', () => {
  it.each([
    [Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'],
    [text('\x89PNG\r\n\x1a\n\0\0'), 'image/png'],
    [text('RIFF\x10\0\0\0WEBPVP8 '), 'image/webp'],
    [text('GIF89a'), 'image/gif'],
    [text('II*\0'), 'image/tiff'],
    [box('avif'), 'image/avif'],
    [box('isom'), 'video/mp4'],
    [box('mp42'), 'video/mp4'],
    [box('M4V '), 'video/mp4'],
    [box('3gp5'), 'video/mp4'],
    [box('qt  '), 'video/quicktime'],
    [text('\0\0\0\x08wide'), 'video/quicktime'],
    [text('RIFF\x10\0\0\0AVI LIST'), 'video/x-msvideo'],
    [Buffer.from('1a45dfa3', 'hex'), 'video/x-matroska'],
    [Buffer.from('000001ba44', 'hex'), 'video/mpeg'],
    [text('RIFF\x10\0\0\0WAVEfmt '), 'audio/wav'],
    [text('ID3\x04\0'), 'audio/mpeg'],
    [Buffer.from([0xff, 0xfb, 0x90, 0x00]), 'audio/mpeg'],
    [Buffer.from([0xff, 0xf1, 0x50, 0x80]), 'audio/aac'],
    [text('fLaC'), 'audio/flac'],
    [text('OggS'), 'audio/ogg'],
    [box('M4A '), 'audio/mp4'],
    [text('%PDF-1.7'), 'application/pdf'],
    [text('wOF2'), 'font/woff2'],
    [text('OTTO'), 'font/otf'],
    [Buffer.from('<svg xmlns='), 'image/svg+xml'],
    [Buffer.from('\uFEFF<?xml version="1.0"?>\n<!-- logo -->\n<svg>'), 'image/svg+xml'],
  ])('recognises %j, whatever the browser said', (head, type) => {
    expect(sniffMimeType(head, PNG)).toBe(type);
  });

  it('believes the browser about which Office file it is', () => {
    expect(sniffMimeType(text('PK\x03\x04'), DOCX)).toBe(DOCX);
    expect(sniffMimeType(text('PK\x03\x04'), ODS)).toBe(ODS);
    expect(sniffMimeType(ole, 'application/vnd.ms-excel')).toBe('application/vnd.ms-excel');
    expect(sniffMimeType(Buffer.from('1a45dfa3', 'hex'), 'video/webm')).toBe('video/webm');
  });

  it('knows a newer Office file with a password', () => {
    expect(() => sniffMimeType(ole, DOCX)).toThrow('document_locked');
  });

  it.each([
    Buffer.from('<!DOCTYPE html>'),
    Buffer.from('<html><svg>'),
    Buffer.from('PK\x03\x04'),
    ole,
    text('RIFF\x10\0\0\0RMIDdata'),
    box('heic'),
    Buffer.alloc(0),
    Buffer.from([0xff, 0xd8]),
  ])('refuses %j', (head) => {
    expect(sniffMimeType(head, PNG)).toBeNull();
  });
});
