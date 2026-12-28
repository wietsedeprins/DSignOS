'use client';

import { type ReactNode, useState } from 'react';
import { ApiError } from '../lib/api';

interface Props {
  children: ReactNode;
  submitLabel: string;
  onSubmit: (data: FormData) => Promise<void>;
  /** Dutch text per HTTP status. The API itself answers in English. */
  errors?: Record<number, string>;
}

export function ApiForm({ children, submitLabel, onSubmit, errors = {} }: Props) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(data: FormData) {
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(data);
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : 0;
      setError(
        errors[status] ??
          (status === 429
            ? 'Te veel pogingen. Probeer het later opnieuw.'
            : 'Er ging iets mis. Probeer het opnieuw.'),
      );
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
      <button type="submit" disabled={busy}>
        {submitLabel}
      </button>
    </form>
  );
}

/** A text field from a submitted form. */
export function field(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === 'string' ? value : '';
}
