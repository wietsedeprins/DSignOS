import {
  adMisfit,
  type Campaign,
  type CampaignDetail,
  type CampaignStatus,
  type CampaignStep,
  type CampaignWarning,
  type CreateCampaign,
  type CreativeStatus,
  type Page,
  type PageQuery,
  type UpdateCampaign,
} from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type AuditAction, AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { MEDIA_FILES, MediaService } from '../media/media.service.js';
import { screensOf } from '../schedules/screens.js';
import { toPage } from '../validation.js';
import {
  BOOKING,
  CAMPAIGN,
  FIRST_FIRST,
  lockCampaign,
  requireApproval,
  requireNoPlays,
  toBooking,
  toCampaign,
  verifiedPlays,
} from './campaign-row.js';

interface Transition {
  from: CampaignStatus[];
  to: CampaignStatus;
  action: AuditAction;
}

const STEPS: Record<CampaignStep['step'], Transition> = {
  submit: { from: ['draft', 'rejected'], to: 'submitted', action: 'campaign.submitted' },
  approve: {
    from: ['draft', 'submitted', 'rejected'],
    to: 'approved',
    action: 'campaign.approved',
  },
  reject: {
    from: ['submitted', 'approved', 'paused'],
    to: 'rejected',
    action: 'campaign.rejected',
  },
  pause: { from: ['approved'], to: 'paused', action: 'campaign.paused' },
  resume: { from: ['paused'], to: 'approved', action: 'campaign.resumed' },
};

@Injectable()
export class CampaignsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<Campaign>> {
    const rows = await this.db.adCampaign.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
      include: CAMPAIGN,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    const bookingIds = rows.flatMap(({ bookings }) => bookings.map(({ id }) => id));
    const playsOf = await verifiedPlays(this.db, tenantId, 'bookingId', bookingIds);
    const now = new Date();
    return toPage(
      rows,
      limit,
      (row) => row.id,
      (row) => toCampaign(row, playsOf, now),
    );
  }

  async get(tenantId: string, id: string): Promise<CampaignDetail> {
    const row = await this.db.adCampaign.findUnique({
      where: { tenantId_id: { tenantId, id } },
      include: {
        ...CAMPAIGN,
        bookings: { include: BOOKING, orderBy: FIRST_FIRST },
        creatives: { include: { media: { include: MEDIA_FILES } }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!row) throw new NotFoundException('This campaign does not exist.');
    const now = new Date();
    const ids = row.bookings.map(({ id }) => id);
    const playsOf = await verifiedPlays(this.db, tenantId, 'bookingId', ids);
    const playsOfCreative = await verifiedPlays(
      ...([this.db, tenantId, 'creativeId'] as const),
      row.creatives.map(({ id }) => id),
    );
    const campaign = {
      ...toCampaign(row, playsOf, now),
      bookings: row.bookings.map((booking) => toBooking(booking, playsOf(booking.id), now)),
      creatives: await Promise.all(
        row.creatives.map(async ({ id, media, status, rejectionReason }) => ({
          ...{ id, rejectionReason, plays: playsOfCreative(id) },
          status: status as CreativeStatus,
          media: await this.media.toMedia(media),
        })),
      ),
    };
    return { ...campaign, warnings: await this.warningsFor(tenantId, campaign) };
  }

  async create(context: TenantContext, input: CreateCampaign): Promise<CampaignDetail> {
    const { tenantId } = context;
    const id = await this.db.$transaction(async (tx) => {
      const advertisers = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM advertisers
        WHERE tenant_id = ${tenantId}::uuid AND id = ${input.advertiserId}::uuid FOR SHARE`;
      if (advertisers.length === 0) {
        throw new BadRequestException('This advertiser does not exist.');
      }
      const { id } = await tx.adCampaign.create({
        data: { ...input, tenantId },
        select: { id: true },
      });
      await this.audit.record(tx, context, {
        action: 'campaign.created',
        resourceType: 'campaign',
        resourceId: id,
      });
      return id;
    });
    return this.get(tenantId, id);
  }

  async update(
    context: TenantContext,
    id: string,
    changes: UpdateCampaign,
  ): Promise<CampaignDetail> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      await lockCampaign(tx, tenantId, id);
      await tx.adCampaign.update({ where: { tenantId_id: { tenantId, id } }, data: changes });
      await this.audit.record(tx, context, {
        action: 'campaign.updated',
        resourceType: 'campaign',
        resourceId: id,
        metadata: { fields: Object.keys(changes) },
      });
    });
    return this.get(tenantId, id);
  }

  async take(context: TenantContext, id: string, step: CampaignStep): Promise<CampaignDetail> {
    if (step.step === 'approve' || step.step === 'reject') requireApproval(context);
    const { tenantId } = context;
    const { from, to, action } = STEPS[step.step];
    await this.db.$transaction(async (tx) => {
      const { status } = await lockCampaign(tx, tenantId, id);
      if (!from.includes(status)) {
        throw new ConflictException(`This is not possible for a campaign that is ${status}.`);
      }
      if (step.step === 'submit' || step.step === 'approve') {
        const where = { tenantId, campaignId: id };
        const [bookings, creatives] = [
          await tx.adBooking.count({ where }),
          await tx.adCreative.count({ where }),
        ];
        // Only what was booked beforehand may play.
        if (bookings === 0 || creatives === 0) {
          throw new ConflictException('A campaign needs a booking and an image or video.');
        }
      }
      const rejectionReason = step.step === 'reject' ? step.reason : null;
      await tx.adCampaign.update({
        where: { tenantId_id: { tenantId, id } },
        data: { status: to, rejectionReason },
      });
      await this.audit.record(tx, context, {
        ...{ action, resourceType: 'campaign', resourceId: id, metadata: { from: status } },
      });
    });
    return this.get(tenantId, id);
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      const { status } = await lockCampaign(tx, tenantId, id);
      if (status === 'approved') throw new ConflictException('Pause this campaign first.');
      await requireNoPlays(tx, tenantId, { campaignId: id });
      await tx.adCampaign.delete({ where: { tenantId_id: { tenantId, id } } });
      await this.audit.record(tx, context, {
        action: 'campaign.deleted',
        resourceType: 'campaign',
        resourceId: id,
      });
    });
  }

  private async warningsFor(
    tenantId: string,
    campaign: Pick<CampaignDetail, 'advertiser' | 'bookings' | 'creatives'>,
  ): Promise<CampaignWarning[]> {
    const { advertiser, bookings, creatives } = campaign;
    const warnings: CampaignWarning[] = [];
    if (advertiser.status !== 'approved') warnings.push({ type: 'advertiser_not_approved' });
    if (!creatives.some(({ status }) => status === 'approved')) {
      warnings.push({ type: 'no_approved_creative' });
    }
    const current = bookings.filter(({ finished }) => !finished);
    for (const { placement, targets } of current) {
      const screens = await screensOf(this.db, tenantId, targets);
      if (screens.length === 0) warnings.push({ type: 'no_screens', placement: placement.name });
    }
    const placements = new Map(current.map(({ placement }) => [placement.id, placement]));
    for (const placement of placements.values()) {
      const shown = await this.db.playlist.count({
        where: { tenantId, published: { placementIds: { has: placement.id } } },
      });
      if (shown === 0) warnings.push({ type: 'placement_unused', placement: placement.name });
      for (const { media, status } of creatives) {
        const reason = status === 'rejected' ? null : adMisfit(media, placement);
        if (!reason) continue;
        const names = { creative: media.name, placement: placement.name };
        warnings.push({ type: 'misfit', ...names, reason });
      }
    }
    return warnings;
  }
}
