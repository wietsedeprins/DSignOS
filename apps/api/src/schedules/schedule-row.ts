import type { NamedContent, Recurrence, Schedule, ScheduleLevel, Target } from '@dsignos/contracts';
import type { Prisma } from '@dsignos/database';
import { type Candidate, isFinished, type Rule, toLocal } from '@dsignos/scheduling';

const NAME = { select: { id: true, name: true } } as const;

export const WITH_CONTENT = { playlist: NAME, layout: NAME } as const;

export const TARGETS = { include: { player: NAME, screenGroup: NAME } } as const;

export const SCHEDULE = {
  ...WITH_CONTENT,
  targets: TARGETS,
} satisfies Prisma.ScheduleInclude;

export type ScheduleRow = Prisma.ScheduleGetPayload<{ include: typeof SCHEDULE }>;

type Reference = { id: string; name: string } | null;

export function toContent(row: { playlist: Reference; layout: Reference }): NamedContent {
  if (row.playlist) return { type: 'playlist', ...row.playlist };
  if (row.layout) return { type: 'layout', ...row.layout };
  // A CHECK constraint makes this impossible.
  throw new Error('This row refers to no content');
}

type Times = Pick<
  ScheduleRow,
  'timezone' | 'startsAt' | 'endsAt' | 'weekdays' | 'repeatRule' | 'repeatUntil'
>;

const REPEATS = {
  monthly_date: { monthly: 'date' },
  monthly_weekday: { monthly: 'weekday' },
  monthly_last_weekday: { monthly: 'last_weekday' },
  yearly: { yearly: true },
} as const;

function toRecurrence({ weekdays, repeatRule, repeatUntil }: Times): Recurrence | null {
  const until = repeatUntil?.toISOString().slice(0, 10) ?? null;
  // A CHECK constraint allows only these.
  if (repeatRule !== null) return { ...REPEATS[repeatRule as keyof typeof REPEATS], until };
  return weekdays.length === 0 ? null : { weekdays, until };
}

export function recurrenceColumns(recurrence: Recurrence | null) {
  const repeatUntil = recurrence?.until ? new Date(`${recurrence.until}T00:00Z`) : null;
  if (recurrence === null || 'weekdays' in recurrence) {
    return { weekdays: recurrence?.weekdays ?? [], repeatRule: null, repeatUntil };
  }
  const repeatRule = 'yearly' in recurrence ? 'yearly' : (`monthly_${recurrence.monthly}` as const);
  return { weekdays: [], repeatRule, repeatUntil };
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
