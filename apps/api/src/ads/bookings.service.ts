import type { SaveBooking } from '@dsignos/contracts';
import type { Database, PrismaClient } from '@dsignos/database';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { requireTargets, screensOf, targetColumns } from '../schedules/screens.js';
import { lockCampaign, requireApproval, requireNoPlays } from './campaign-row.js';
import { requirePlacements } from './placements.service.js';

interface BookingRef {
  campaignId: string;
  id: string;
}

/** Where, when and how often a campaign plays. */
@Injectable()
export class BookingsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async create(context: TenantContext, campaignId: string, input: SaveBooking): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      await open(tx, context, campaignId);
      const data = await prepare(tx, tenantId, input);
      const { id } = await tx.adBooking.create({ data: { ...data, tenantId, campaignId } });
      await saveTargets(tx, tenantId, id, input);
      await this.audit.record(tx, context, {
        action: 'booking.created',
        resourceType: 'booking',
        resourceId: id,
        metadata: { campaignId },
      });
    });
  }

  async replace(
    context: TenantContext,
    { campaignId, id }: BookingRef,
    input: SaveBooking,
  ): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      await open(tx, context, campaignId);
      const data = await prepare(tx, tenantId, input);
      const { count } = await tx.adBooking.updateMany({
        where: { tenantId, campaignId, id },
        data,
      });
      if (count === 0) throw notFound();
      await tx.adBookingTarget.deleteMany({ where: { tenantId, bookingId: id } });
      await saveTargets(tx, tenantId, id, input);
      // A screen that is broken never says that it stopped, so its share is taken back here.
      const screens = await screensOf(tx, tenantId, input.targets);
      await tx.adBookingScreen.deleteMany({
        where: { tenantId, bookingId: id, playerId: { notIn: screens.map((it) => it.id) } },
      });
      await this.audit.record(tx, context, {
        action: 'booking.updated',
        resourceType: 'booking',
        resourceId: id,
        metadata: { campaignId },
      });
    });
  }

  async remove(context: TenantContext, { campaignId, id }: BookingRef): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      await open(tx, context, campaignId);
      await requireNoPlays(tx, tenantId, { bookingId: id });
      const { count } = await tx.adBooking.deleteMany({ where: { tenantId, campaignId, id } });
      if (count === 0) throw notFound();
      await this.audit.record(tx, context, {
        action: 'booking.deleted',
        resourceType: 'booking',
        resourceId: id,
        metadata: { campaignId },
      });
    });
  }
}

/** Nobody may change what somebody else approved, or is looking at to approve. */
async function open(tx: Database, context: TenantContext, campaignId: string): Promise<void> {
  const { tenantId } = context;
  const { status } = await lockCampaign(tx, tenantId, campaignId);
  if (status === 'approved' || status === 'paused') requireApproval(context);
  if (status === 'submitted') {
    await tx.adCampaign.update({
      where: { tenantId_id: { tenantId, id: campaignId } },
      data: { status: 'draft' },
    });
  }
}

async function prepare(tx: Database, tenantId: string, input: SaveBooking) {
  const { targets, firstDate, lastDate, ...data } = input;
  await requirePlacements(tx, tenantId, [input.placementId]);
  await requireTargets(tx, tenantId, targets);
  const toColumn = (date: string) => new Date(`${date}T00:00Z`);
  return { ...data, firstDate: toColumn(firstDate), lastDate: toColumn(lastDate) };
}

async function saveTargets(
  tx: Database,
  tenantId: string,
  bookingId: string,
  { targets }: SaveBooking,
): Promise<void> {
  await tx.adBookingTarget.createMany({
    data: targets.map((target) => ({ tenantId, bookingId, ...targetColumns(target) })),
  });
}

function notFound(): NotFoundException {
  return new NotFoundException('This booking does not exist.');
}
