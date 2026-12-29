import { type UploadMimeType, uploadMimeTypeSchema } from '@dsignos/contracts';
import { MediaRejection } from './rejection.js';

/** How many bytes `sniffMimeType` wants to see. */
export const SNIFF_BYTES = 1_024;

/** Brands of MP4 and its relatives of phones and cameras. HEIC is left out: nothing here reads it. */
const MP4_BRANDS = /^(iso[m2-9]|mp4[12]|avc1|M4V |M4VP|MSNV|dash|XAVC|3g[p2].)$/;
/** The first part of a QuickTime file from before there were brands. */
const QUICKTIME_PARTS = ['moov', 'mdat', 'wide'];
const ASF = '3026b2758e66cf11a6d900aa0062ce6c';
const OLE = 'd0cf11e0a1b11ae1';
const OLD_OFFICE: UploadMimeType[] = [
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
];

/** Office files since 2007 and those of LibreOffice are both a ZIP file. */
export const isZipped = (type: UploadMimeType): boolean =>
  type.startsWith('application/vnd.o') && !OLD_OFFICE.includes(type);
export const isOffice = (type: UploadMimeType): boolean =>
  isZipped(type) || OLD_OFFICE.includes(type);

/**
 * Recognises a file by its first bytes, because the name and the type that the browser sent can lie.
 * Only which kind of Office file it is depends on that: the converter finds out whether it is true.
 */
export function sniffMimeType(head: Buffer, claimed: string): UploadMimeType | null {
  const text = (start: number, end: number) => head.toString('latin1', start, end);
  const starts = (hex: string) => head.toString('hex', 0, hex.length / 2) === hex;
  const said = uploadMimeTypeSchema.safeParse(claimed).data;

  if (starts('ffd8ff')) return 'image/jpeg';
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (/^GIF8[79]a$/.test(text(0, 6))) return 'image/gif';
  if (starts('49492a00') || starts('4d4d002a')) return 'image/tiff';
  if (text(0, 4) === 'RIFF') {
    if (text(8, 12) === 'WEBP') return 'image/webp';
    if (text(8, 12) === 'WAVE') return 'audio/wav';
    return text(8, 12) === 'AVI ' ? 'video/x-msvideo' : null;
  }
  if (text(4, 8) === 'ftyp') {
    const brand = text(8, 12);
    if (brand === 'M4A ' || brand === 'M4B ') return 'audio/mp4';
    // Many programs write a song with the brand of a video.
    if (said === 'audio/mp4' && MP4_BRANDS.test(brand)) return said;
    if (brand === 'qt  ') return 'video/quicktime';
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    return MP4_BRANDS.test(brand) ? 'video/mp4' : null;
  }
  if (QUICKTIME_PARTS.includes(text(4, 8))) return 'video/quicktime';
  if (starts('1a45dfa3')) return said === 'video/webm' ? said : 'video/x-matroska';
  if (starts(ASF)) return 'video/x-ms-wmv';
  if (starts('000001ba') || starts('000001b3')) return 'video/mpeg';

  if (text(0, 4) === 'fLaC') return 'audio/flac';
  if (text(0, 4) === 'OggS') return 'audio/ogg';
  // An ID3 tag can stand before both.
  if (text(0, 3) === 'ID3') return said === 'audio/aac' ? said : 'audio/mpeg';
  // The start of a frame: eleven bits, and then the layer, which is 0 only in AAC.
  if (head[0] === 0xff && ((head[1] ?? 0) & 0xf6) === 0xf0) return 'audio/aac';
  if (head[0] === 0xff && ((head[1] ?? 0) & 0xe6) === 0xe2) return 'audio/mpeg';

  if (text(0, 5) === '%PDF-') return 'application/pdf';
  if (starts('504b0304')) return said && isZipped(said) ? said : null;
  if (starts(OLE)) {
    // With a password, a newer Office file is packed in the format of the older ones.
    if (said && isZipped(said)) throw new MediaRejection('document_locked');
    return said && OLD_OFFICE.includes(said) ? said : null;
  }

  if (text(0, 4) === 'wOF2') return 'font/woff2';
  if (text(0, 4) === 'wOFF') return 'font/woff';
  if (starts('00010000') || text(0, 4) === 'true') return 'font/ttf';
  if (text(0, 4) === 'OTTO') return 'font/otf';

  return isSvg(head.toString('utf8')) ? 'image/svg+xml' : null;
}

/** After a byte order mark, the XML declaration, comments and a document type. */
function isSvg(start: string): boolean {
  const rest = start.replace(
    /^\uFEFF?(\s+|<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE svg[^>[]*>)*/,
    '',
  );
  return /^<svg[\s>]/.test(rest);
}
