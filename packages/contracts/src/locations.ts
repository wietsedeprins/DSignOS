import { z } from 'zod';
import { idSchema, nameSchema, timezoneSchema } from './common.js';

export const addressSchema = z.strictObject({
  street: z.string().trim().max(200).optional(),
  postalCode: z.string().trim().max(20).optional(),
  city: z.string().trim().max(100).optional(),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/, 'Use a two-letter country code, such as BE')
    .optional(),
});

export const locationTypeSchema = z.enum(['permanent', 'event', 'mobile']);

export const locationSchema = z.object({
  id: idSchema,
  name: z.string(),
  address: addressSchema,
  timezone: z.string(),
  locationType: locationTypeSchema,
  createdAt: z.iso.datetime(),
});
export type Location = z.infer<typeof locationSchema>;

export const createLocationSchema = z.strictObject({
  name: nameSchema,
  address: addressSchema.default({}),
  /** Defaults to the timezone of the tenant. */
  timezone: timezoneSchema.optional(),
  locationType: locationTypeSchema.default('permanent'),
});
export type CreateLocation = z.infer<typeof createLocationSchema>;

export const updateLocationSchema = z
  .strictObject({
    name: nameSchema,
    address: addressSchema,
    timezone: timezoneSchema,
    locationType: locationTypeSchema,
  })
  .partial();
export type UpdateLocation = z.infer<typeof updateLocationSchema>;
