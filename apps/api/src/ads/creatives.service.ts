import type { AddCreative, JudgeCreative } from '@dsignos/contracts';
import type { Database, PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { requireMedia } from '../content/usage.js';
import { DATABASE, isUniqueViolation } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { lockCampaign, requireNoPlays } from './campaign-row.js';

/** The images and videos of a campaign. Each one needs approval before a screen gets it. */
@Injectable()
export class CreativesService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  /** The media library has checked the file already: only images and video, never code. */
  async add(context: TenantContext, campaignId: string, { mediaId }: AddCreative): Promise<void> {
    const { tenantId } = context;
    const addition = this.db.$transaction(async (tx) => {
      await lockCampaign(tx, tenantId, campaignId);
      await requireMedia(tx, tenantId, [mediaId]);
      const { id } = await tx.adCreative.create({ data: { tenantId, campaignId, mediaId } });
      await this.audit.record(tx, context, {
        action: 'creative.added',
        resourceType: 'creative',
        resourceId: id,
        metadata: { campaignId, mediaId },
      });
    });
    await addition.catch((error: unknown) => {
      if (isUniqueViolation(error)) {
        throw new ConflictException('This media is already in the campaign.');
      }
      throw error;
    });
  }

  /** Rejecting also takes it off the screens, as soon as they have a connection. */
  async judge(
    context: TenantContext,
    { campaignId, id }: { campaignId: string; id: string },
    judgement: JudgeCreative,
  ): Promise<void> {
    const { tenantId } = context;
    const { status } = judgement;
    await this.db.$transaction(async (tx) => {
      await lockCampaign(tx, tenantId, campaignId);
      const { count } = await tx.adCreative.updateMany({
        where: { tenantId, campaignId, id },
        data: { status, rejectionReason: status === 'rejected' ? judgement.reason : null },
      });
      if (count === 0) throw notFound();
      await this.audit.record(tx, context, {
        action: `creative.${status}`,
        resourceType: 'creative',
        resourceId: id,
        metadata: { campaignId },
      });
    });
  }

  async remove(
    context: TenantContext,
    { campaignId, id }: { campaignId: string; id: string },
  ): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx: Database) => {
      await lockCampaign(tx, tenantId, campaignId);
      await requireNoPlays(tx, tenantId, { creativeId: id });
      const { count } = await tx.adCreative.deleteMany({ where: { tenantId, campaignId, id } });
      if (count === 0) throw notFound();
      await this.audit.record(tx, context, {
        action: 'creative.removed',
        resourceType: 'creative',
        resourceId: id,
        metadata: { campaignId },
      });
    });
  }
}

function notFound(): NotFoundException {
  return new NotFoundException('This image or video is not in the campaign.');
}
