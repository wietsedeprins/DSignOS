'use client';

import { useState } from 'react';
import { ApiForm, field } from './api-form';

interface Props {
  done: string;
  about: string;
  onReject: (reason: string) => Promise<void>;
}

/** Asks why, so that the person who made it knows what to change. */
export function RejectButton({ done, about, onReject }: Props) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="danger" onClick={() => setAsking(true)}>
        Afwijzen
      </button>
    );
  }
  return (
    <ApiForm
      done={done}
      about={about}
      submitLabel="Afwijzen met deze reden"
      onSubmit={async (data) => {
        await onReject(field(data, 'reason'));
        setAsking(false);
      }}
    >
      <label>
        Waarom?
        <input name="reason" maxLength={500} required autoFocus />
      </label>
      <button type="button" className="secondary" onClick={() => setAsking(false)}>
        Annuleren
      </button>
    </ApiForm>
  );
}
