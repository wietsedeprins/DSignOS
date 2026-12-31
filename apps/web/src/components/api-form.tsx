'use client';

import { type ReactNode, useState } from 'react';
import { describeError, type ErrorTexts, InputProblem, type ProblemField } from '../lib/errors';
import { failedTitle, notifyDone, notifyFailed } from '../lib/notices';

interface Props {
  children: ReactNode;
  /**
   * What the card in the corner says when it worked. Null when the page itself becomes something else
   * and says enough. Then an error is only shown in the form.
   */
  done: string | null | ((data: FormData) => string);
  /** What it was about, such as the name of a screen. */
  about?: string | ((data: FormData) => string);
  submitLabel?: string;
  /** Leaves the button out, for example while nothing has changed. */
  hideSubmit?: boolean;
  /**
   * A bar with buttons above the fields, in place of the one button below them. A name and value on a
   * button end up in the data.
   */
  bar?: (busy: boolean) => ReactNode;
  /** Throws a `InputProblem` when something is filled in wrong. Gives false when nothing was done yet. */
  onSubmit: (data: FormData) => Promise<unknown>;
  errors?: ErrorTexts;
}

export function ApiForm(props: Props) {
  const { children, done, about, submitLabel, hideSubmit, bar, onSubmit, errors } = props;
  const [error, setError] = useState<string>();
  const [wrong, setWrong] = useState<ProblemField>();
  const [busy, setBusy] = useState(false);

  function clear() {
    setError(undefined);
    setWrong(undefined);
  }

  async function submit(form: HTMLFormElement, data: FormData) {
    const title = typeof done === 'function' ? done(data) : done;
    setBusy(true);
    clear();
    try {
      const result = await onSubmit(data);
      if (title !== null && result !== false) {
        notifyDone(title, typeof about === 'function' ? about(data) : about);
      }
    } catch (cause) {
      const text = describeError(cause, errors);
      const field = cause instanceof InputProblem ? cause.field : undefined;
      setError(text);
      setWrong(field);
      if (title !== null) {
        const place = field && form.querySelector(`[data-field="${field}"]`);
        notifyFailed(failedTitle(title), text, place ?? undefined);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    // method="post": if the script has not loaded yet, the fields must not end up in the address.
    <form
      method="post"
      data-wrong={wrong}
      onChange={clear}
      onSubmit={(event) => {
        event.preventDefault();
        const { submitter } = event.nativeEvent;
        void submit(event.currentTarget, new FormData(event.currentTarget, submitter));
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
