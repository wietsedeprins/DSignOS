import type { AuditEntry, AuditQuery, Page } from '@dsignos/contracts';
import type { Database, Prisma } from '@dsignos/database';
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE } from '../database.js';
import { toPage } from '../validation.js';

export type AuditAction =
  | 'auth.login'
  | 'auth.login_failed'
  | 'auth.logout'
  | 'auth.refresh_token_reused'
  | 'auth.password_reset_requested'
  | 'auth.password_set'
  | 'auth.mfa_enabled'
  | 'auth.mfa_disabled'
  | 'auth.mfa_failed'
  | 'auth.mfa_recovery_used'
  | 'auth.mfa_recovery_renewed'
  | 'tenant.created'
  | 'tenant.updated'
  | 'member.added'
  | 'member.role_changed'
  | 'member.removed'
  | 'location.created'
  | 'location.updated'
  | 'location.deleted'
  | 'screen_group.created'
  | 'screen_group.updated'
  | 'screen_group.deleted'
  | 'player.created'
  | 'player.updated'
  | 'player.deleted'
  | 'player.paired'
  | 'player.credential_rotated'
  | 'player.access_revoked'
  | 'player.command_requested'
  | 'player.command_finished'
  | 'player.rolled_back'
  | 'player.rollback_ended'
  | 'outage_settings.changed'
  | 'media.uploaded'
  | 'media.processing_retried'
  | 'media.updated'
  | 'media.deleted'
  | 'app.created'
  | 'app.updated'
  | 'app.published'
  | 'app.deleted'
  | 'category.created'
  | 'category.updated'
  | 'category.deleted'
  | 'product.created'
  | 'product.updated'
  | 'product.sold_out'
  | 'product.available'
  | 'product.deleted'
  | 'catalog.reordered'
  | 'catalog.imported'
  | 'catalog.published'
  | 'promotion.created'
  | 'promotion.updated'
  | 'promotion.deleted'
  | 'playlist.created'
  | 'playlist.updated'
  | 'playlist.published'
  | 'playlist.deleted'
  | 'layout.created'
  | 'layout.updated'
  | 'layout.published'
  | 'layout.deleted'
  | 'schedule.created'
  | 'schedule.updated'
  | 'schedule.deleted'
  | 'trigger.created'
  | 'trigger.updated'
  | 'trigger.deleted'
  | 'moment.created'
  | 'moment.updated'
  | 'moment.deleted'
  | 'default_content.changed'
  | 'ad_placement.created'
  | 'ad_placement.updated'
  | 'ad_placement.deleted'
  | 'advertiser.created'
  | 'advertiser.updated'
  | 'advertiser.approved'
  | 'advertiser.blocked'
  | 'advertiser.deleted'
  | 'campaign.created'
  | 'campaign.updated'
  | 'campaign.deleted'
  | 'campaign.submitted'
  | 'campaign.approved'
  | 'campaign.rejected'
  | 'campaign.paused'
  | 'campaign.resumed'
  | 'creative.added'
  | 'creative.approved'
  | 'creative.rejected'
  | 'creative.removed'
  | 'booking.created'
  | 'booking.updated'
  | 'booking.deleted'
  | 'tenant.status_changed'
  | 'plan.created'
  | 'plan.updated'
  | 'brand.updated'
  | 'layout.copied'
  | 'media.moved'
  | 'media_folder.created'
  | 'media_folder.updated'
  | 'media_folder.deleted'
  | 'billing_profile.saved'
  | 'subscription.set'
  | 'subscription.ended'
  | 'extra_features.set'
  | 'rental.created'
  | 'rental.ended'
  | 'invoice.renewed'
  | 'invoice.sent'
  | 'invoice.test_deleted'
  | 'mandate.started'
  | 'mandate.ended'
  | 'reminders.paused'
  | 'reminders.resumed'
  | 'billing_settings.updated'
  | 'api_key.created'
  | 'api_key.revoked'
  | 'support.started'
  | 'support.ended'
  | 'support.request';

/** Who does something, and in which tenant. A TenantContext or PlayerContext fits this shape. */
export interface Actor {
  userId?: string | null;
  playerId?: string;
  /** The key with which this user does it. */
  apiKeyId?: string;
  tenantId: string | null;
  supportReason?: string | null;
}

export interface AuditEvent {
  action: AuditAction;
  resourceType: string;
  resourceId?: string;
  /** No secrets and no personal data: the log cannot be changed afterwards. */
  metadata?: Prisma.InputJsonObject;
}

@Injectable()
export class AuditService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Pass the transaction of the change itself, so that neither exists without the other. */
  async record(db: Database, actor: Actor, event: AuditEvent): Promise<void> {
    await db.auditLog.create({
      data: {
        tenantId: actor.tenantId,
        actorUserId: actor.userId ?? null,
        actorPlayerId: actor.playerId ?? null,
        actorApiKeyId: actor.apiKeyId ?? null,
        supportReason: actor.supportReason ?? null,
        action: event.action,
        resourceType: event.resourceType,
        resourceId: event.resourceId ?? null,
        metadata: event.metadata ?? {},
      },
    });
  }

  async list(tenantId: string, { cursor, limit }: AuditQuery): Promise<Page<AuditEntry>> {
    const rows = await this.db.auditLog.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { lt: BigInt(cursor) } }) },
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
    return toPage(
      rows,
      limit,
      (row) => row.id.toString(),
      (row) => ({
        id: row.id.toString(),
        actorUserId: row.actorUserId,
        actorPlayerId: row.actorPlayerId,
        actorApiKeyId: row.actorApiKeyId,
        action: row.action,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        supportReason: row.supportReason,
        metadata: row.metadata as Record<string, unknown>,
        createdAt: row.createdAt.toISOString(),
      }),
    );
  }
}
