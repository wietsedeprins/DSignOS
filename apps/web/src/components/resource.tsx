'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { ApiError } from '../lib/api';
import { describeError, type ErrorTexts } from '../lib/errors';

type State<T> =
  { status: 'loading' } | { status: 'failed'; error: unknown } | { status: 'ready'; data: T };

export type Resource<T> = State<T> & { reload: () => void };

interface Options<T> {
  /**
   * Also loads again in the background this often, while the page is visible. A function decides
   * from the data whether that is needed: give undefined to stop.
   */
  pollMs?: number | ((data: T) => number | undefined);
}

/**
 * Loads data for a screen. `load` must keep its identity between renders (useCallback). Without a
 * session the user goes to the login page.
 */
export function useResource<T>(load: () => Promise<T>, options: Options<T> = {}): Resource<T> {
  const router = useRouter();
  const [state, setState] = useState<State<T>>({ status: 'loading' });
  const [version, setVersion] = useState(0);
  const ready = state.status === 'ready' ? state : undefined;
  const pollMs =
    typeof options.pollMs === 'function' ? ready && options.pollMs(ready.data) : options.pollMs;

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

  useEffect(() => {
    if (pollMs === undefined) return;
    let current = true;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      load().then(
        (data) => {
          if (current) setState({ status: 'ready', data });
        },
        (error: unknown) => {
          // Keeps what is on the screen: the next attempt may work again.
          if (current && error instanceof ApiError && error.status === 401) {
            router.replace('/login');
          }
        },
      );
    }, pollMs);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [load, pollMs, router]);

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
