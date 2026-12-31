'use client';

import { useState } from 'react';
import { describeError, type ErrorTexts } from '../lib/errors';
import { failedTitle, notifyDone, notifyFailed } from '../lib/notices';

interface Props {
  label: string;
  question: string;
  confirmLabel: string;
  /** What the card in the corner says when it worked. */
  done: string;
  /** What it was about, such as the name of a screen. */
  about?: string;
  /** Gives false when it did not work and it has said so itself. */
  onConfirm: () => Promise<unknown>;
  errors?: ErrorTexts;
  /** For something that destroys nothing, but still deserves a second thought. */
  harmless?: boolean;
}

/** A button for something that cannot be undone: it asks once more before it acts. */
export function ConfirmButton({
  label,
  question,
  confirmLabel,
  done,
  about,
  onConfirm,
  errors,
  harmless,
}: Props) {
  const look = harmless ? 'secondary' : 'danger';
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  if (!asking) {
    return (
      <button type="button" className={look} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }

  async function confirm() {
    setBusy(true);
    setError(undefined);
    try {
      const result = await onConfirm();
      if (result !== false) notifyDone(done, about);
      setAsking(false);
    } catch (cause) {
      const text = describeError(cause, errors);
      setError(text);
      notifyFailed(failedTitle(done), text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="group" aria-label={question} className="confirm">
      <p>{question}</p>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className={look} disabled={busy} onClick={() => void confirm()}>
          {confirmLabel}
        </button>
        <button
          type="button"
          className="secondary"
          autoFocus
          disabled={busy}
          onClick={() => {
            setAsking(false);
            setError(undefined);
          }}
        >
          Annuleren
        </button>
      </div>
    </div>
  );
}
