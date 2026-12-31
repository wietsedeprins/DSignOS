'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ApiForm, field } from '../../components/api-form';
import { callApi } from '../../lib/api';

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  return (
    <main>
      <h1>Wachtwoord vergeten</h1>
      {sent ? (
        <p role="status">
          Als er een account bestaat met dit adres, krijg je zo een e-mail met een link.
        </p>
      ) : (
        <ApiForm
          done={null}
          submitLabel="Stuur mij een link"
          onSubmit={async (data) => {
            await callApi('/auth/password-reset', 'POST', { email: field(data, 'email') });
            setSent(true);
          }}
        >
          <label>
            E-mailadres
            <input name="email" type="email" autoComplete="username" required />
          </label>
        </ApiForm>
      )}
      <p>
        <Link href="/login">Terug naar inloggen</Link>
      </p>
    </main>
  );
}
