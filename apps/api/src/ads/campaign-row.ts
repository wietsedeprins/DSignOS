import type { Booking, Campaign, CampaignStatus, Orientation } from '@dsignos/contracts';
import type { Database, Prisma } from '@dsignos/database';
import { dailyRule, isFinished } from '@dsignos/scheduling';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { TenantContext } from '../identity/access.js';
import { toTargets } from '../schedules/schedule-row.js';

const NAME = { select: { id: true, name: true } } as const;

export const CAMPAIGN = {
  advertiser: { select: { id: true, name: true, status: true } },
  bookings: true,
} satisfies Prisma.AdCampaignInclude;

export const BOOKING = {
  placement: { select: { id: true, name: true, orientation: true, durationMs: true } },
  targets: { include: { player: NAME, screenGroup: NAME } },
  _count: { select: { screens: true } },
} satisfies Prisma.AdBookingInclude;

export const FIRST_FIRST = [
  { firstDate: 'asc' },
  { createdAt: 'asc' },
] satisfies Prisma.AdBookingOrderByWithRelationInput[];

type CampaignRow = Prisma.AdCampaignGetPayload<{ include: typeof CAMPAIGN }>;
type BookingRow = Prisma.AdBookingGetPayload<{ include: typeof BOOKING }>;
type Hours = Pick<
  BookingRow,
  'timezone' | 'firstDate' | 'lastDate' | 'weekdays' | 'startTime' | 'endTime'
>;

const toDate = (date: Date) => date.toISOString().slice(0, 10);

export const ruleOf = (row: Hours) =>
  dailyRule({ ...row, firstDate: toDate(row.firstDate), lastDate: toDate(row.lastDate) });

/** How often something was shown from start to end, by its id. */
export async function verifiedPlays(
  db: Database,
  tenantId: string,
  column: 'bookingId' | 'creativeId',
  ids: string[],
): Promise<(id: string) => number> {
  const rows = await db.playbackEvent.groupBy({
    by: [column],
    where: { tenantId, result: 'completed', [column]: { in: ids } },
    _count: true,
  });
  const counts = new Map(rows.map((row) => [row[column], row._count]));
  return (id) => counts.get(id) ?? 0;
}

export function toCampaign(
  row: CampaignRow,
  playsOf: (bookingId: string) => number,
  now: Date,
): Campaign {
  const { id, name, reference, rejectionReason, bookings } = row;
  const limits = bookings.map(({ maxPlays }) => maxPlays);
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  return {
    ...{ id, name, reference, rejectionReason },
    advertiser: row.advertiser as Campaign['advertiser'],
    status: row.status as CampaignStatus,
    phase: phaseOf(row, playsOf, now),
    firstDate: bookings.map(({ firstDate }) => toDate(firstDate)).sort()[0] ?? null,
    lastDate:
      bookings
        .map(({ lastDate }) => toDate(lastDate))
        .sort()
        .at(-1) ?? null,
    bookedPlays:
      limits.length === 0 || limits.includes(null) ? null : sum(limits.map((limit) => limit ?? 0)),
    plays: sum(bookings.map((booking) => playsOf(booking.id))),
  };
}

function phaseOf(
  { status, bookings }: CampaignRow,
  playsOf: (bookingId: string) => number,
  now: Date,
): Campaign['phase'] {
  if (status !== 'approved') return status as Exclude<CampaignStatus, 'approved'>;
  const left = bookings.filter(
    (booking) =>
      !isFinished(ruleOf(booking), now) &&
      (booking.maxPlays === null || playsOf(booking.id) < booking.maxPlays),
  );
  if (left.length === 0) return 'completed';
  const started = bookings.some((booking) => ruleOf(booking).startsAt <= now);
  return started ? 'active' : 'scheduled';
}

export function toBooking(row: BookingRow, plays: number, now: Date): Booking {
  const { id, placement, timezone, weekdays, startTime, endTime, maxPlays, maxPlaysPerDay } = row;
  return {
    ...{ id, timezone, weekdays, startTime, endTime, maxPlays, maxPlaysPerDay, plays },
    placement: { ...placement, orientation: placement.orientation as Orientation },
    targets: toTargets(row),
    firstDate: toDate(row.firstDate),
    lastDate: toDate(row.lastDate),
    screenCount: row._count.screens,
    finished: isFinished(ruleOf(row), now),
  };
}

/** Also makes another change to the same campaign wait, so that nobody approves half a change. */
export async function lockCampaign(
  tx: Database,
  tenantId: string,
  id: string,
): Promise<{ status: CampaignStatus }> {
  const [row] = await tx.$queryRaw<{ status: CampaignStatus }[]>`
    SELECT status FROM ad_campaigns
    WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  if (!row) throw new NotFoundException('This campaign does not exist.');
  return row;
}

export function requireApproval({ permissions }: TenantContext): void {
  if (!permissions.includes('ads:approve')) {
    throw new ForbiddenException('Your role does not allow this.');
  }
}

/** What was played is proof for the advertiser, and must keep its name. */
export async function requireNoPlays(
  tx: Database,
  tenantId: string,
  what: { campaignId: string } | { bookingId: string } | { creativeId: string },
): Promise<void> {
  if (await tx.playbackEvent.findFirst({ where: { tenantId, ...what }, select: { eventId: true } }))
    throw new ConflictException('This has been played already, so it stays for the reports.');
}
