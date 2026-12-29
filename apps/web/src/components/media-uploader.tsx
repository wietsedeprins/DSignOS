'use client';

import { acceptOf, type MediaKind, STORAGE_FULL } from '@dsignos/contracts';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/api';
import { describeError } from '../lib/errors';
import { problemWith, uploadMedia } from '../lib/upload';
import { useTenant } from './tenant';

interface Upload {
  key: number;
  file: File;
  controller: AbortController;
  state: 'waiting' | 'sending' | 'failed' | 'refused';
  /** From 0 to 1. */
  progress: number;
  message?: string;
}

const SCREEN_KINDS: readonly MediaKind[] = ['image', 'video', 'audio', 'document'];

let lastKey = 0;

function newUpload(file: File, kinds: readonly MediaKind[]): Upload {
  const problem = problemWith(file, kinds);
  return {
    key: ++lastKey,
    file,
    controller: new AbortController(),
    progress: 0,
    ...(problem ? { state: 'refused', message: problem } : { state: 'waiting' }),
  };
}

interface Props {
  /** Runs after each file. */
  onUploaded: () => void;
  folderId?: string | null;
  /** Everything for a screen, or fonts. */
  kinds?: readonly MediaKind[];
}

/** Sends the chosen files one after the other. */
export function MediaUploader({ onUploaded, folderId = null, kinds = SCREEN_KINDS }: Props) {
  const { tenant } = useTenant();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [dragging, setDragging] = useState(false);
  /** Settles when every upload so far is done, which is when the next one may start. */
  const queue = useRef(Promise.resolve());

  const change = (key: number, changes: Partial<Upload>) =>
    setUploads((all) => all.map((item) => (item.key === key ? { ...item, ...changes } : item)));
  const remove = (key: number) => setUploads((all) => all.filter((item) => item.key !== key));

  const busy = uploads.some(({ state }) => state === 'waiting' || state === 'sending');

  function add(files: File[]) {
    const added = files.map((file) => newUpload(file, kinds));
    setUploads((all) => [...all, ...added]);
    for (const upload of added) {
      if (upload.state === 'waiting')
        queue.current = queue.current.then(() => send(upload, folderId));
    }
  }

  /** Never fails: the outcome is shown with the file. */
  async function send({ key, file, controller: { signal } }: Upload, folder: string | null) {
    if (signal.aborted) return;
    change(key, { state: 'sending' });
    try {
      const place = { tenantId: tenant.id, folderId: folder };
      await uploadMedia(file, place, (progress) => change(key, { progress }), signal);
      remove(key);
      onUploaded();
    } catch (cause) {
      if (signal.aborted) return;
      const full = cause instanceof ApiError && cause.code === STORAGE_FULL;
      const message = describeError(cause, {
        0: 'De upload is onderbroken. Probeer het opnieuw.',
        409: full
          ? 'Er is niet genoeg opslag meer voor dit bestand. Verwijder media die je niet meer gebruikt.'
          : 'Het bestand is niet volledig aangekomen. Probeer het opnieuw.',
      });
      change(key, { state: 'failed', message });
    }
  }

  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  return (
    <section aria-label="Uploaden">
      <label
        className="drop"
        data-active={dragging}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          add([...event.dataTransfer.files]);
        }}
      >
        <span>
          <strong>Kies bestanden</strong> of sleep ze hierheen
        </span>
        <small>
          {kinds.includes('font')
            ? 'ttf, otf, woff of woff2, tot 5 MB. Controleer of je licentie gebruik op schermen toelaat.'
            : 'Afbeeldingen tot 25 MB, video’s tot 1 GB, muziek tot 200 MB, en pdf, Word, Excel of PowerPoint tot 50 MB en 50 pagina’s. Wat een scherm niet kan tonen, wordt omgezet.'}
        </small>
        <input
          type="file"
          multiple
          accept={acceptOf(kinds)}
          onChange={(event) => {
            add([...(event.target.files ?? [])]);
            // Otherwise choosing the same file again does nothing.
            event.target.value = '';
          }}
        />
      </label>
      {uploads.length > 0 && (
        <ul className="uploads" aria-label="Uploads">
          {uploads.map((upload) => (
            <li key={upload.key}>
              <span className="file">{upload.file.name}</span>
              {upload.state === 'waiting' && <small>Wacht op zijn beurt</small>}
              {upload.state === 'sending' && (
                <progress value={upload.progress} aria-label={`Upload van ${upload.file.name}`} />
              )}
              {upload.message && <p role="alert">{upload.message}</p>}
              {upload.state === 'failed' && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    remove(upload.key);
                    add([upload.file]);
                  }}
                >
                  Opnieuw proberen
                </button>
              )}
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  upload.controller.abort();
                  remove(upload.key);
                }}
              >
                {upload.state === 'waiting' || upload.state === 'sending' ? 'Annuleren' : 'Sluiten'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
