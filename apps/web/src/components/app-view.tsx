'use client';

import { type AppMoment, mountApp } from '@dsignos/app-views';
import type { App, ScreenApp } from '@dsignos/contracts';
import { useEffect, useRef } from 'react';
import { useMenuData } from './menu-data';
import { useTenant } from './tenant';

interface Props {
  app: ScreenApp;
  /** Null for an app that needs nothing from outside, or while nothing was saved yet. */
  feed: App['feed'];
  /** Shown while the app has nothing to show. */
  empty: string;
}

/** An app as screens draw it, because it is the same code. It fills the box around it. */
export function AppView({ app, feed, empty }: Props) {
  const { tenant } = useTenant();
  const box = useRef<HTMLDivElement>(null);
  const menu = useMenuData(app);
  const data = useRef<AppMoment['data']>(null);
  const timezone = tenant.defaultTimezone;
  useEffect(() => {
    data.current = menu ?? feed?.data ?? null;
  }, [menu, feed]);

  // Starting again on every render would make a ticker jump.
  const key = JSON.stringify(app);
  useEffect(() => {
    if (!box.current) return;
    const moment = () => ({ now: Date.now(), timezone, data: data.current });
    return mountApp(box.current, JSON.parse(key) as ScreenApp, { moment });
  }, [key, timezone]);
  return (
    <div className="app-view" ref={box}>
      <span className="empty">{empty}</span>
    </div>
  );
}
