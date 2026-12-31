import type { CurrentUser, PlatformRole } from '@dsignos/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openTenant } from './tenant-access';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const now = '2026-12-28T12:00:00.000Z';
const tenant = {
  id: TENANT,
  name: 'Café',
  slug: 'cafe',
  status: 'active',
  defaultTimezone: 'Europe/Brussels',
  createdAt: now,
  features: ['live'],
};
const support = { id: OTHER, tenantId: TENANT, reason: 'Vraag', expiresAt: now, createdAt: now };

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
let supportSessions: object[];

const user = (platformRole: PlatformRole, tenants: CurrentUser['tenants'] = []): CurrentUser => ({
  user: { id: OTHER, email: 'a@example.test', displayName: 'A', platformRole },
  mfa: { enabled: false, verified: false, required: false },
  tenants,
});

describe('openTenant', () => {
  beforeEach(() => {
    supportSessions = [];
    fetchMock.mockReset();
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        Response.json(url.endsWith('/platform/support-sessions') ? supportSessions : tenant),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('gives a member the permissions of the membership and names the tenant to the API', async () => {
    const membership = {
      id: TENANT,
      name: 'Café',
      slug: 'cafe',
      role: 'viewer' as const,
      permissions: ['tenant:read' as const],
    };
    expect(await openTenant(user('user', [membership]), TENANT)).toEqual({
      tenant,
      role: 'viewer',
      permissions: ['tenant:read'],
      support: null,
    });
    expect(fetchMock.mock.calls[0]?.[1].headers).toEqual({ 'X-Tenant-Id': TENANT });
  });

  it('refuses a customer who is not a member', async () => {
    await expect(openTenant(user('user'), TENANT)).rejects.toMatchObject({ status: 403 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks staff to start support mode, also when they support another customer', async () => {
    supportSessions = [{ ...support, tenantId: OTHER }];
    expect(await openTenant(user('platform_admin'), TENANT)).toBeNull();
  });

  it('does not let staff manage members in support mode', async () => {
    supportSessions = [support];
    const access = await openTenant(user('platform_admin'), TENANT);
    expect(access).toMatchObject({ role: null, support });
    expect(access?.permissions).toContain('locations:manage');
    expect(access?.permissions).not.toContain('members:manage');
  });
});
