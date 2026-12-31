import type { AddMember, Member, Page, PageQuery, TenantRole } from '@dsignos/contracts';
import type { Database, Prisma, PrismaClient } from '@dsignos/database';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type Actor, AuditService } from '../audit/audit.service.js';
import { DATABASE, isUniqueViolation } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { PasswordLinks } from '../identity/password-links.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { HOUR } from '../identity/tokens.js';
import { toPage } from '../validation.js';

// Every new member gets an email, so without a limit a customer could send spam through us.
const INVITES_PER_TENANT: Limit = { name: 'invite-tenant', max: 50, windowMs: HOUR };

const MEMBER = {
  userId: true,
  role: true,
  createdAt: true,
  user: { select: { email: true, displayName: true, passwordHash: true } },
} satisfies Prisma.TenantMembershipSelect;

@Injectable()
export class MembersService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly links: PasswordLinks,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<Member>> {
    const rows = await this.db.tenantMembership.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { userId: { gt: cursor } }) },
      select: MEMBER,
      orderBy: { userId: 'asc' },
      take: limit + 1,
    });
    return toPage(rows, limit, (row) => row.userId, toMember);
  }

  async add(context: TenantContext, input: AddMember): Promise<Member> {
    await this.limiter.consume(INVITES_PER_TENANT, context.tenantId);
    try {
      const { member, notify } = await this.db.$transaction(async (tx) => {
        const { actorRole, tenantName } = await lockMembers(tx, context);
        requireOwnerFor(actorRole, input.role);
        return this.create(tx, context, tenantName, input);
      });
      notify();
      return member;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('This person is already a member.');
      }
      throw error;
    }
  }

  async changeRole(context: TenantContext, userId: string, role: TenantRole): Promise<Member> {
    return this.db.$transaction(async (tx) => {
      const { actorRole } = await lockMembers(tx, context);
      const current = await findRole(tx, context.tenantId, userId);
      requireOwnerFor(actorRole, current, role);
      if (role !== 'owner') await keepAnOwner(tx, context.tenantId, current);
      const member = await tx.tenantMembership.update({
        where: { tenantId_userId: { tenantId: context.tenantId, userId } },
        data: { role },
        select: MEMBER,
      });
      await this.audit.record(tx, context, {
        action: 'member.role_changed',
        resourceType: 'user',
        resourceId: userId,
        metadata: { from: current, to: role },
      });
      return toMember(member);
    });
  }

  async remove(context: TenantContext, userId: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const { actorRole } = await lockMembers(tx, context);
      const current = await findRole(tx, context.tenantId, userId);
      requireOwnerFor(actorRole, current);
      await keepAnOwner(tx, context.tenantId, current);
      await tx.tenantMembership.delete({
        where: { tenantId_userId: { tenantId: context.tenantId, userId } },
      });
      await this.audit.record(tx, context, {
        action: 'member.removed',
        resourceType: 'user',
        resourceId: userId,
        metadata: { role: current },
      });
    });
  }

  /**
   * Adds the membership, and the account when the address is new. Call `notify` after the commit,
   * so that nobody gets a link that does not work.
   */
  async create(
    tx: Database,
    actor: Actor & { tenantId: string },
    tenantName: string,
    { email, displayName, role }: AddMember,
  ): Promise<{ member: Member; notify: () => void }> {
    const user = await tx.user.upsert({
      where: { email },
      create: { email, displayName },
      update: {},
    });
    const member = await tx.tenantMembership.create({
      // Somebody must hear about a screen that is down, until they choose otherwise.
      data: { tenantId: actor.tenantId, userId: user.id, role, outageMail: role === 'owner' },
      select: MEMBER,
    });
    await this.audit.record(tx, actor, {
      action: 'member.added',
      resourceType: 'user',
      resourceId: user.id,
      metadata: { role },
    });
    if (user.passwordHash !== null) {
      return { member: toMember(member), notify: () => this.links.sendAdded(email, tenantName) };
    }
    const link = await this.links.createInvitation(tx, user.id);
    return {
      member: toMember(member),
      notify: () =>
        this.links.sendInvitation(email, tenantName, link, role === 'owner' || role === 'admin'),
    };
  }
}

/**
 * Lets one change to the members of a tenant happen at a time, and reads the role of the actor
 * again. Two owners who remove each other at the same moment cannot leave a tenant without one.
 */
async function lockMembers(
  tx: Database,
  { tenantId, userId }: TenantContext,
): Promise<{ actorRole: TenantRole; tenantName: string }> {
  const [tenant] = await tx.$queryRaw<{ name: string }[]>`
    SELECT name FROM tenants WHERE id = ${tenantId}::uuid FOR UPDATE`;
  const actor = await tx.tenantMembership.findUnique({
    where: { tenantId_userId: { tenantId, userId } },
  });
  if (!tenant || !actor || (actor.role !== 'owner' && actor.role !== 'admin')) {
    throw new ForbiddenException('Your role does not allow this.');
  }
  return { actorRole: actor.role, tenantName: tenant.name };
}

async function findRole(tx: Database, tenantId: string, userId: string): Promise<TenantRole> {
  const membership = await tx.tenantMembership.findUnique({
    where: { tenantId_userId: { tenantId, userId } },
  });
  if (!membership) throw new NotFoundException('This member does not exist.');
  return membership.role as TenantRole;
}

function requireOwnerFor(actorRole: TenantRole, ...roles: TenantRole[]): void {
  if (roles.includes('owner') && actorRole !== 'owner') {
    throw new ForbiddenException('Only an owner can appoint, change or remove an owner.');
  }
}

async function keepAnOwner(tx: Database, tenantId: string, leaving: TenantRole): Promise<void> {
  if (leaving !== 'owner') return;
  const owners = await tx.tenantMembership.count({ where: { tenantId, role: 'owner' } });
  if (owners <= 1) throw new ConflictException('An organisation needs at least one owner.');
}

function toMember(row: Prisma.TenantMembershipGetPayload<{ select: typeof MEMBER }>): Member {
  return {
    userId: row.userId,
    email: row.user.email,
    displayName: row.user.displayName,
    role: row.role as TenantRole,
    pending: row.user.passwordHash === null,
    createdAt: row.createdAt.toISOString(),
  };
}
