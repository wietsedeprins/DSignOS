import { z } from 'zod';
import { idSchema, nameSchema } from './common.js';
import { targetSchema } from './schedules.js';
import { clockSchema, hoursFields, whenSchema } from './when.js';

/** Not later than the start means: on the next day. So 00:00 to 00:00 is a whole day. */
const periodFields = { startTime: clockSchema, endTime: clockSchema };

const exceptionFields = z.strictObject({
  name: z.string().trim().max(120).default(''),
  firstDate: z.iso.date(),
  lastDate: z.iso.date(),
  /** Empty when it is closed. */
  periods: z.array(z.strictObject(periodFields)).max(4),
});

/** When the screens of a place are on, by the clock of that place. */
export const openingHoursSchema = z.strictObject({
  week: z.array(z.strictObject({ weekdays: hoursFields.weekdays, ...periodFields })).max(28),
  /** A public holiday in Belgium has the hours of its weekday, or is closed. */
  holidays: z.enum(['usual', 'closed']),
  /** Days that differ. Of two for the same day, the shortest counts. */
  exceptions: z
    .array(
      exceptionFields.refine(({ firstDate, lastDate }) => lastDate >= firstDate, {
        path: ['lastDate'],
        message: 'The last date is before the first',
      }),
    )
    .max(100),
});
export type OpeningHours = z.infer<typeof openingHoursSchema>;

/** A part of the night, for what may not disturb the opening hours. */
export const nightHoursSchema = z
  .strictObject(periodFields)
  .refine(({ startTime, endTime }) => startTime !== endTime, {
    path: ['endTime'],
    message: 'The end must differ from the start',
  });
export type NightHours = z.infer<typeof nightHoursSchema>;

/** Which hours a screen follows. A location without hours is always open. */
export const screenHoursSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('location') }),
  z.strictObject({ mode: z.literal('always') }),
  z.strictObject({ mode: z.literal('own'), hours: openingHoursSchema }),
]);
export type ScreenHours = z.infer<typeof screenHoursSchema>;

/**
 * How a screen goes off. cec: the television gets a command over the HDMI cable. signal: the picture
 * stops, and most monitors then go to sleep. black: only a black picture.
 */
export const tvOffSchema = z.enum(['cec', 'signal', 'black']);
export type TvOff = z.infer<typeof tvOffSchema>;

export const MAX_MOMENTS = 100;

export const momentActionSchema = z.discriminatedUnion('type', [
  /** Of the player, in percent. */
  z.strictObject({ type: z.literal('volume'), volume: z.number().int().min(0).max(100) }),
  /** The television shows another device, such as a decoder during a match. */
  z.strictObject({ type: z.literal('input'), hdmi: z.number().int().min(1).max(4) }),
]);
export type MomentAction = z.infer<typeof momentActionSchema>;

export const saveMomentSchema = z
  .strictObject({
    name: nameSchema,
    action: momentActionSchema,
    when: z
      .strictObject(hoursFields)
      .refine(({ firstDate, lastDate }) => !firstDate || !lastDate || lastDate >= firstDate, {
        path: ['lastDate'],
        message: 'The last date is before the first',
      }),
    enabled: z.boolean(),
    targets: z.array(targetSchema).min(1).max(200),
  })
  .refine(({ targets }) => new Set(targets.map(({ id }) => id)).size === targets.length, {
    path: ['targets'],
    message: 'A target occurs twice',
  });
export type SaveMoment = z.infer<typeof saveMomentSchema>;

/** Hours in which a television sounds different or shows something else. The newest one counts. */
export const momentSchema = z.object({
  id: idSchema,
  name: z.string(),
  action: momentActionSchema,
  when: whenSchema,
  enabled: z.boolean(),
  targets: z.array(targetSchema.extend({ name: z.string() })),
  createdAt: z.iso.datetime(),
});
export type Moment = z.infer<typeof momentSchema>;
export const momentsSchema = z.array(momentSchema);
