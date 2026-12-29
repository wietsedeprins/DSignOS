import {
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_SIDE,
  type MediaMimeType,
  mediaMimeTypeSchema,
  type UploadMimeType,
} from '@dsignos/contracts';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { MediaRejection } from './rejection.js';

const THUMBNAIL_SIDE = 480;
export const THUMBNAIL_MIME_TYPE = 'image/webp';
/** A converted image is not made larger than a 4K screen. */
const CONVERTED_SIDE = 3840;
/** How large to draw something that has no size of its own. */
const DRAWN_SIDE = 2048;

export interface Thumbnail {
  bytes: Buffer;
  width: number;
  height: number;
}

export interface Inspection {
  width: number;
  height: number;
  durationMs: number | null;
  /** Null for a font. */
  thumbnail: Thumbnail | null;
}

/** Whether a screen shows this kind of image as it is. */
export const isShown = (type: UploadMimeType): type is MediaMimeType =>
  mediaMimeTypeSchema.safeParse(type).success;

/** Reads the whole image, so a file that is cut off or damaged is noticed here and not on a screen. */
export async function inspectImage(file: string, mimeType: UploadMimeType): Promise<Inspection> {
  const { format, autoOrient } = await orDamaged(
    sharp(file, { limitInputPixels: false }).metadata(),
  );
  if (`image/${format}` !== mimeType) throw new MediaRejection('damaged');
  const { width, height } = autoOrient;
  requireSize(width, height);
  return { width, height, durationMs: null, thumbnail: await makeThumbnail(file) };
}

/** Checked before decoding: a small file can unpack to an enormous image. */
function requireSize(width: number, height: number): void {
  if (Math.max(width, height) > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
    throw new MediaRejection('image_dimensions');
  }
}

export async function isAnimated(file: string): Promise<boolean> {
  const { pages = 1 } = await orDamaged(sharp(file, { limitInputPixels: false }).metadata());
  return pages > 1;
}

/** Turns a GIF, TIFF, AVIF or SVG image into WebP, with what is transparent. */
export async function convertImage(file: string, type: UploadMimeType, out: string): Promise<void> {
  // From memory a drawing has no place, so it cannot show other files of this machine.
  const input = type === 'image/svg+xml' ? await readFile(file) : file;
  const { width = 0, height = 0 } = await orDamaged(
    sharp(input, { limitInputPixels: false }).metadata(),
  );
  if (width === 0 || height === 0) throw new MediaRejection('damaged');
  // A drawing is as sharp as we ask. The usual 72 dots per inch are its own size.
  const density =
    type === 'image/svg+xml'
      ? Math.min(2_400, Math.max(72, (72 * DRAWN_SIDE) / Math.max(width, height)))
      : undefined;
  if (density === undefined) requireSize(width, height);
  const isPhoto = type === 'image/tiff' || type === 'image/avif';
  await orDamaged(
    sharp(input, { failOn: 'truncated', limitInputPixels: MAX_IMAGE_PIXELS, density })
      .autoOrient()
      .resize(CONVERTED_SIDE, CONVERTED_SIDE, { fit: 'inside', withoutEnlargement: true })
      .webp(isPhoto ? { quality: 90 } : { lossless: true })
      .toFile(out),
  );
}

/** Upright, without the metadata of the original: a photo can hold the place where it was taken. */
export async function makeThumbnail(image: string | Buffer): Promise<Thumbnail> {
  const { data, info } = await orDamaged(
    sharp(image, { failOn: 'truncated', limitInputPixels: MAX_IMAGE_PIXELS })
      .autoOrient()
      .resize(THUMBNAIL_SIDE, THUMBNAIL_SIDE, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true }),
  );
  return { bytes: data, width: info.width, height: info.height };
}

export function orDamaged<T>(work: Promise<T>): Promise<T> {
  return work.catch((error: unknown) => {
    throw new MediaRejection('damaged', null, { cause: error });
  });
}
