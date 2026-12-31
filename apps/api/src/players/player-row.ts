import {
  type ContentRef,
  OFFLINE_AFTER_SECONDS,
  type Player,
  type PlayerStatus,
  screenHoursSchema,
  telemetrySchema,
  type Telemetry,
  tvOffSchema,
} from '@dsignos/contracts';
import type { Database, Prisma } from '@dsignos/database';

export const PLAYER = {
  tenant: { select: { defaultTimezone: true } },
  location: { select: { id: true, name: true, timezone: true } },
  screenGroup: { select: { id: true, name: true } },
  credentials: { where: { revokedAt: null }, select: { id: true }, take: 1 },
  manifests: { select: { version: true }, orderBy: { version: 'desc' }, take: 1 },
  hold: { select: { fromVersion: true } },
} satisfies Prisma.PlayerInclude;

export type PlayerRow = Prisma.PlayerGetPayload<{ include: typeof PLAYER }>;

/** Looks up the names of all this content at once. Null for what was deleted. */
export async function namesOf(
  db: Database,
  tenantId: string,
  contents: ContentRef[],
): Promise<(content: ContentRef) => string | null> {
  const find = (type: ContentRef['type']) => ({
    where: { tenantId, id: { in: contents.filter((it) => it.type === type).map(({ id }) => id) } },
    select: { id: true, name: true },
  });
  const names = new Map(
    [
      ...(await db.playlist.findMany(find('playlist'))),
      ...(await db.layout.findMany(find('layout'))),
    ].map(({ id, name }) => [id, name]),
  );
  return ({ id }) => names.get(id) ?? null;
}

export async function toPlayers(
  db: Database,
  tenantId: string,
  rows: PlayerRow[],
): Promise<Player[]> {
  const known = rows.map((row) => ({ row, telemetry: telemetryOf(row) }));
  const nameOf = await namesOf(
    db,
    tenantId,
    known.flatMap(({ telemetry }) => telemetry?.playing ?? []),
  );
  return known.map(({ row, telemetry }) => {
    const { location, screenGroup, tenant } = row;
    const playing = telemetry?.playing ?? null;
    return {
      id: row.id,
      name: row.name,
      status: statusOf(row),
      location: location && { id: location.id, name: location.name },
      screenGroup,
      timezone: location?.timezone ?? tenant.defaultTimezone,
      pairedAt: row.pairedAt?.toISOString() ?? null,
      lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
      playing: playing && { ...playing, name: nameOf(playing) },
      // A player from before sprint 6 only says that something is wrong.
      problem: telemetry?.problem ?? (telemetry?.state === 'error' ? 'unknown' : null),
      manifest: {
        active: telemetry?.manifestVersion ?? null,
        latest: row.manifests[0]?.version ?? null,
      },
      heldVersion: row.hold?.fromVersion ?? null,
      outageAlerts: row.outageAlerts,
      tags: row.tags,
      screenHours: screenHoursSchema.parse(row.screenHours),
      tvOff: tvOffSchema.parse(row.tvOff),
      tv: telemetry?.tv ?? null,
      waitsForNight: telemetry?.waitsForNight ?? false,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

export async function toPlayer(db: Database, tenantId: string, row: PlayerRow): Promise<Player> {
  const [player] = await toPlayers(db, tenantId, [row]);
  if (!player) throw new Error('No player');
  return player;
}

export function telemetryOf({ telemetry }: Pick<PlayerRow, 'telemetry'>): Telemetry | null {
  return telemetry === null ? null : telemetrySchema.parse(telemetry);
}

function statusOf({ pairedAt, lastSeenAt, credentials }: PlayerRow): PlayerStatus {
  if (pairedAt === null) return 'unpaired';
  if (credentials.length === 0) return 'revoked';
  const silence = Date.now() - (lastSeenAt?.getTime() ?? 0);
  return silence < OFFLINE_AFTER_SECONDS * 1000 ? 'online' : 'offline';
}
