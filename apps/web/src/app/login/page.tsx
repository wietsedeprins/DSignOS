'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiForm, field } from '../../components/api-form';
import { callApi } from '../../lib/api';

export default function LoginPage() {
  const router = useRouter();
  return (
    <main>
      <h1>Inloggen</h1>
      <ApiForm
        submitLabel="Inloggen"
        errors={{ 401: 'E-mailadres of wachtwoord klopt niet.' }}
        onSubmit={async (data) => {
          await callApi('/auth/login', 'POST', {
            email: field(data, 'email'),
            password: field(data, 'password'),
          });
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
      </ApiForm>
      <p>
        <Link href="/wachtwoord-vergeten">Wachtwoord vergeten?</Link>
      </p>
    </main>
  );
}
