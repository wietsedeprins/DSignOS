import type { Target } from '@dsignos/contracts';
import type { Database } from '@dsignos/database';
import { BadRequestException } from '@nestjs/common';

export interface Screen {
  id: string;
  name: string;
  screenGroupId: string | null;
  timezone: string;
}

/** The screens that these targets mean right now. A screen that moves to a group follows it. */
export async function screensOf(
  db: Database,
  tenantId: string,
  targets: Target[],
): Promise<Screen[]> {
  const ids = targets.map(({ id }) => id);
  const rows = await db.player.findMany({
    where: { tenantId, OR: [{ id: { in: ids } }, { screenGroupId: { in: ids } }] },
    select: {
      id: true,
      name: true,
      screenGroupId: true,
      location: { select: { timezone: true } },
      tenant: { select: { defaultTimezone: true } },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return rows.map(({ location, tenant, ...screen }) => ({
    ...screen,
    timezone: location?.timezone ?? tenant.defaultTimezone,
  }));
}

export async function requireTargets(
  tx: Database,
  tenantId: string,
  targets: Target[],
): Promise<void> {
  const idsOf = (type: Target['type']) =>
    targets.filter((target) => target.type === type).map(({ id }) => id);
  const found =
    (await tx.player.count({ where: { tenantId, id: { in: idsOf('player') } } })) +
    (await tx.screenGroup.count({ where: { tenantId, id: { in: idsOf('screen_group') } } }));
  if (found < targets.length) {
    throw new BadRequestException('Some of these screens or screen groups do not exist.');
  }
}

/** The columns of a row that means one screen or group. */
export const targetColumns = ({ type, id }: Target) =>
  type === 'player' ? { playerId: id } : { screenGroupId: id };

/** Finds rows with a target that means this screen, by itself or through its group. */
export function targeting({ id, screenGroupId }: Pick<Screen, 'id' | 'screenGroupId'>) {
  return { OR: [{ playerId: id }, ...(screenGroupId ? [{ screenGroupId }] : [])] };
}
