'use client';

import { type AppMoment, mountApp, mountBrowse, type Picture } from '@dsignos/app-views';
import {
  type App,
  type BrowseApp,
  type DrawnApp,
  isDrawn,
  type ScreenApp,
} from '@dsignos/contracts';
import { useEffect, useRef } from 'react';
import { APP_LABELS } from '../lib/labels';
import { useMenuData } from './menu-data';
import { useTenant } from './tenant';

interface Props {
  app: ScreenApp;
  /** Null for an app that needs nothing from outside, or while nothing was saved yet. */
  feed: App['feed'];
  /** Shown while the app has nothing to show. */
  empty: string;
}

/** An app. It fills the box around it. What comes from outside is only named here. */
export function AppView({ app, ...rest }: Props) {
  if (isDrawn(app)) return <DrawnView app={app} {...rest} />;
  if (app.type === 'catalog') return <BrowseView app={app} pictures={[]} empty={rest.empty} />;
  const about = aboutOf(app);
  return (
    <div className="app-view live-card">
      <strong>{APP_LABELS[app.type]}</strong>
      {about && <span>{about}</span>}
    </div>
  );
}

/** Which one it is, in a few words. */
function aboutOf(app: Exclude<ScreenApp, DrawnApp | { type: 'catalog' }>): string {
  switch (app.type) {
    case 'camera':
      return app.settings.device;
    case 'music': {
      const { length } = app.settings.mediaIds;
      return length === 1 ? '1 nummer' : `${length} nummers`;
    }
    case 'album': {
      const { length } = app.settings.mediaIds;
      return length === 1 ? '1 afbeelding' : `${length} afbeeldingen`;
    }
    default:
      return URL.parse(app.settings.url)?.hostname ?? '';
  }
}

/** As screens draw it, because it is the same code. */
function DrawnView({ app, feed, empty }: Props & { app: DrawnApp }) {
  const { tenant } = useTenant();
  const box = useRef<HTMLDivElement>(null);
  const { data: menu } = useMenuData(app);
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
    return mountApp(box.current, JSON.parse(key) as DrawnApp, { moment });
  }, [key, timezone]);
  return (
    <div className="app-view" ref={box}>
      <span className="empty">{empty}</span>
    </div>
  );
}

interface BrowseProps {
  app: BrowseApp;
  /** Of an album. A catalogue finds its own photos. */
  pictures: Picture[];
  empty: string;
}

/** Something to leaf through, which works here like on the screen itself. */
export function BrowseView({ app, pictures, empty }: BrowseProps) {
  const { tenant } = useTenant();
  const box = useRef<HTMLDivElement>(null);
  const { data, photos } = useMenuData(app);
  const timezone = tenant.defaultTimezone;
  const key = JSON.stringify([app, [...pictures, ...photos], data]);
  useEffect(() => {
    if (!box.current) return;
    const [app, pictures, data] = JSON.parse(key) as [BrowseApp, Picture[], AppMoment['data']];
    const moment = () => ({ now: Date.now(), timezone, data });
    return mountBrowse(box.current, app, { moment, pictures }).remove;
  }, [key, timezone]);
  return (
    <div className="app-view" ref={box}>
      <span className="empty">{empty}</span>
    </div>
  );
}
