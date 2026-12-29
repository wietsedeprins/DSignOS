import {
  type Catalog,
  catalogSchema,
  type MenuData,
  menuOf,
  type ScreenApp,
} from '@dsignos/contracts';
import { useEffect, useMemo, useState } from 'react';
import { callApi } from '../lib/api';
import { useTenant } from './tenant';

export const fetchCatalog = async (tenantId: string): Promise<Catalog> =>
  catalogSchema.parse(await callApi('/catalog', 'GET', undefined, tenantId));

/** A page can show many menus at once, which then share one request. */
const SHARE_MS = 5_000;
const shared = new Map<string, { at: number; catalog: Promise<Catalog> }>();

function sharedCatalog(tenantId: string): Promise<Catalog> {
  const known = shared.get(tenantId);
  if (known && performance.now() - known.at < SHARE_MS) return known.catalog;
  const catalog = fetchCatalog(tenantId);
  shared.set(tenantId, { at: performance.now(), catalog });
  return catalog;
}

/** What a menu shows, or null for another app and until it is loaded. */
export function useMenuData(app: ScreenApp): MenuData | null {
  const { tenant } = useTenant();
  const isMenu = app.type === 'menu';
  const [catalog, setCatalog] = useState<Catalog>();
  useEffect(() => {
    if (!isMenu) return;
    let current = true;
    sharedCatalog(tenant.id).then(
      (loaded) => {
        if (current) setCatalog(loaded);
      },
      // The preview stays empty. The page itself says what is wrong.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [isMenu, tenant.id]);
  const ids = isMenu ? app.settings.categoryIds.join() : '';
  return useMemo(() => (catalog && ids ? menuOf(catalog, ids.split(',')) : null), [catalog, ids]);
}
