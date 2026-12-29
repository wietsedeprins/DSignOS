import { z } from 'zod';

export const idSchema = z.uuid();

export const nameSchema = z.string().trim().min(1).max(120);

export const colorSchema = z.string().regex(/^#[0-9a-f]{6}$/, 'Use a colour such as #1a2b3c');

/** Addresses are compared without case, so they are also stored in lower case. */
export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const timezoneSchema = z
  .string()
  .max(64)
  .refine(isIanaTimezone, 'Must be an IANA timezone, such as Europe/Brussels');

function isIanaTimezone(value: string): boolean {
  // Offsets such as +01:00 are accepted by Intl, but they do not follow daylight saving time.
  if (!/^[A-Za-z]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Query string of every list. Pass `nextCursor` of the previous page as `cursor`. */
export const pageQuerySchema = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type PageQuery = z.infer<typeof pageQuerySchema>;

export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
