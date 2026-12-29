'use client';

import { MFA_REQUIRED } from '@dsignos/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiForm, field } from '../../components/api-form';
import { useState } from 'react';
import { CodeField } from '../../components/second-step';
import { ApiError, callApi } from '../../lib/api';

export default function LoginPage() {
  const router = useRouter();
  /** The API asks for a code only after the right password. */
  const [needsCode, setNeedsCode] = useState(false);
  return (
    <main>
      <h1>Inloggen</h1>
      <ApiForm
        submitLabel="Inloggen"
        errors={{
          401: needsCode
            ? 'De code klopt niet, of is al gebruikt. Wacht op de volgende code.'
            : 'E-mailadres of wachtwoord klopt niet.',
        }}
        onSubmit={async (data) => {
          try {
            await callApi('/auth/login', 'POST', {
              email: field(data, 'email'),
              password: field(data, 'password'),
              ...(needsCode && { code: field(data, 'code') }),
            });
          } catch (cause) {
            if (!(cause instanceof ApiError) || cause.code !== MFA_REQUIRED) throw cause;
            setNeedsCode(true);
            return;
          }
          router.push('/');
        }}
      >
        <label>
          E-mailadres
          <input name="email" type="email" autoComplete="username" required />
        </label>
        <label>
          Wachtwoord
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {needsCode && <CodeField autoFocus />}
      </ApiForm>
      <p>
        <Link href="/wachtwoord-vergeten">Wachtwoord vergeten?</Link>
      </p>
    </main>
  );
}
