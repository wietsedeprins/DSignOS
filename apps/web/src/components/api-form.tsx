'use client';

import { type ReactNode, useState } from 'react';
import { describeError, type ErrorTexts } from '../lib/errors';

interface Props {
  children: ReactNode;
  submitLabel?: string;
  /** Leaves the button out, for example while nothing has changed. */
  hideSubmit?: boolean;
  /**
   * A bar with buttons above the fields, in place of the one button below them. A name and value on a
   * button end up in the data.
   */
  bar?: (busy: boolean) => ReactNode;
  onSubmit: (data: FormData) => Promise<void>;
  errors?: ErrorTexts;
}

export function ApiForm(props: Props) {
  const { children, submitLabel, hideSubmit, bar, onSubmit, errors } = props;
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
        const { submitter } = event.nativeEvent;
        void submit(new FormData(event.currentTarget, submitter));
      }}
    >
      {bar?.(busy)}
      {bar && error && <p role="alert">{error}</p>}
      {children}
      {!bar && error && <p role="alert">{error}</p>}
      {!bar && !hideSubmit && (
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
