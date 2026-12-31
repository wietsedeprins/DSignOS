import type { OpeningHours } from '@dsignos/contracts';

export type Period = OpeningHours['exceptions'][number]['periods'][number];
/** From Monday to Sunday. A day without periods is closed. */
export type Days = Period[][];

export const DAY: Period = { startTime: '09:00', endTime: '18:00' };

/** What somebody starts from. */
export const NEW_HOURS: OpeningHours = {
  week: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], ...DAY }],
  ...{ holidays: 'usual', exceptions: [] },
};

export const toDays = ({ week }: Pick<OpeningHours, 'week'>): Days =>
  Array.from({ length: 7 }, (_, index) =>
    week
      .filter(({ weekdays }) => weekdays.includes(index + 1))
      .map(({ startTime, endTime }) => ({ startTime, endTime }))
      .sort((a, b) => a.startTime.localeCompare(b.startTime)),
  );

/** Days with the same hours go together. */
export function toWeek(days: Days): OpeningHours['week'] {
  const week = new Map<string, OpeningHours['week'][number]>();
  days.forEach((periods, index) => {
    for (const { startTime, endTime } of periods) {
      const key = `${startTime}-${endTime}`;
      const same = week.get(key);
      if (same) same.weekdays = [...new Set([...same.weekdays, index + 1])];
      else week.set(key, { weekdays: [index + 1], startTime, endTime });
    }
  });
  return [...week.values()];
}

/** What is wrong with these hours, or undefined. */
export function openingHoursProblem({ week, exceptions }: OpeningHours): string | undefined {
  const periods = [...week, ...exceptions.flatMap((exception) => exception.periods)];
  if (periods.some(({ startTime, endTime }) => !startTime || !endTime)) {
    return 'Vul overal een beginuur en een einduur in.';
  }
  if (exceptions.some(({ firstDate, lastDate }) => !firstDate || !lastDate)) {
    return 'Vul bij elke uitzondering een eerste en een laatste dag in.';
  }
  if (exceptions.some(({ firstDate, lastDate }) => lastDate < firstDate)) {
    return 'Bij een uitzondering ligt de laatste dag voor de eerste dag.';
  }
  return undefined;
}
