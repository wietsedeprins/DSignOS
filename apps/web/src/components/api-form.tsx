'use client';

import { type ReactNode, useState } from 'react';
import { describeError, type ErrorTexts } from '../lib/errors';

interface Props {
  children: ReactNode;
  submitLabel: string;
  /** Leaves the button out, for example while nothing has changed. */
  hideSubmit?: boolean;
  onSubmit: (data: FormData) => Promise<void>;
  errors?: ErrorTexts;
}

export function ApiForm({ children, submitLabel, hideSubmit, onSubmit, errors }: Props) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(data: FormData) {
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(data);
    } catch (cause) {
      setError(describeError(cause, errors));
    } finally {
      setBusy(false);
    }
  }

  return (
    // method="post": if the script has not loaded yet, the fields must not end up in the address.
    <form
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(new FormData(event.currentTarget));
      }}
    >
      {children}
      {error && <p role="alert">{error}</p>}
      {!hideSubmit && (
        <button type="submit" disabled={busy}>
          {submitLabel}
        </button>
      )}
    </form>
  );
}

/** A text field from a submitted form. */
export function field(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === 'string' ? value : '';
}
