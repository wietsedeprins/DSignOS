'use client';

import type { Publication } from '@dsignos/contracts';
import { useEffect, useState } from 'react';
import { describeError, type ErrorTexts } from '../lib/errors';
import { onScreens } from '../lib/labels';

interface Props {
  publication: Publication;
  /** Something on the page was not saved yet. */
  dirty: boolean;
  onSave: () => Promise<void>;
  /** Called after saving. */
  onPublish: () => Promise<void>;
  /** Called when everything went well. */
  onDone: () => void;
  errors?: ErrorTexts;
  /** Only to make layouts from, so it is never published. */
  isTemplate?: boolean;
}

/** Saving keeps changes for later. Only publishing changes what screens show. */
export function PublishBar(props: Props) {
  const { publication, dirty, onSave, onPublish, onDone, errors, isTemplate = false } = props;
  // When saving works but publishing does not, the page still holds what it loaded before.
  const [saved, setSaved] = useState(false);
  const hasChanges = publication.hasChanges || saved;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function run(publish: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      if (dirty) {
        await onSave();
        setSaved(true);
      }
      if (publish) await onPublish();
      onDone();
    } catch (cause) {
      setError(describeError(cause, errors));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="publish">
      <p>
        {isTemplate
          ? 'Dit is een sjabloon. Schermen tonen het nooit.'
          : onScreens({ ...publication, hasChanges: hasChanges && !dirty })}
        {dirty && ' Je wijzigingen zijn nog niet opgeslagen.'}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={busy || !dirty}
          onClick={() => void run(false)}
        >
          Opslaan
        </button>
        {!isTemplate && (
          <button
            type="button"
            disabled={busy || !(dirty || hasChanges)}
            onClick={() => void run(true)}
          >
            Publiceren
          </button>
        )}
      </div>
    </div>
  );
}
