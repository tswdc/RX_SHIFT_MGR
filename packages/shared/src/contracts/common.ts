import { z } from 'zod';
import { HEX_COLOR_PATTERN, HH_MM_PATTERN } from '../domain';

/** Calendar date "YYYY-MM-DD", interpreted in the pharmacy timezone (APP_TIMEZONE). */
export const localDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'ใช้รูปแบบ YYYY-MM-DD')
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'วันที่ไม่ถูกต้อง');

/** Wall-clock time "HH:MM" in the pharmacy timezone. */
export const timeOfDaySchema = z.string().regex(HH_MM_PATTERN, 'ใช้รูปแบบ 24 ชั่วโมง HH:MM');

export const hexColorSchema = z.string().regex(HEX_COLOR_PATTERN, 'ใช้รหัสสี hex เช่น #F59E0B');

export const headcountSchema = z.coerce
  .number()
  .int('จำนวนคนต้องเป็นจำนวนเต็ม')
  .min(1, 'ต้องมีเภสัชกรอย่างน้อยหนึ่งคน')
  .max(50, 'จำนวนคนจำกัดไม่เกิน 50 คน');

/** Inclusive local date range, at most `maxDays` long. */
export const dateRangeSchema = (maxDays: number) =>
  z
    .object({ from: localDateSchema, to: localDateSchema })
    .refine(({ from, to }) => from <= to, {
      message: 'วันที่เริ่มต้นต้องไม่อยู่หลังวันที่สิ้นสุด',
      path: ['to'],
    })
    .refine(({ from, to }) => (Date.parse(to) - Date.parse(from)) / 86_400_000 < maxDays, {
      message: `ช่วงเวลาจำกัดไม่เกิน ${maxDays} วัน`,
      path: ['to'],
    });

export const booleanQuerySchema = z.enum(['true', 'false']).transform((value) => value === 'true');
