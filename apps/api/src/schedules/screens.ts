import type { Target } from '@dsignos/contracts';
import type { Database } from '@dsignos/database';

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

/** Finds rows with a target that means this screen, by itself or through its group. */
export function targeting({ id, screenGroupId }: Pick<Screen, 'id' | 'screenGroupId'>) {
  return { OR: [{ playerId: id }, ...(screenGroupId ? [{ screenGroupId }] : [])] };
}
