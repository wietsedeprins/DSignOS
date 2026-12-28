import type { MediaMimeType } from '@dsignos/contracts';

/** How many bytes `sniffMimeType` wants to see. */
export const SNIFF_BYTES = 16;

/** MP4 brands. QuickTime (`qt  `), HEIC and AVIF use the same container and are left out. */
const MP4_BRANDS = /^(iso[m2-9]|mp4[12]|avc1|M4V |M4VP|MSNV|dash)$/;

/** Recognises a file by its first bytes. The name and the type that the browser sent can lie. */
export function sniffMimeType(head: Buffer): MediaMimeType | null {
  const text = (start: number, end: number) => head.toString('latin1', start, end);
  if (head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  if (text(4, 8) === 'ftyp' && MP4_BRANDS.test(text(8, 12))) return 'video/mp4';
  return null;
}
