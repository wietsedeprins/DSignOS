import { describe, expect, it } from 'vitest';
import {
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

  it('never lets support staff manage members or approve advertisements', () => {
    for (const granted of Object.values(SUPPORT_PERMISSIONS)) {
      expect(granted).not.toContain('members:manage');
      expect(granted).not.toContain('ads:approve');
    }
    expect(SUPPORT_PERMISSIONS.user).toEqual([]);
    expect(SUPPORT_PERMISSIONS.platform_admin).toHaveLength(permissionSchema.options.length - 2);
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
