'use client';

import { PASSWORD_MIN_LENGTH } from '@dsignos/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { ApiForm, field } from '../../components/api-form';
import { callApi } from '../../lib/api';

export default function ChoosePasswordPage() {
  /** Where to go after choosing it. A new account goes on to its organisation. */
  const [next, setNext] = useState<string>();
  return (
    <main>
      <h1>Kies je wachtwoord</h1>
      {next ? (
        <p role="status">
          Je wachtwoord is ingesteld. <Link href={next}>Log nu in</Link>.
        </p>
      ) : (
        <ApiForm
          done={null}
          submitLabel="Wachtwoord opslaan"
          errors={{ 400: 'Deze link werkt niet meer. Vraag een nieuwe link aan.' }}
          onSubmit={async (data) => {
            await callApi('/auth/password-reset/confirm', 'POST', {
              // The emailed link holds the token after #, which browsers keep to themselves.
              token: window.location.hash.slice(1),
              password: field(data, 'password'),
            });
            const isNew = new URLSearchParams(window.location.search).has('welkom');
            setNext(isNew ? '/login?welkom' : '/login');
          }}
        >
          <label>
            Nieuw wachtwoord (minstens {PASSWORD_MIN_LENGTH} tekens)
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={128}
              required
            />
          </label>
        </ApiForm>
      )}
      <p>
        <Link href="/wachtwoord-vergeten">Nieuwe link aanvragen</Link>
      </p>
    </main>
  );
}
