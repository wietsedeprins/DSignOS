import {
  countScreens,
  during,
  INVOICE_PROVIDER,
  type InvoiceProvider,
  lockTenant,
  monthAt,
  monthBefore,
  refreshDraft,
  runningMandate,
  storageLimit,
  usedStorage,
  toBillingProfile,
  toDate,
  toMonth,
} from '@dsignos/billing';
import type {
  BillingOverview,
  BillingProfile,
  BillingProfileInput,
  CreateRental,
  CustomerBilling,
  ExtraFeatures,
  Feature,
  Plan,
  PlanInput,
  Rental,
  SetSubscription,
  Subscription,
  UpdatePlan,
} from '@dsignos/contracts';
import type { Database, Prisma, PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type Actor, AuditService } from '../audit/audit.service.js';
import { DATABASE, isUniqueViolation } from '../database.js';
import { toTenant } from '../tenants/tenants.service.js';
import { toMandate } from './mandates.service.js';

type TenantActor = Actor & { tenantId: string };

/** What is agreed with customers: prices, subscriptions, rented hardware and billing details. */
@Injectable()
export class BillingService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(INVOICE_PROVIDER) private readonly provider: InvoiceProvider | null,
    private readonly audit: AuditService,
  ) {}

  async listPlans(): Promise<Plan[]> {
    return (await this.db.plan.findMany({ orderBy: { name: 'asc' } })).map(toPlan);
  }

  async createPlan(userId: string, id: string, input: PlanInput): Promise<Plan> {
    const known = await this.db.plan.findUnique({ where: { id } });
    if (known) return toPlan(known);
    return this.unique(() =>
      this.db.$transaction(async (tx) => {
        const plan = await tx.plan.create({ data: { id, ...input } });
        await this.recordPlan(tx, userId, 'plan.created', plan.id, input);
        return toPlan(plan);
      }),
    );
  }

  /** Customers keep the price that they agreed on. The storage follows the plan at once. */
  async updatePlan(userId: string, id: string, changes: UpdatePlan): Promise<Plan> {
    return this.unique(() =>
      this.db.$transaction(async (tx) => {
        const [plan] = await tx.plan.updateManyAndReturn({ where: { id }, data: changes });
        if (!plan) throw new NotFoundException('This plan does not exist.');
        await this.recordPlan(tx, userId, 'plan.updated', id, changes);
        return toPlan(plan);
      }),
    );
  }

  async overview(tenantId: string): Promise<BillingOverview> {
    const month = monthAt(new Date());
    const running = { OR: [{ lastMonth: null }, { lastMonth: { gte: toDate(month) } }] };
    const { provider } = this;
    const [profile, subscription, rentals, screens, usedBytes, limitBytes, mandate] =
      await Promise.all([
        this.db.billingProfile.findUnique({ where: { tenantId } }),
        this.db.subscription.findFirst({
          where: { tenantId, ...running },
          include: { plan: true },
          orderBy: { firstMonth: 'asc' },
        }),
        this.db.rentalContract.findMany({
          where: { tenantId, ...running },
          orderBy: [{ firstMonth: 'asc' }, { id: 'asc' }],
        }),
        countScreens(this.db, tenantId),
        usedStorage(this.db, tenantId),
        storageLimit(this.db, tenantId, month),
        provider && runningMandate(this.db, provider, tenantId),
      ]);
    return {
      profile: profile && toBillingProfile(profile),
      subscription: subscription && toSubscription(subscription),
      rentals: rentals.map(toRental),
      screens,
      storage: { usedBytes, limitBytes },
      collection: { available: provider !== null, mandate: mandate && toMandate(mandate) },
    };
  }

  /** The agreement belongs to DSignOS itself, so staff see it without support mode (ADR-049). */
  async customer(tenantId: string): Promise<CustomerBilling> {
    const tenant = await this.db.tenant.findUnique({
      where: { id: tenantId },
      include: { billingProfile: { select: { remindersPaused: true } } },
    });
    if (!tenant) throw noTenant();
    return {
      tenant: toTenant(tenant),
      remindersPaused: tenant.billingProfile?.remindersPaused ?? false,
      extraFeatures: tenant.extraFeatures as Feature[],
      ...(await this.overview(tenantId)),
    };
  }

  async saveProfile(actor: TenantActor, input: BillingProfileInput): Promise<BillingProfile> {
    const { tenantId } = actor;
    return this.db.$transaction(async (tx) => {
      if (!(await lockTenant(tx, tenantId))) throw noTenant();
      const row = await tx.billingProfile.upsert({
        where: { tenantId },
        create: { tenantId, ...input },
        update: input,
      });
      await this.audit.record(tx, actor, {
        action: 'billing_profile.saved',
        resourceType: 'tenant',
        resourceId: tenantId,
      });
      return toBillingProfile(row);
    });
  }

  async setExtraFeatures(actor: TenantActor, { features }: ExtraFeatures): Promise<void> {
    const { tenantId } = actor;
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.tenant.updateMany({
        where: { id: tenantId },
        data: { extraFeatures: features },
      });
      if (count === 0) throw noTenant();
      await this.audit.record(tx, actor, {
        action: 'extra_features.set',
        resourceType: 'tenant',
        resourceId: tenantId,
        metadata: { features },
      });
    });
  }

  async pauseReminders(actor: TenantActor, paused: boolean): Promise<void> {
    const { tenantId } = actor;
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.billingProfile.updateMany({
        where: { tenantId },
        data: { remindersPaused: paused },
      });
      if (count === 0) throw new NotFoundException('This organisation has no billing details.');
      await this.audit.record(tx, actor, {
        action: paused ? 'reminders.paused' : 'reminders.resumed',
        resourceType: 'tenant',
        resourceId: tenantId,
      });
    });
  }

  /** Whatever was agreed for `firstMonth` and later makes place. What comes before it ends there. */
  async setSubscription(actor: TenantActor, input: SetSubscription): Promise<Subscription> {
    const { tenantId } = actor;
    const { planId, screenPriceCents } = input;
    return this.db.$transaction(async (tx) => {
      if (!(await lockTenant(tx, tenantId))) throw noTenant();
      const plan = await tx.plan.findUnique({ where: { id: planId } });
      if (!plan) throw new NotFoundException('This plan does not exist.');
      const firstMonth = toDate(input.firstMonth);
      if (input.firstMonth < monthAt(new Date())) {
        throw new ConflictException('A subscription cannot start in a month that is over.');
      }
      await tx.subscription.deleteMany({ where: { tenantId, firstMonth: { gte: firstMonth } } });
      await tx.subscription.updateMany({
        where: { tenantId, ...during(input.firstMonth) },
        data: { lastMonth: toDate(monthBefore(input.firstMonth)) },
      });
      const row = await tx.subscription.create({
        data: { tenantId, planId, screenPriceCents, firstMonth },
        include: { plan: true },
      });
      await refreshDraft(tx, tenantId, new Date());
      await this.audit.record(tx, actor, {
        action: 'subscription.set',
        resourceType: 'subscription',
        resourceId: row.id,
        metadata: { ...input },
      });
      return toSubscription(row);
    });
  }

  async endSubscription(actor: TenantActor, lastMonth: string): Promise<void> {
    const { tenantId } = actor;
    this.refusePast(lastMonth);
    await this.db.$transaction(async (tx) => {
      if (!(await lockTenant(tx, tenantId))) throw noTenant();
      const later = await tx.subscription.deleteMany({
        where: { tenantId, firstMonth: { gt: toDate(lastMonth) } },
      });
      const running = await tx.subscription.updateMany({
        where: { tenantId, ...during(lastMonth) },
        data: { lastMonth: toDate(lastMonth) },
      });
      if (later.count + running.count === 0) {
        throw new NotFoundException('There is no subscription to end.');
      }
      await refreshDraft(tx, tenantId, new Date());
      await this.audit.record(tx, actor, {
        action: 'subscription.ended',
        resourceType: 'tenant',
        resourceId: tenantId,
        metadata: { lastMonth },
      });
    });
  }

  async createRental(actor: TenantActor, id: string, input: CreateRental): Promise<Rental> {
    const { tenantId } = actor;
    return this.db.$transaction(async (tx) => {
      if (!(await lockTenant(tx, tenantId))) throw noTenant();
      const known = await tx.rentalContract.findUnique({ where: { id } });
      if (known) {
        if (known.tenantId === tenantId) return toRental(known);
        throw new ConflictException('This key was used for something else.');
      }
      const row = await tx.rentalContract.create({
        data: {
          ...{ id, tenantId, ...input, firstMonth: toDate(input.firstMonth) },
          lastMonth: input.lastMonth === null ? null : toDate(input.lastMonth),
        },
      });
      await refreshDraft(tx, tenantId, new Date());
      await this.audit.record(tx, actor, {
        action: 'rental.created',
        resourceType: 'rental_contract',
        resourceId: id,
        metadata: { ...input },
      });
      return toRental(row);
    });
  }

  async endRental(actor: TenantActor, id: string, lastMonth: string): Promise<Rental> {
    const { tenantId } = actor;
    this.refusePast(lastMonth);
    return this.db.$transaction(async (tx) => {
      if (!(await lockTenant(tx, tenantId))) throw noTenant();
      const [row] = await tx.rentalContract.updateManyAndReturn({
        where: { id, tenantId, firstMonth: { lte: toDate(lastMonth) } },
        data: { lastMonth: toDate(lastMonth) },
      });
      if (!row) throw new NotFoundException('There is no such rental contract in that month.');
      await refreshDraft(tx, tenantId, new Date());
      await this.audit.record(tx, actor, {
        action: 'rental.ended',
        resourceType: 'rental_contract',
        resourceId: id,
        metadata: { lastMonth },
      });
      return toRental(row);
    });
  }

  /** The invoices of months that are over have been made, so an end there would change nothing. */
  private refusePast(month: string): void {
    if (month < monthBefore(monthAt(new Date()))) {
      throw new ConflictException('This month is over.');
    }
  }

  private async unique<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('This name is already in use.');
      throw error;
    }
  }

  private recordPlan(
    db: Database,
    userId: string,
    action: 'plan.created' | 'plan.updated',
    resourceId: string,
    metadata: Prisma.InputJsonObject,
  ): Promise<void> {
    const event = { action, resourceType: 'plan', resourceId, metadata };
    return this.audit.record(db, { userId, tenantId: null }, event);
  }
}

const noTenant = () => new NotFoundException('This organisation does not exist.');

function toPlan(row: Prisma.PlanGetPayload<object>): Plan {
  const { id, name, screenPriceCents, storageGb, aiRequests, active } = row;
  const features = row.features as Feature[];
  return { id, name, screenPriceCents, storageGb, features, aiRequests, active };
}

function toSubscription(
  row: Prisma.SubscriptionGetPayload<{ include: { plan: true } }>,
): Subscription {
  return {
    id: row.id,
    plan: toPlan(row.plan),
    screenPriceCents: row.screenPriceCents,
    firstMonth: toMonth(row.firstMonth),
    lastMonth: row.lastMonth && toMonth(row.lastMonth),
  };
}

function toRental(row: Prisma.RentalContractGetPayload<object>): Rental {
  const { id, description, quantity, unitPriceCents } = row;
  return {
    ...{ id, description, quantity, unitPriceCents },
    firstMonth: toMonth(row.firstMonth),
    lastMonth: row.lastMonth && toMonth(row.lastMonth),
  };
}
