import { z } from 'zod';
import { idSchema, nameSchema, timezoneSchema } from './common.js';
import { contentRefSchema, namedContentSchema } from './content.js';

/**
 * An emergency takes over its screens from everything else. A takeover does so for a while and from
 * everything planned, such as for a quick promotion, but an emergency still goes before it.
 */
export const scheduleLevelSchema = z.enum(['emergency', 'takeover', 'scheduled']);
export type ScheduleLevel = z.infer<typeof scheduleLevelSchema>;

/** Why something plays, from strong to weak. */
export const programLevelSchema = z.enum([
  'emergency',
  'takeover',
  'scheduled',
  'default',
  'fallback',
]);
export type ProgramLevel = z.infer<typeof programLevelSchema>;

const dateSchema = z.iso.date();

/** What the clock shows, without a timezone: 2026-12-31T09:05. */
export const localTimeSchema = z
  .string()
  .regex(/^20\d\d-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 2026-12-31T09:05')
  .refine((value) => dateSchema.safeParse(value.slice(0, 10)).success, 'This date does not exist');

const weekdaysSchema = z.array(z.number().int().min(1).max(7)).min(1).max(7);

/** The last date on which it may start, or null to go on forever. */
const until = dateSchema.nullable();

/** Every week on these days, with the same clock times in summer and winter. */
export const weeklySchema = z.strictObject({
  /** 1 is Monday and 7 is Sunday. */
  weekdays: weekdaysSchema,
  until,
});

/**
 * Every month on the day of the start. A month without that day uses its last one.
 * date: such as the 15th. weekday: such as the second Tuesday. last_weekday: such as the last Friday.
 */
const monthlySchema = z.strictObject({
  monthly: z.enum(['date', 'weekday', 'last_weekday']),
  until,
});

/** Every year on the date of the start. February 29 becomes 28 in most years. */
const yearlySchema = z.strictObject({ yearly: z.literal(true), until });

export const recurrenceSchema = z.union([weeklySchema, monthlySchema, yearlySchema]);
export type Recurrence = z.infer<typeof recurrenceSchema>;

const saveRecurrenceSchema = z.union([
  weeklySchema.extend({ weekdays: weekdaysSchema.transform((days) => [...new Set(days)].sort()) }),
  monthlySchema,
  yearlySchema,
]);

export const targetSchema = z.strictObject({
  type: z.enum(['player', 'screen_group']),
  id: idSchema,
});
export type Target = z.infer<typeof targetSchema>;

const DAY_MS = 24 * 60 * 60 * 1000;
/** The longest that one time may last, so that it is over before the next. */
const longest = (recurrence: Recurrence): { days: number; text: string } =>
  'weekdays' in recurrence
    ? { days: 1, text: 'a day' }
    : 'monthly' in recurrence
      ? { days: 28, text: '28 days' }
      : { days: 365, text: '365 days' };
/** From this day on, a month can be without a fifth weekday. */
const LAST_SAFE_DAY = 28;
const asUtc = (local: string) => Date.parse(`${local}Z`);

const scheduleFields = z.strictObject({
  name: nameSchema,
  content: contentRefSchema,
  level: scheduleLevelSchema.default('scheduled'),
  /** 1 is low, 2 normal and 3 high. With the same priority, the newest schedule wins. */
  priority: z.number().int().min(1).max(3).default(2),
  timezone: timezoneSchema,
  /** Local time. With recurrence: the first date, and the time at which it starts. */
  start: localTimeSchema,
  /** Local time, or null to go on until somebody stops it. */
  end: localTimeSchema.nullable(),
  recurrence: saveRecurrenceSchema.nullable().default(null),
  /** A schedule that is switched off can be prepared and kept. */
  enabled: z.boolean().default(true),
  targets: z.array(targetSchema).min(1).max(200),
});

export const saveScheduleSchema = scheduleFields.superRefine((value, context) => {
  const { start, end, level, recurrence, targets } = value;
  const problem = (path: string, message: string) =>
    context.addIssue({ code: 'custom', path: [path], message });
  if (end !== null && end <= start) problem('end', 'The end must be after the start');
  if (recurrence) {
    const { days, text } = longest(recurrence);
    if (end === null) problem('end', 'Something that repeats needs an end');
    else if (asUtc(end) - asUtc(start) > days * DAY_MS) {
      problem('end', `Something that repeats this way can last at most ${text}`);
    }
    if (level === 'takeover') problem('recurrence', 'A takeover happens once');
    const byWeekday = 'monthly' in recurrence && recurrence.monthly === 'weekday';
    if (byWeekday && Number(start.slice(8, 10)) > LAST_SAFE_DAY) {
      problem('recurrence', 'Not every month has a fifth weekday. Use the last one');
    }
    if (recurrence.until !== null && recurrence.until < start.slice(0, 10)) {
      problem('recurrence', 'The last date is before the start');
    }
  }
  if (new Set(targets.map(({ id }) => id)).size < targets.length) {
    problem('targets', 'A target occurs twice');
  }
});
export type SaveSchedule = z.infer<typeof saveScheduleSchema>;

/** Only a change that is complete in itself. The API checks the result as a whole. */
export const updateScheduleSchema = z
  .strictObject({
    ...scheduleFields.shape,
    // Without the defaults: what is left out stays as it is.
    level: scheduleLevelSchema,
    priority: scheduleFields.shape.priority.unwrap(),
    recurrence: saveRecurrenceSchema.nullable(),
    enabled: z.boolean(),
  })
  .partial();
export type UpdateSchedule = z.infer<typeof updateScheduleSchema>;

export const scheduleSchema = z.object({
  id: idSchema,
  name: z.string(),
  content: namedContentSchema,
  level: scheduleLevelSchema,
  priority: z.number().int(),
  timezone: z.string(),
  start: z.string(),
  end: z.string().nullable(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime().nullable(),
  recurrence: recurrenceSchema.nullable(),
  enabled: z.boolean(),
  /** Nothing of it is left in the future. */
  finished: z.boolean(),
  targets: z.array(targetSchema.extend({ name: z.string() })),
  createdAt: z.iso.datetime(),
});
export type Schedule = z.infer<typeof scheduleSchema>;

/** Nothing here stops a schedule from being saved, but somebody should know. */
export const scheduleWarningSchema = z.discriminatedUnion('type', [
  z.object({
    /** Another schedule with the same level and priority plays at the same time on a shared screen. */
    type: z.literal('overlap'),
    schedule: z.object({ id: idSchema, name: z.string() }),
    firstAt: z.iso.datetime(),
    /** True when this schedule plays during the overlap, false when the other one does. */
    wins: z.boolean(),
    screens: z.array(z.string()),
  }),
  z.object({
    /** These screens are in a place where the clock shows another time. */
    type: z.literal('other_timezone'),
    screens: z.array(z.string()),
  }),
  z.object({ type: z.literal('no_screens') }),
  z.object({ type: z.literal('finished') }),
]);
export type ScheduleWarning = z.infer<typeof scheduleWarningSchema>;

export const scheduleDetailSchema = scheduleSchema.extend({
  warnings: z.array(scheduleWarningSchema),
});
export type ScheduleDetail = z.infer<typeof scheduleDetailSchema>;

/** The schedule as it would be saved. `id` names the schedule that it would replace. */
export const checkScheduleSchema = z.strictObject({
  id: idSchema.optional(),
  schedule: saveScheduleSchema,
});
export type CheckSchedule = z.infer<typeof checkScheduleSchema>;

export const scheduleCheckSchema = z.object({ warnings: z.array(scheduleWarningSchema) });
export type ScheduleCheck = z.infer<typeof scheduleCheckSchema>;

const MAX_RANGE_MS = 32 * DAY_MS;

const rangeFields = z.strictObject({ from: z.iso.datetime(), to: z.iso.datetime() });
const inOrder = ({ from, to }: { from: string; to: string }) => {
  const length = Date.parse(to) - Date.parse(from);
  return length > 0 && length <= MAX_RANGE_MS;
};
const rangeProblem = { path: ['to'], message: 'Ask for more than nothing and at most 32 days' };

export const rangeQuerySchema = rangeFields.refine(inOrder, rangeProblem);
export type RangeQuery = z.infer<typeof rangeQuerySchema>;

export const calendarQuerySchema = rangeFields
  .extend({
    /** Only what is planned on this screen, also through its group. */
    playerId: idSchema.optional(),
  })
  .refine(inOrder, rangeProblem);
export type CalendarQuery = z.infer<typeof calendarQuerySchema>;

/** One time that a schedule plays. Schedules that are switched off are left out. */
export const calendarEntrySchema = z.object({
  scheduleId: idSchema,
  name: z.string(),
  content: namedContentSchema,
  level: scheduleLevelSchema,
  priority: z.number().int(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime().nullable(),
});
export type CalendarEntry = z.infer<typeof calendarEntrySchema>;
export const calendarSchema = z.array(calendarEntrySchema);

/** What one screen plays, after deciding which of everything planned wins. */
export const programSegmentSchema = z.object({
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  /** Null when there is nothing to show. */
  playing: z
    .object({
      level: programLevelSchema,
      content: namedContentSchema,
      /** Null for default and fallback content. */
      scheduleId: idSchema.nullable(),
    })
    .nullable(),
});
export type ProgramSegment = z.infer<typeof programSegmentSchema>;
export const programSchema = z.array(programSegmentSchema);

/** What plays when nothing is planned: of a screen itself, else of its group, else of the tenant. */
export const defaultScopeSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('player'), id: idSchema }),
  z.strictObject({ type: z.literal('screen_group'), id: idSchema }),
  z.strictObject({ type: z.literal('tenant') }),
]);
export type DefaultScope = z.infer<typeof defaultScopeSchema>;

export const saveDefaultContentSchema = z.strictObject({
  scope: defaultScopeSchema,
  /** Null takes the choice away. */
  content: contentRefSchema.nullable(),
});
export type SaveDefaultContent = z.infer<typeof saveDefaultContentSchema>;

export const defaultContentSchema = z.array(
  z.object({ scope: defaultScopeSchema, content: namedContentSchema }),
);
export type DefaultContent = z.infer<typeof defaultContentSchema>;
