import { z } from 'zod';

export const clockSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 17:00');

/** Days and hours by the clock of the screen, so they also count without a connection. */
export const hoursFields = {
  /** 1 is Monday and 7 is Sunday. */
  weekdays: z
    .array(z.number().int().min(1).max(7))
    .min(1)
    .max(7)
    .overwrite((days) => [...new Set(days)].sort()),
  startTime: clockSchema,
  /** Not later than the start means: on the next day. So 00:00 to 00:00 is a whole day. */
  endTime: clockSchema,
  /** The first and the last date on which it may start, or null for no limit. */
  firstDate: z.iso.date().nullable(),
  lastDate: z.iso.date().nullable(),
};

/** When something in a playlist, or a file itself, may be shown. */
export const whenSchema = z.object({
  weekdays: z.array(z.number().int()),
  startTime: z.string(),
  endTime: z.string(),
  firstDate: z.string().nullable(),
  lastDate: z.string().nullable(),
});
export type When = z.infer<typeof whenSchema>;

/** Always is the same as no limit, so it is only stored in one way: null. */
const isAlways = ({ weekdays, startTime, endTime, firstDate, lastDate }: When) =>
  weekdays.length === 7 &&
  startTime === '00:00' &&
  endTime === '00:00' &&
  firstDate === null &&
  lastDate === null;

export const saveWhenSchema = z
  .strictObject(hoursFields)
  .refine(({ firstDate, lastDate }) => !firstDate || !lastDate || lastDate >= firstDate, {
    path: ['lastDate'],
    message: 'The last date is before the first',
  })
  .nullable()
  .transform((when) => (when === null || isAlways(when) ? null : when));
