'use client';

import { type CurrentUser, currentUserSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiError, callApi } from '../lib/api';
import { ROLE_LABELS } from '../lib/labels';

type State =
  | { kind: 'loading' }
  | { kind: 'guest' }
  | { kind: 'failed' }
  | { kind: 'user'; data: CurrentUser };

export function AccountPanel() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    callApi('/auth/me')
      .then((body) => setState({ kind: 'user', data: currentUserSchema.parse(body) }))
      .catch((error: unknown) =>
        setState({ kind: error instanceof ApiError && error.status === 401 ? 'guest' : 'failed' }),
      );
  }, []);

  if (state.kind === 'loading') return <p>Laden…</p>;
  if (state.kind === 'failed') return <p role="alert">Je account kon niet geladen worden.</p>;
  if (state.kind === 'guest') return <Link href="/login">Inloggen</Link>;

  const { user, tenants } = state.data;
  return (
    <section>
      <p>
        Ingelogd als {user.displayName} ({user.email}) · <Link href="/account">Mijn account</Link>
      </p>
      {user.platformRole !== 'user' && (
        <p>
          <Link href="/klanten">Klanten van DSignOS</Link>
        </p>
      )}
      <h2>Je organisaties</h2>
      {tenants.length === 0 && <p>Je hoort nog bij geen organisatie.</p>}
      <ul>
        {tenants.map((tenant) => (
          <li key={tenant.id}>
            <Link href={`/klanten/${tenant.id}`}>{tenant.name}</Link> ({ROLE_LABELS[tenant.role]})
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => {
          callApi('/auth/logout', 'POST')
            .then(() => setState({ kind: 'guest' }))
            .catch(() => setState({ kind: 'failed' }));
        }}
      >
        Uitloggen
      </button>
    </section>
  );
}
