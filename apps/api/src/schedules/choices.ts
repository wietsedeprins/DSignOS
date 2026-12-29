import type { NamedContent } from '@dsignos/contracts';
import type { Database } from '@dsignos/database';
import type { Candidate } from '@dsignos/scheduling';
import { toCandidate, toContent, WITH_CONTENT } from './schedule-row.js';
import { type Screen, targeting } from './screens.js';

export type Choice = Candidate & { content: NamedContent };

/** Everything that may play on this screen: schedules that are switched on, and default content. */
export async function choicesFor(
  db: Database,
  tenantId: string,
  screen: Pick<Screen, 'id' | 'screenGroupId'>,
): Promise<Choice[]> {
  const schedules = await db.schedule.findMany({
    where: { tenantId, enabled: true, targets: { some: targeting(screen) } },
    include: WITH_CONTENT,
  });
  const defaults = await db.defaultContent.findMany({
    where: {
      tenantId,
      OR: [...targeting(screen).OR, { playerId: null, screenGroupId: null }],
    },
    include: WITH_CONTENT,
  });
  return [
    ...schedules.map((row) => ({ ...toCandidate(row), content: toContent(row) })),
    ...defaults.map((row) => ({
      id: row.id,
      level: row.playerId || row.screenGroupId ? ('default' as const) : ('fallback' as const),
      // What was chosen for the screen itself goes before what was chosen for its group.
      priority: row.playerId ? 2 : 1,
      createdAt: row.createdAt,
      rule: null,
      content: toContent(row),
    })),
  ];
}
