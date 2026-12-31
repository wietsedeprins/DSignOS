'use client';

import { currentUserSchema, MFA_REQUIRED } from '@dsignos/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiForm, field } from '../../components/api-form';
import { useState } from 'react';
import { CodeField } from '../../components/second-step';
import { ApiError, callApi } from '../../lib/api';

/** Somebody new who belongs to one organisation does not have to look for it. */
async function firstPage(): Promise<string> {
  const { tenants } = currentUserSchema.parse(await callApi('/auth/me'));
  const [only, another] = tenants;
  return only && !another ? `/klanten/${only.id}` : '/';
}

export default function LoginPage() {
  const router = useRouter();
  /** The API asks for a code only after the right password. */
  const [needsCode, setNeedsCode] = useState(false);
  return (
    <main>
      <h1>Inloggen</h1>
      <ApiForm
        done={null}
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
          const isNew = new URLSearchParams(window.location.search).has('welkom');
          router.push(isNew ? await firstPage() : '/');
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
