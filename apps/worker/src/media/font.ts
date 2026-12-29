import { readFile } from 'node:fs/promises';
import type { FontMimeType } from '@dsignos/contracts';
import { MediaRejection } from './rejection.js';

const MAX_TABLES = 128;

/**
 * Checks that the file is built like a font. Browsers check every font again, and refuse what they
 * do not trust, so this is about telling somebody in time that a file will not work.
 */
export async function inspectFont(file: string, type: FontMimeType): Promise<void> {
  const bytes = await readFile(file);
  const isSound = type === 'font/woff2' || type === 'font/woff' ? isPacked(bytes) : isPlain(bytes);
  if (!isSound) throw new MediaRejection('damaged');
}

/** WOFF and WOFF2 say how long they are, and how large the font is that comes out. */
function isPacked(bytes: Buffer): boolean {
  if (bytes.length < 48) return false;
  const [length, tables, unpacked] = [
    bytes.readUInt32BE(8),
    bytes.readUInt16BE(12),
    bytes.readUInt32BE(16),
  ];
  return (
    length === bytes.length && tables > 0 && tables <= MAX_TABLES && unpacked < 64 * 1024 * 1024
  );
}

function isPlain(bytes: Buffer): boolean {
  if (bytes.length < 12) return false;
  const count = bytes.readUInt16BE(4);
  if (count === 0 || count > MAX_TABLES || bytes.length < 12 + 16 * count) return false;
  const names = new Set<string>();
  for (let at = 12; at < 12 + 16 * count; at += 16) {
    names.add(bytes.toString('latin1', at, at + 4));
    if (bytes.readUInt32BE(at + 8) + bytes.readUInt32BE(at + 12) > bytes.length) return false;
  }
  const hasLetters = ['glyf', 'CFF ', 'CFF2'].some((name) => names.has(name));
  return hasLetters && ['cmap', 'head', 'hhea', 'hmtx', 'maxp'].every((name) => names.has(name));
}
