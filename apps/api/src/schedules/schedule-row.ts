import type { NamedContent, Recurrence, Schedule, ScheduleLevel, Target } from '@dsignos/contracts';
import type { Prisma } from '@dsignos/database';
import { type Candidate, isFinished, type Rule, toLocal } from '@dsignos/scheduling';

const NAME = { select: { id: true, name: true } } as const;

export const WITH_CONTENT = { playlist: NAME, layout: NAME } as const;

export const SCHEDULE = {
  ...WITH_CONTENT,
  targets: { include: { player: NAME, screenGroup: NAME } },
} satisfies Prisma.ScheduleInclude;

export type ScheduleRow = Prisma.ScheduleGetPayload<{ include: typeof SCHEDULE }>;

type Reference = { id: string; name: string } | null;

export function toContent(row: { playlist: Reference; layout: Reference }): NamedContent {
  if (row.playlist) return { type: 'playlist', ...row.playlist };
  if (row.layout) return { type: 'layout', ...row.layout };
  // A CHECK constraint makes this impossible.
  throw new Error('This row refers to no content');
}

type Times = Pick<ScheduleRow, 'timezone' | 'startsAt' | 'endsAt' | 'weekdays' | 'repeatUntil'>;

function toRecurrence({ weekdays, repeatUntil }: Times): Recurrence | null {
  if (weekdays.length === 0) return null;
  return { weekdays, until: repeatUntil?.toISOString().slice(0, 10) ?? null };
}

export function toRule(row: Times): Rule {
  const { timezone, startsAt, endsAt } = row;
  return { timezone, startsAt, endsAt, recurrence: toRecurrence(row) };
}

export function toCandidate<
  T extends Times & Pick<ScheduleRow, 'id' | 'level' | 'priority' | 'createdAt'>,
>(row: T): Candidate & { row: T } {
  const { id, priority, createdAt } = row;
  return { id, level: row.level as ScheduleLevel, priority, createdAt, rule: toRule(row), row };
}

/** The screens and groups of a schedule or booking, by name. */
export function toTargets({
  targets,
}: {
  targets: { player: Reference; screenGroup: Reference }[];
}): (Target & { name: string })[] {
  return targets
    .flatMap(({ player, screenGroup }) => [
      ...(player ? [{ type: 'player' as const, ...player }] : []),
      ...(screenGroup ? [{ type: 'screen_group' as const, ...screenGroup }] : []),
    ])
    .sort((a, b) => a.name.localeCompare(b.name, 'nl') || a.id.localeCompare(b.id));
}

export function toSchedule(row: ScheduleRow, now: Date): Schedule {
  const { timezone, startsAt, endsAt } = row;
  return {
    id: row.id,
    name: row.name,
    content: toContent(row),
    level: row.level as ScheduleLevel,
    priority: row.priority,
    timezone,
    start: toLocal(startsAt, timezone),
    end: endsAt && toLocal(endsAt, timezone),
    startsAt: startsAt.toISOString(),
    endsAt: endsAt?.toISOString() ?? null,
    recurrence: toRecurrence(row),
    enabled: row.enabled,
    finished: isFinished(toRule(row), now),
    targets: toTargets(row),
    createdAt: row.createdAt.toISOString(),
  };
}
