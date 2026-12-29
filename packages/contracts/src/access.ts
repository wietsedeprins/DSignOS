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
  'media:read',
  'media:manage',
  /** Playlists and layouts. */
  'content:read',
  'content:manage',
  /** The house style, templates, and which parts of a layout others may not change. */
  'design:manage',
  /** What plays when, and what plays when nothing is planned. */
  'schedules:read',
  'schedules:manage',
  /** Takes over screens at once, so an editor may not do it. */
  'emergency:manage',
  /** Advertisers, their campaigns and what was played. */
  'ads:read',
  'ads:manage',
  /** Decides which advertisers, campaigns and images may be shown. */
  'ads:approve',
  /** What the customer pays for, and the invoices. */
  'billing:read',
  /** Who the invoices go to. */
  'billing:manage',
  'audit:read',
  /** Keys that let an assistant or other software in. */
  'api-keys:manage',
]);
export type Permission = z.infer<typeof permissionSchema>;

const ALL = permissionSchema.options;
const READ_CONTENT: Permission[] = [
  'tenant:read',
  'locations:read',
  'players:read',
  'media:read',
  'content:read',
  'schedules:read',
  'ads:read',
];

/**
 * What each role may do inside its own tenant. An editor manages content and
 * when it plays, but not the house style, the screens or the organisation. Only an owner may appoint, change or remove owners: see MembersService in the API.
 */
export const ROLE_PERMISSIONS: Readonly<Record<TenantRole, readonly Permission[]>> = {
  owner: ALL,
  admin: ALL,
  editor: [...READ_CONTENT, 'media:manage', 'content:manage', 'schedules:manage', 'ads:manage'],
  viewer: READ_CONTENT,
  advertiser: ['tenant:read'],
};

/**
 * What platform staff may do in support mode. Managing members is left out on purpose: staff could
 * otherwise make themselves a permanent member and outlive the support session. An API key would
 * outlive it too. Approving
 * advertisements is left out too: a customer decides that without DSignOS (ADR-042).
 */
export const SUPPORT_PERMISSIONS: Readonly<Record<PlatformRole, readonly Permission[]>> = {
  platform_admin: ALL.filter(
    (permission) => !['members:manage', 'ads:approve', 'api-keys:manage'].includes(permission),
  ),
  support_agent: [...READ_CONTENT, 'members:read', 'audit:read'],
  user: [],
};
