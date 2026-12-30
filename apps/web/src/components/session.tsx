'use client';

import { type CurrentUser, currentUserSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, type ReactNode, useContext } from 'react';
import { callApi } from '../lib/api';
import { Frame } from './frame';
import { Loaded, useResource } from './resource';

interface Session {
  me: CurrentUser;
  /** Call this after a change to the user's own role or memberships. */
  reload: () => void;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession needs a SessionShell around it');
  return session;
}

const loadMe = async () => currentUserSchema.parse(await callApi('/auth/me'));

/** The frame around every screen that needs a login. */
export function SessionShell({ children }: { children: ReactNode }) {
  const resource = useResource(loadMe);
  const pathname = usePathname();
  return (
    <Loaded resource={resource}>
      {(me) => (
        <SessionContext value={{ me, reload: resource.reload }}>
          <Frame me={me}>
            {me.mfa.required && !me.mfa.verified && pathname !== '/account' ? (
              <SecondStepNeeded />
            ) : (
              children
            )}
          </Frame>
        </SessionContext>
      )}
    </Loaded>
  );
}

/** The API refuses staff until then, so every other screen would only show errors. */
function SecondStepNeeded() {
  return (
    <>
      <h1>Stel eerst tweestapsverificatie in</h1>
      <p>Medewerkers van DSignOS loggen in met hun wachtwoord en een code van hun telefoon.</p>
      <Link href="/account" className="button">
        Nu instellen
      </Link>
    </>
  );
}
