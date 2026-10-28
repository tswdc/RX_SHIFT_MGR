import { TZDate } from '@date-fns/tz';
import {
  addDays,
  addMonths,
  endOfMonth,
  format as formatGregorian,
  isSameDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { th } from 'date-fns/locale/th';
import { config } from './config';

/*
 * Shifts are defined in the pharmacy's timezone (APP_TIMEZONE on the API), so
 * every date shown or picked here is in that zone too, not the device's: a
 * phone set to another timezone still sees "08:00–16:00" for the Morning Shift.
 * TZDate makes date-fns calculate and format in that zone.
 */

/** A timestamp from the API as a date in the pharmacy timezone. */
export const parseISO = (iso: string): TZDate => new TZDate(iso, config.timeZone);

/** The current moment in the pharmacy timezone. */
export const now = (): TZDate => TZDate.tz(config.timeZone);

/** Calendar date "yyyy-MM-dd" in the pharmacy timezone, for API range queries. */
export const toLocalDate = (date: Date): string =>
  formatGregorian(new TZDate(date.getTime(), config.timeZone), 'yyyy-MM-dd');

/** Noon of a "yyyy-MM-dd" date in the pharmacy timezone (noon avoids DST edges). */
export const fromLocalDate = (value: string): TZDate =>
  new TZDate(`${value}T12:00:00`, config.timeZone);

/**
 * date-fns `format` for display: Thai day/month names, and the "yyyy" token
 * prints the Thai Buddhist Era year (CE + 543). Use `formatGregorian` for API values like "yyyy-MM-dd".
 */
export const format = (date: Date, pattern: string): string =>
  formatGregorian(date, pattern.replace('yyyy', `'${date.getFullYear() + 543}'`), { locale: th });

export const weekStart = (date: Date): Date => startOfWeek(date, { weekStartsOn: 1 });

export const monthStart = (date: Date): Date => startOfMonth(date);
export const monthEnd = (date: Date): Date => endOfMonth(date);

export function formatShiftTime(startIso: string, endIso: string): string {
  return `${format(parseISO(startIso), 'HH:mm')}–${format(parseISO(endIso), 'HH:mm')}`;
}

export function formatShiftDate(startIso: string): string {
  return format(parseISO(startIso), 'EEE d MMM');
}

export function formatShiftFull(startIso: string, endIso: string): string {
  return `${formatShiftDate(startIso)}, ${formatShiftTime(startIso, endIso)}`;
}

export const days = (from: Date, count: number): Date[] =>
  Array.from({ length: count }, (_, i) => addDays(from, i));

export { addDays, addMonths, formatGregorian, isSameDay };
