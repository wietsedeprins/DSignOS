import { z } from 'zod';

export const tenantRoleSchema = z.enum(['owner', 'admin', 'editor', 'viewer', 'advertiser']);
export type TenantRole = z.infer<typeof tenantRoleSchema>;

export const platformRoleSchema = z.enum(['user', 'platform_admin', 'support_agent']);
export type PlatformRole = z.infer<typeof platformRoleSchema>;

export const permissionSchema = z.enum([
  'tenant:read',
  'tenant:update',
  'members:read',
  'members:manage',
  'locations:read',
  'locations:manage',
  'players:read',
  'players:manage',
  'audit:read',
]);
export type Permission = z.infer<typeof permissionSchema>;

const ALL = permissionSchema.options;
const READ_CONTENT: Permission[] = ['tenant:read', 'locations:read', 'players:read'];

/**
 * What each role may do inside its own tenant. Editor and viewer are equal until there is content
 * to edit. Only an owner may appoint, change or remove owners: see MembersService in the API.
 */
export const ROLE_PERMISSIONS: Readonly<Record<TenantRole, readonly Permission[]>> = {
  owner: ALL,
  admin: ALL,
  editor: READ_CONTENT,
  viewer: READ_CONTENT,
  advertiser: ['tenant:read'],
};

/**
 * What platform staff may do in support mode. Managing members is left out on purpose: staff could
 * otherwise make themselves a permanent member and outlive the support session.
 */
export const SUPPORT_PERMISSIONS: Readonly<Record<PlatformRole, readonly Permission[]>> = {
  platform_admin: ALL.filter((permission) => permission !== 'members:manage'),
  support_agent: ['tenant:read', 'members:read', 'locations:read', 'players:read', 'audit:read'],
  user: [],
};
