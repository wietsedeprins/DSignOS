import type { Permission } from '@dsignos/contracts';
import type { IconName } from '../components/icon';

export interface NavItem {
  /** After the address of the customer. */
  path: string;
  label: string;
  icon: IconName;
  permission: Permission;
}

export interface NavGroup {
  /** The first group needs no name. */
  label?: string;
  items: NavItem[];
}

export const TENANT_NAV: NavGroup[] = [
  {
    items: [
      { path: '', label: 'Overzicht', icon: 'home', permission: 'players:read' },
      { path: '/planning', label: 'Planning', icon: 'calendar', permission: 'schedules:read' },
    ],
  },
  {
    label: 'Schermen',
    items: [
      { path: '/players', label: 'Players', icon: 'screen', permission: 'players:read' },
      {
        path: '/players/groepen',
        label: 'Schermgroepen',
        icon: 'group',
        permission: 'players:read',
      },
      { path: '/locaties', label: 'Locaties', icon: 'pin', permission: 'locations:read' },
      {
        path: '/players/meldingen',
        label: 'Meldingen',
        icon: 'bell',
        permission: 'players:manage',
      },
    ],
  },
  {
    label: 'Inhoud',
    items: [
      { path: '/media', label: 'Media', icon: 'image', permission: 'media:read' },
      {
        path: '/afspeellijsten',
        label: 'Afspeellijsten',
        icon: 'list',
        permission: 'content:read',
      },
      {
        path: '/schermindelingen',
        label: 'Schermindelingen',
        icon: 'layout',
        permission: 'content:read',
      },
      { path: '/producten', label: 'Producten', icon: 'tag', permission: 'content:read' },
      { path: '/apps', label: 'Apps', icon: 'app', permission: 'content:read' },
      { path: '/huisstijl', label: 'Huisstijl', icon: 'brush', permission: 'content:read' },
    ],
  },
  {
    label: 'Beheer',
    items: [
      { path: '/reclame', label: 'Reclame', icon: 'megaphone', permission: 'ads:read' },
      { path: '/leden', label: 'Leden', icon: 'people', permission: 'members:read' },
      { path: '/koppelingen', label: 'Koppelingen', icon: 'plug', permission: 'api-keys:manage' },
      { path: '/facturatie', label: 'Facturatie', icon: 'invoice', permission: 'billing:read' },
      { path: '/gegevens', label: 'Gegevens', icon: 'settings', permission: 'tenant:read' },
    ],
  },
];

/** What this user may open. A group with nothing in it is left out. */
export const navFor = (can: (permission: Permission) => boolean): NavGroup[] =>
  TENANT_NAV.map((group) => ({
    ...group,
    items: group.items.filter(({ permission }) => can(permission)),
  })).filter(({ items }) => items.length > 0);

/**
 * The path of the item that a page belongs to: the longest one that fits, because the screen groups
 * are below the players. `rest` is the address of the page after that of the customer.
 */
export function activePath(rest: string): string | undefined {
  return TENANT_NAV.flatMap(({ items }) => items.map(({ path }) => path))
    .filter((path) => rest === path || (path !== '' && rest.startsWith(`${path}/`)))
    .sort((a, b) => b.length - a.length)[0];
}
