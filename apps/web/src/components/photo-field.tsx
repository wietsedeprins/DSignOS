'use client';

import {
  acceptOf,
  type Media,
  type MediaKind,
  mediaSchema,
  STORAGE_FULL,
} from '@dsignos/contracts';
import { useEffect, useState } from 'react';
import { ApiError, callApi } from '../lib/api';
import { describeError } from '../lib/errors';
import { REJECTION_TEXTS } from '../lib/labels';
import { problemWith, uploadMedia } from '../lib/upload';
import { MediaThumbnail } from './media-thumbnail';
import { useTenant } from './tenant';

const KINDS: readonly MediaKind[] = ['image', 'video'];
const CHECK_MS = 1_500;

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    setTimeout(resolve, ms);
    signal.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true });
  });

/** Uploads one photo or video, and gives it back as soon as a screen can show it. */
export function PhotoField({
  value,
  onChange,
}: {
  value: Media | null;
  onChange: (media: Media) => void;
}) {
  const { tenant } = useTenant();
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState<string>();
  const [controller, setController] = useState<AbortController>();
  useEffect(() => () => controller?.abort(), [controller]);

  async function add(file: File) {
    const problem = problemWith(file, KINDS);
    setError(problem ?? undefined);
    if (problem) return;
    const own = new AbortController();
    setController(own);
    setProgress(0);
    try {
      const place = { tenantId: tenant.id, folderId: null };
      let id = await uploadMedia(file, place, setProgress, own.signal);
      for (;;) {
        const media = mediaSchema.parse(await callApi(`/media/${id}`, 'GET', undefined, tenant.id));
        if (media.status === 'ready') {
          onChange(media);
          break;
        }
        if (media.rejectionReason === 'duplicate' && media.duplicateOfId) {
          // The same file was uploaded before, so that one will do.
          id = media.duplicateOfId;
          continue;
        }
        if (media.status === 'rejected' || media.status === 'failed') {
          setError(
            media.rejectionReason
              ? REJECTION_TEXTS[media.rejectionReason]
              : 'Het bestand kon niet worden verwerkt. Probeer het opnieuw.',
          );
          break;
        }
        await wait(CHECK_MS, own.signal);
      }
    } catch (cause) {
      if (own.signal.aborted) return;
      const full = cause instanceof ApiError && cause.code === STORAGE_FULL;
      setError(
        describeError(cause, {
          0: 'De upload is onderbroken. Probeer het opnieuw.',
          409: full
            ? 'Er is niet genoeg opslag meer voor dit bestand.'
            : 'Het bestand is niet volledig aangekomen. Probeer het opnieuw.',
        }),
      );
    }
    setProgress(undefined);
  }

  const busy = progress !== undefined;
  return (
    <div className="photo-field">
      {value && <MediaThumbnail media={value} />}
      <label className="drop">
        <span>
          <strong>{value ? 'Andere foto of video kiezen' : 'Kies een foto of video'}</strong>
        </span>
        <small>Een foto tot 25 MB of een video tot 1 GB.</small>
        <input
          type="file"
          accept={acceptOf(KINDS)}
          disabled={busy}
          onChange={({ target }) => {
            const file = target.files?.[0];
            if (file) void add(file);
            // Otherwise choosing the same file again does nothing.
            target.value = '';
          }}
        />
      </label>
      {busy && progress < 1 && <progress value={progress} aria-label="Upload" />}
      {busy && progress >= 1 && (
        <p role="status">We kijken het bestand na. Een video kan enkele minuten duren…</p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
