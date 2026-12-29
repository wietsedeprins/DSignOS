import { adMisfit } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import type { ManifestAd } from '@dsignos/player-protocol';
import { isFinished } from '@dsignos/scheduling';
import { Inject, Injectable } from '@nestjs/common';
import { SNAPSHOT_MEDIA, toMediaSnapshot } from '../content/usage.js';
import { DATABASE } from '../database.js';
import type { PlayerContext } from '../identity/access.js';
import { DAY } from '../identity/tokens.js';
import { targeting } from '../schedules/screens.js';
import { ruleOf } from './campaign-row.js';

/** Decides which advertisements a screen receives, and how many plays of each booking are for it. */
@Injectable()
export class ScreenAdsService {
  constructor(@Inject(DATABASE) private readonly db: PrismaClient) {}

  /** `placementIds` are the places in what the screen shows. */
  async forScreen(player: PlayerContext, placementIds: string[]): Promise<ManifestAd[]> {
    const ads = placementIds.length === 0 ? [] : await this.eligible(player, placementIds);
    await this.leaveOthers(
      player,
      ads.map(({ id }) => id),
    );
    const shared: ManifestAd[] = [];
    for (const { maxPlays, ...ad } of ads) {
      shared.push({ ...ad, share: await this.shareOf(player, ad.id, maxPlays) });
    }
    return shared;
  }

  /** The approval of the campaign, the advertiser and the creative: each of them can stop it. */
  private async eligible({ tenantId, playerId }: PlayerContext, placementIds: string[]) {
    const { screenGroupId } = await this.db.player.findUniqueOrThrow({
      where: { tenantId_id: { tenantId, id: playerId } },
      select: { screenGroupId: true },
    });
    const now = new Date();
    const rows = await this.db.adBooking.findMany({
      where: {
        ...{ tenantId, placementId: { in: placementIds } },
        campaign: { status: 'approved', advertiser: { status: 'approved' } },
        targets: { some: targeting({ id: playerId, screenGroupId }) },
        // Wide enough for every time zone. `isFinished` is exact.
        lastDate: { gte: new Date(now.getTime() - 3 * DAY) },
      },
      include: {
        placement: { select: { orientation: true, durationMs: true } },
        campaign: {
          select: {
            creatives: {
              where: { status: 'approved', media: { status: 'ready' } },
              select: { id: true, media: { select: { ...SNAPSHOT_MEDIA, durationMs: true } } },
              orderBy: { id: 'asc' },
            },
          },
        },
      },
      orderBy: { id: 'asc' },
    });
    return rows.flatMap((row) => {
      const { id, campaignId, placementId, placement, maxPlays, maxPlaysPerDay } = row;
      const rule = ruleOf(row);
      const creatives = row.campaign.creatives
        .filter(({ media }) => adMisfit(media, placement) === null)
        .map(({ id, media }) => ({
          ...{ ...toMediaSnapshot(media), creativeId: id },
          durationMs: media.durationMs ?? placement.durationMs,
        }));
      if (creatives.length === 0 || isFinished(rule, now)) return [];
      return [
        {
          ...{ id, campaignId, placementId, creatives, maxPlays, maxPlaysPerDay },
          rule: {
            ...rule,
            startsAt: rule.startsAt.toISOString(),
            endsAt: rule.endsAt.toISOString(),
          },
        },
      ];
    });
  }

  private async leaveOthers({ tenantId, playerId }: PlayerContext, kept: string[]) {
    await this.db.adBookingScreen.deleteMany({
      where: { tenantId, playerId, bookingId: { notIn: kept } },
    });
  }

  /**
   * Divides the plays that are left over the screens that take part. Without that, screens that are
   * offline could together go far past what was booked. It happens again only when a screen comes or
   * goes, or when the number changes, because every other share means a new manifest.
   */
  private async shareOf(
    { tenantId, playerId }: PlayerContext,
    bookingId: string,
    maxPlays: number | null,
  ): Promise<ManifestAd['share']> {
    const key = { tenantId_bookingId_playerId: { tenantId, bookingId, playerId } };
    const known = await this.db.adBookingScreen.findUnique({
      where: key,
      include: { booking: { include: { _count: { select: { screens: true } } } } },
    });
    const isCurrent =
      known?.booking.sharedPlays === maxPlays &&
      known.booking.sharedScreens === known.booking._count.screens;
    return toShare(isCurrent ? known : await this.divide(tenantId, bookingId, playerId));
  }

  private divide(tenantId: string, bookingId: string, playerId: string) {
    return this.db.$transaction(async (tx) => {
      const [booking] = await tx.$queryRaw<{ max_plays: number | null }[]>`
        SELECT max_plays FROM ad_bookings
        WHERE tenant_id = ${tenantId}::uuid AND id = ${bookingId}::uuid FOR UPDATE`;
      // Deleted a moment ago. The next manifest leaves it out.
      if (!booking) return null;
      const maxPlays = booking.max_plays;
      await tx.adBookingScreen.createMany({
        data: { tenantId, bookingId, playerId },
        skipDuplicates: true,
      });
      const screens = await tx.adBookingScreen.findMany({
        where: { tenantId, bookingId },
        orderBy: { playerId: 'asc' },
      });
      const counts = await tx.playbackEvent.groupBy({
        by: ['playerId'],
        where: { tenantId, bookingId, result: 'completed' },
        _count: true,
      });
      const played = new Map(counts.map((row) => [row.playerId, row._count]));
      const total = counts.reduce((sum, row) => sum + row._count, 0);
      const left = Math.max(0, (maxPlays ?? 0) - total);
      const since = new Date();
      for (const [index, screen] of screens.entries()) {
        const done = played.get(screen.playerId) ?? 0;
        const extra = index < left % screens.length ? 1 : 0;
        const plays = maxPlays === null ? null : done + Math.floor(left / screens.length) + extra;
        await tx.adBookingScreen.update({
          where: {
            tenantId_bookingId_playerId: { tenantId, bookingId, playerId: screen.playerId },
          },
          data: { plays, played: done, since },
        });
      }
      await tx.adBooking.update({
        where: { tenantId_id: { tenantId, id: bookingId } },
        data: { sharedPlays: maxPlays, sharedScreens: screens.length },
      });
      return tx.adBookingScreen.findUnique({
        where: { tenantId_bookingId_playerId: { tenantId, bookingId, playerId } },
      });
    });
  }
}

function toShare(
  row: { plays: number | null; played: number; since: Date } | null,
): ManifestAd['share'] {
  if (!row || row.plays === null) return null;
  return { plays: row.plays, played: row.played, since: row.since.toISOString() };
}
