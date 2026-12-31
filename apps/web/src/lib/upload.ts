import {
  MAX_MEDIA_BYTES,
  type MediaKind,
  mediaKindOf,
  type MediaUpload,
  mediaUploadSchema,
  uploadTypeOf,
} from '@dsignos/contracts';
import { callApi } from './api';

/** What is wrong with a file before it is sent, in Dutch. The worker checks the contents later. */
export function problemWith(
  file: Pick<File, 'name' | 'size'>,
  kinds: readonly MediaKind[],
): string | null {
  const type = uploadTypeOf(file.name);
  if (!type || !kinds.includes(mediaKindOf(type))) {
    if (kinds.includes('font'))
      return 'Kies een lettertype: een ttf-, otf-, woff- of woff2-bestand.';
    return /\.hei[cf]$/i.test(file.name)
      ? 'HEIC-foto’s van een iPhone kan DSignOS niet lezen. Bewaar de foto als JPEG.'
      : 'Dit soort bestand kan niet op een scherm.';
  }
  if (file.size === 0) return 'Dit bestand is leeg.';
  if (file.size > MAX_MEDIA_BYTES[mediaKindOf(type)]) {
    return kinds.includes('font')
      ? 'Te groot: een lettertype mag 5 MB zijn.'
      : 'Te groot: een afbeelding mag 25 MB zijn, een document 50 MB, muziek 200 MB en een video 1 GB.';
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

/**
 * Sends a file straight to storage and hands it over for checking. `onProgress` gets 0 to 1. Returns
 * the id of the media.
 */
export async function uploadMedia(
  file: File,
  { tenantId, folderId }: { tenantId: string; folderId: string | null },
  onProgress: (part: number) => void,
  signal: AbortSignal,
): Promise<string> {
  const [name, mimeType] = [nameOf(file.name), uploadTypeOf(file.name)];
  const body = { name, mimeType, sizeBytes: file.size, folderId };
  const { media, upload } = mediaUploadSchema.parse(
    await callApi('/media', 'POST', body, tenantId),
  );
  try {
    await send(file, upload, onProgress, signal);
    await callApi(`/media/${media.id}/complete`, 'POST', undefined, tenantId);
    return media.id;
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
