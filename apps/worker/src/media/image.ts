import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE, type MediaMimeType } from '@dsignos/contracts';
import sharp from 'sharp';
import { MediaRejection } from './rejection.js';

const THUMBNAIL_SIDE = 480;

export const THUMBNAIL_MIME_TYPE = 'image/webp';

export interface Thumbnail {
  bytes: Buffer;
  width: number;
  height: number;
}

export interface Inspection {
  width: number;
  height: number;
  durationMs: number | null;
  thumbnail: Thumbnail;
}

/** Reads the whole image, so a file that is cut off or damaged is noticed here and not on a screen. */
export async function inspectImage(file: string, mimeType: MediaMimeType): Promise<Inspection> {
  const { format, autoOrient } = await orDamaged(
    sharp(file, { limitInputPixels: false }).metadata(),
  );
  if (`image/${format}` !== mimeType) throw new MediaRejection('damaged');
  const { width, height } = autoOrient;
  // Checked before decoding: a small file can unpack to an enormous image.
  if (Math.max(width, height) > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
    throw new MediaRejection('image_dimensions');
  }
  return { width, height, durationMs: null, thumbnail: await makeThumbnail(file) };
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

function orDamaged<T>(work: Promise<T>): Promise<T> {
  return work.catch((error: unknown) => {
    throw new MediaRejection('damaged', null, { cause: error });
  });
}
