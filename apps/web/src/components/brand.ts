'use client';

import { loadFont } from '@dsignos/app-views';
import { type Brand, brandSchema } from '@dsignos/contracts';
import { useCallback, useEffect } from 'react';
import { callApi } from '../lib/api';
import { type Resource, useResource } from './resource';
import { useTenant } from './tenant';

/** The house style. Its uploaded fonts are known to the page from then on. */
export function useBrand(): Resource<Brand> {
  const { tenant } = useTenant();
  const brand = useResource(
    useCallback(
      async () => brandSchema.parse(await callApi('/brand', 'GET', undefined, tenant.id)),
      [tenant.id],
    ),
  );
  const fonts = brand.status === 'ready' ? brand.data.fonts : undefined;
  useEffect(() => {
    for (const { id, url } of fonts ?? []) void loadFont(id, url);
  }, [fonts]);
  return brand;
}
