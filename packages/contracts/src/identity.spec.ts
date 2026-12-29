import { describe, expect, it } from 'vitest';
import {
  API_KEY_PERMISSIONS,
  createLocationSchema,
  emailSchema,
  permissionSchema,
  ROLE_PERMISSIONS,
  SUPPORT_PERMISSIONS,
  timezoneSchema,
} from './index.js';

describe('permission matrix', () => {
  it('gives owners and admins every right to change things, and editors only content', () => {
    const changes = Object.entries(ROLE_PERMISSIONS).map(([role, granted]) => [
      role,
      granted.filter((name) => /:(manage|update)$/.test(name)),
    ]);
    const all = permissionSchema.options.filter((name) => /:(manage|update)$/.test(name));
    expect(Object.fromEntries(changes)).toEqual({
      owner: all,
      admin: all,
      editor: ['media:manage', 'content:manage', 'schedules:manage', 'ads:manage'],
      viewer: [],
      advertiser: [],
    });
  });

  it('never lets support staff manage members or keys, or approve advertisements', () => {
    for (const granted of Object.values(SUPPORT_PERMISSIONS)) {
      expect(granted).not.toContain('members:manage');
      expect(granted).not.toContain('ads:approve');
      expect(granted).not.toContain('api-keys:manage');
    }
    expect(SUPPORT_PERMISSIONS.user).toEqual([]);
    expect(SUPPORT_PERMISSIONS.platform_admin).toHaveLength(permissionSchema.options.length - 3);
  });

  it('keeps what costs the most out of reach of every key', () => {
    const { read, operate } = API_KEY_PERMISSIONS;
    expect(read.every((permission) => permission.endsWith(':read'))).toBe(true);
    expect(operate).toEqual(expect.arrayContaining([...read]));
    const never = /^(members|api-keys|ads|billing|design):|emergency/;
    expect(operate.filter((permission) => never.test(permission))).toEqual([]);
  });
});

describe('input', () => {
  it('normalises email addresses', () => {
    expect(emailSchema.parse('  Eva@Example.BE ')).toBe('eva@example.be');
    expect(emailSchema.safeParse('eva').success).toBe(false);
  });

  it.each([
    ['Europe/Brussels', true],
    ['UTC', true],
    ['+01:00', false],
    ['Europe/Atlantis', false],
  ])('timezone %s: %s', (value, valid) => {
    expect(timezoneSchema.safeParse(value).success).toBe(valid);
  });

  it('refuses a tenant id in a location', () => {
    expect(createLocationSchema.safeParse({ name: 'A', tenantId: 'x' }).success).toBe(false);
  });
});
