import {
  MAX_MEDIA_BYTES,
  mediaKindOf,
  mediaMimeTypeSchema,
  type MediaUpload,
  mediaUploadSchema,
} from '@dsignos/contracts';
import { callApi } from './api';

/** What is wrong with a file before it is sent, in Dutch. The worker checks the contents later. */
export function problemWith(file: Pick<File, 'type' | 'size'>): string | null {
  const type = mediaMimeTypeSchema.safeParse(file.type);
  if (!type.success) return 'Alleen JPEG, PNG, WebP en MP4 kunnen op een scherm.';
  if (file.size === 0) return 'Dit bestand is leeg.';
  if (file.size > MAX_MEDIA_BYTES[mediaKindOf(type.data)]) {
    return 'Te groot: een afbeelding mag 25 MB zijn en een video 1 GB.';
  }
  return null;
}

/** "menu herfst.final.jpg" becomes "menu herfst.final". */
export function nameOf(fileName: string): string {
  return (
    fileName
      .replace(/\.[^.]*$/, '')
      .trim()
      .slice(0, 120) || 'Zonder naam'
  );
}

/** Sends a file straight to storage and hands it over for checking. `onProgress` gets 0 to 1. */
export async function uploadMedia(
  file: File,
  tenantId: string,
  onProgress: (part: number) => void,
  signal: AbortSignal,
): Promise<void> {
  const body = { name: nameOf(file.name), mimeType: file.type, sizeBytes: file.size };
  const { media, upload } = mediaUploadSchema.parse(
    await callApi('/media', 'POST', body, tenantId),
  );
  try {
    await send(file, upload, onProgress, signal);
    await callApi(`/media/${media.id}/complete`, 'POST', undefined, tenantId);
  } catch (error) {
    // Best effort: what stays behind is cleaned up after a day.
    callApi(`/media/${media.id}`, 'DELETE', undefined, tenantId).catch(() => undefined);
    throw error;
  }
}

/** With XMLHttpRequest, because fetch does not tell how much has been sent. */
function send(
  file: File,
  { url, method, headers }: MediaUpload['upload'],
  onProgress: (part: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    request.upload.onprogress = ({ loaded, total }) => onProgress(total === 0 ? 0 : loaded / total);
    request.onload = () => {
      if (request.status === 200) resolve();
      else reject(new Error(`Storage answered ${request.status}`));
    };
    request.onerror = () => reject(new Error('The connection was lost'));
    request.onabort = () => reject(new Error('Cancelled'));
    signal.addEventListener('abort', () => request.abort(), { once: true });
    request.open(method, url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.send(file);
  });
}
