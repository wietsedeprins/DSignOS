import type { PlayerVersion } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { assetsOf, manifestContentSchema } from '@dsignos/player-protocol';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { requireApps } from '../content/apps.service.js';
import { requireMedia } from '../content/usage.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { toHold } from './holds.js';
import { lockPlayer } from './player-credentials.js';
import { namesOf } from './player-row.js';

/** Earlier versions of what a player shows, and going back to one of them. */
@Injectable()
export class VersionsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, playerId: string): Promise<PlayerVersion[]> {
    const player = await this.db.player.findUnique({
      where: { tenantId_id: { tenantId, id: playerId } },
      select: {
        manifests: {
          select: { version: true, payload: true, createdAt: true, activatedAt: true },
          orderBy: { version: 'desc' },
        },
      },
    });
    if (!player) throw notFound();
    const versions = player.manifests.map(({ payload, ...row }) => {
      const { program } = manifestContentSchema.parse(JSON.parse(payload));
      return { ...row, contents: program.map(({ content }) => content) };
    });
    const nameOf = await namesOf(
      this.db,
      tenantId,
      versions.flatMap(({ contents }) => contents),
    );
    return versions.map(({ version, createdAt, activatedAt, contents }) => ({
      version,
      createdAt: createdAt.toISOString(),
      activatedAt: activatedAt?.toISOString() ?? null,
      contents: [...new Set(contents.flatMap((content) => nameOf(content) ?? []))].sort(),
    }));
  }

  /**
   * Shows what an earlier version held. The player gets it as a new version, because it refuses
   * lower numbers: an old manifest that somebody recorded must never work again.
   */
  async rollBack(context: TenantContext, playerId: string, version: number): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      if (!(await lockPlayer(tx, tenantId, playerId))) throw notFound();
      const found = await tx.playerManifest.findUnique({
        where: { tenantId_playerId_version: { tenantId, playerId, version } },
        select: { payload: true },
      });
      if (!found) throw new NotFoundException('This version does not exist any more.');
      const content = toHold(manifestContentSchema.parse(JSON.parse(found.payload)));
      if (content.program.length === 0) {
        throw new ConflictException('This version holds nothing to show.');
      }
      const mediaIds = [...new Set(assetsOf(content).map(({ mediaId }) => mediaId))];
      await requireMedia(tx, tenantId, mediaIds, 'any');
      const appIds = Object.keys(content.apps ?? {});
      await requireApps(tx, tenantId, appIds, 'any');
      const hold = { fromVersion: version, content, mediaIds, appIds, createdAt: new Date() };
      await tx.playerHold.upsert({
        where: { tenantId_playerId: { tenantId, playerId } },
        create: { tenantId, playerId, ...hold },
        update: hold,
      });
      await this.audit.record(tx, context, {
        action: 'player.rolled_back',
        resourceType: 'player',
        resourceId: playerId,
        metadata: { version },
      });
    });
  }

  /** Follows what is planned again. Does nothing when the player already does. */
  async release(context: TenantContext, playerId: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      if (!(await lockPlayer(tx, tenantId, playerId))) throw notFound();
      const { count } = await tx.playerHold.deleteMany({ where: { tenantId, playerId } });
      if (count === 0) return;
      await this.audit.record(tx, context, {
        action: 'player.rollback_ended',
        resourceType: 'player',
        resourceId: playerId,
      });
    });
  }
}

function notFound(): NotFoundException {
  return new NotFoundException('This player does not exist.');
}
