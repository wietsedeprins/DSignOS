import {
  appSchema,
  layoutSchema,
  locationSchema,
  mediaSchema,
  pageSchema,
  type Permission,
  playerSchema,
  playlistSchema,
  scheduleSchema,
} from '@dsignos/contracts';
import { fetchCatalog } from '../components/menu-data';
import { callApi, fetchAll } from './api';
import { byName } from './labels';

export interface Found {
  id: string;
  name: string;
  /** After the address of the customer. */
  path: string;
}

export interface FoundGroup {
  label: string;
  items: Found[];
}

/** Without capitals and accents, so that "cafe" finds "Café". */
const plain = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('nl-BE');

/** Whether every word is somewhere in the name. */
export const matches = (name: string, wanted: string): boolean => {
  const text = plain(name);
  return plain(wanted)
    .split(/\s+/)
    .every((word) => text.includes(word));
};

/** Of media only the first ones, because there can be thousands. The library has all of them. */
export const MAX_MEDIA = 50;

const mediaPage = pageSchema(mediaSchema);

/** Everything with these words in its name, as far as this user may see it. */
export async function searchTenant(
  tenantId: string,
  wanted: string,
  can: (permission: Permission) => boolean,
): Promise<FoundGroup[]> {
  const list = async (
    label: string,
    permission: Permission,
    path: string,
    load: () => Promise<{ id: string; name: string }[]>,
  ): Promise<FoundGroup> => {
    const all = can(permission) ? await load() : [];
    const items = all
      .filter(({ name }) => matches(name, wanted))
      .map(({ id, name }) => ({ id, name, path: `${path}/${id}` }));
    return { label, items: byName(items, ({ name }) => name) };
  };
  const all = <T extends { id: string; name: string }>(
    path: string,
    schema: Parameters<typeof fetchAll<T>>[1],
  ) => fetchAll(path, schema, tenantId);

  const groups = await Promise.all([
    list('Players', 'players:read', '/players', () => all('/players', pageSchema(playerSchema))),
    list('Locaties', 'locations:read', '/locaties', () =>
      all('/locations', pageSchema(locationSchema)),
    ),
    can('media:read') ? searchMedia(tenantId, wanted) : { label: 'Media', items: [] },
    list('Afspeellijsten', 'content:read', '/afspeellijsten', () =>
      all('/playlists', pageSchema(playlistSchema)),
    ),
    list('Schermindelingen', 'content:read', '/schermindelingen', () =>
      all('/layouts', pageSchema(layoutSchema)),
    ),
    list('Apps', 'content:read', '/apps', () => all('/apps', pageSchema(appSchema))),
    can('content:read') ? searchProducts(tenantId, wanted) : { label: 'Producten', items: [] },
    list('Planning', 'schedules:read', '/planning', () =>
      all('/schedules', pageSchema(scheduleSchema)),
    ),
  ]);
  return groups.filter(({ items }) => items.length > 0);
}

/** The API looks for these itself. */
async function searchMedia(tenantId: string, wanted: string): Promise<FoundGroup> {
  const query = new URLSearchParams({ search: wanted, limit: String(MAX_MEDIA) });
  const { items } = mediaPage.parse(await callApi(`/media?${query}`, 'GET', undefined, tenantId));
  return {
    label: 'Media',
    items: items.map(({ id, name }) => ({ id, name, path: `/media/${id}` })),
  };
}

/** A product has no page of its own. */
async function searchProducts(tenantId: string, wanted: string): Promise<FoundGroup> {
  const { categories } = await fetchCatalog(tenantId);
  const items = categories
    .flatMap(({ products }) => products)
    .filter(({ name }) => matches(name, wanted))
    .map(({ id, name }) => ({ id, name, path: '/producten' }));
  return { label: 'Producten', items: byName(items, ({ name }) => name) };
}
