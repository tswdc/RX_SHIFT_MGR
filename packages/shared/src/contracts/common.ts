import { z } from 'zod';
import { HEX_COLOR_PATTERN, HH_MM_PATTERN } from '../domain';

/** Calendar date "YYYY-MM-DD", interpreted in the pharmacy timezone (APP_TIMEZONE). */
export const localDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'Invalid date');

/** Wall-clock time "HH:MM" in the pharmacy timezone. */
export const timeOfDaySchema = z.string().regex(HH_MM_PATTERN, 'Use the 24-hour format HH:MM');

export const hexColorSchema = z.string().regex(HEX_COLOR_PATTERN, 'Use a hex color like #F59E0B');

export const headcountSchema = z.coerce
  .number()
  .int('Headcount must be a whole number')
  .min(1, 'At least one pharmacist is required')
  .max(50, 'Headcount is limited to 50');

/** Inclusive local date range, at most `maxDays` long. */
export const dateRangeSchema = (maxDays: number) =>
  z
    .object({ from: localDateSchema, to: localDateSchema })
    .refine(({ from, to }) => from <= to, {
      message: '"from" must not be after "to"',
      path: ['to'],
    })
    .refine(({ from, to }) => (Date.parse(to) - Date.parse(from)) / 86_400_000 < maxDays, {
      message: `The range is limited to ${maxDays} days`,
      path: ['to'],
    });

export const booleanQuerySchema = z.enum(['true', 'false']).transform((value) => value === 'true');
