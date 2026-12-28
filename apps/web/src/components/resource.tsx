'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { ApiError } from '../lib/api';
import { describeError, type ErrorTexts } from '../lib/errors';

type State<T> =
  { status: 'loading' } | { status: 'failed'; error: unknown } | { status: 'ready'; data: T };

export type Resource<T> = State<T> & { reload: () => void };

/**
 * Loads data for a screen. `load` must keep its identity between renders (useCallback). Without a
 * session the user goes to the login page.
 */
export function useResource<T>(load: () => Promise<T>): Resource<T> {
  const router = useRouter();
  const [state, setState] = useState<State<T>>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    load().then(
      (data) => {
        if (current) setState({ status: 'ready', data });
      },
      (error: unknown) => {
        if (!current) return;
        if (error instanceof ApiError && error.status === 401) router.replace('/login');
        else setState({ status: 'failed', error });
      },
    );
    return () => {
      current = false;
    };
  }, [load, version, router]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { ...state, reload };
}

interface Props<T> {
  resource: Resource<T>;
  children: (data: T) => ReactNode;
  errors?: ErrorTexts;
}

export function Loaded<T>({ resource, children, errors }: Props<T>) {
  if (resource.status === 'loading') return <p>Laden…</p>;
  if (resource.status === 'failed') {
    return <p role="alert">{describeError(resource.error, errors)}</p>;
  }
  return children(resource.data);
}
