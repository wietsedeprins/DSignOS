import { ROLE_PERMISSIONS, type TenantRole } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import { activePath, navFor } from './navigation';

const labels = (role: TenantRole) =>
  navFor((permission) => ROLE_PERMISSIONS[role].includes(permission)).flatMap(({ items }) =>
    items.map(({ label }) => label),
  );

describe('navFor', () => {
  it('shows an owner everything', () => {
    expect(labels('owner')).toHaveLength(17);
  });

  it('leaves out what a viewer may not open', () => {
    expect(labels('viewer')).toContain('Players');
    for (const label of ['Meldingen', 'Leden', 'Koppelingen', 'Facturatie']) {
      expect(labels('viewer')).not.toContain(label);
    }
  });

  it('leaves out groups without anything in them', () => {
    const groups = navFor((permission) => ROLE_PERMISSIONS.advertiser.includes(permission));
    expect(groups.map(({ label }) => label)).toEqual(['Beheer']);
    expect(labels('advertiser')).toEqual(['Gegevens']);
  });
});

describe('activePath', () => {
  it.each([
    ['', ''],
    ['/players', '/players'],
    ['/players/123', '/players'],
    ['/players/groepen', '/players/groepen'],
    ['/planning/noodmelding', '/planning'],
    ['/zoeken', undefined],
  ])('finds the item of %j', (rest, path) => {
    expect(activePath(rest)).toBe(path);
  });
});
