import { z } from 'zod';
import { idSchema, nameSchema } from './common.js';
import { contentRefSchema, namedContentSchema } from './content.js';
import { targetSchema } from './schedules.js';

export const MAX_TRIGGERS = 100;

/**
 * The pins of a Raspberry Pi that can have a button or sensor, by their GPIO number, and the key that
 * the player hears. The installer (deploy/player/install.sh) has the same list. No keyboard has these
 * keys, and the pins have no other use on a Pi without extra boards.
 */
export const PIN_KEYS = {
  5: 'F13',
  6: 'F14',
  12: 'F15',
  13: 'F16',
  16: 'F17',
  17: 'F18',
  19: 'F19',
  20: 'F20',
  22: 'F21',
  23: 'F22',
  24: 'F23',
  25: 'F24',
} as const;
export const PINS = Object.keys(PIN_KEYS).map(Number);

const pinSchema = z
  .number()
  .int()
  .refine((pin) => pin in PIN_KEYS, 'This pin cannot be used');

/** The name of a key as browsers know it (`KeyboardEvent.code`), wherever its letter is. */
const keyCodeSchema = z.string().regex(/^[A-Z][A-Za-z0-9]{1,29}$/, 'Use the code of a key');

export const triggerInputSchema = z.discriminatedUnion('type', [
  /** A USB button that acts as a keyboard, a remote control or a real keyboard. */
  z.strictObject({ type: z.literal('key'), code: keyCodeSchema }),
  /** A button or sensor on the pins of the Pi itself. */
  z.strictObject({ type: z.literal('pin'), pin: pinSchema }),
]);
export type TriggerInput = z.infer<typeof triggerInputSchema>;

/** What the player hears. */
export const keyOf = (input: TriggerInput): string =>
  input.type === 'key' ? input.code : PIN_KEYS[input.pin as keyof typeof PIN_KEYS];

export const saveTriggerSchema = z
  .strictObject({
    name: nameSchema,
    input: triggerInputSchema,
    /** A playlist plays once. */
    content: contentRefSchema,
    /** How long a layout stays after the last signal or touch. */
    seconds: z.number().int().min(5).max(3_600),
    enabled: z.boolean(),
    targets: z.array(targetSchema).min(1).max(200),
  })
  .refine(({ targets }) => new Set(targets.map(({ id }) => id)).size === targets.length, {
    path: ['targets'],
    message: 'A target occurs twice',
  });
export type SaveTrigger = z.infer<typeof saveTriggerSchema>;

/** A button or sensor that makes screens show something. */
export const triggerSchema = z.object({
  id: idSchema,
  name: z.string(),
  input: triggerInputSchema,
  content: namedContentSchema,
  seconds: z.number().int(),
  enabled: z.boolean(),
  targets: z.array(targetSchema.extend({ name: z.string() })),
  createdAt: z.iso.datetime(),
});
export type Trigger = z.infer<typeof triggerSchema>;
export const triggersSchema = z.array(triggerSchema);
