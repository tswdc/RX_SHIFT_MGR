import { TZDate } from '@date-fns/tz';
import { addDays, format } from 'date-fns';
import { th } from 'date-fns/locale/th';
import { env } from '../config/env';

const MS_PER_HOUR = 3_600_000;
export const hours = (count: number): number => count * MS_PER_HOUR;

function parseLocalDate(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return [y, m - 1, d];
}

function parseTime(time: string): [number, number] {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return [h, m];
}

/** The instant of a local date + "HH:MM" wall-clock time in the pharmacy timezone. */
export function zonedInstant(date: string, time: string, timeZone = env.APP_TIMEZONE): Date {
  const [y, mo, d] = parseLocalDate(date);
  const [h, mi] = parseTime(time);
  return new Date(new TZDate(y, mo, d, h, mi, timeZone).getTime());
}

/**
 * Start/end instants of a shift on a local date. An end time at or before the
 * start (e.g. 16:00 → 00:00) rolls over to the next day.
 */
export function shiftWindow(
  date: string,
  startTime: string,
  endTime: string,
  timeZone = env.APP_TIMEZONE,
): { start: Date; end: Date } {
  const start = zonedInstant(date, startTime, timeZone);
  let end = zonedInstant(date, endTime, timeZone);
  if (end <= start) end = zonedInstant(addLocalDays(date, 1), endTime, timeZone);
  return { start, end };
}

/** Half-open instant range [from 00:00, day after `to` 00:00) for an inclusive local date range. */
export function localRange(
  from: string,
  to: string,
  timeZone = env.APP_TIMEZONE,
): { start: Date; end: Date } {
  return {
    start: zonedInstant(from, '00:00', timeZone),
    end: zonedInstant(addLocalDays(to, 1), '00:00', timeZone),
  };
}

export function addLocalDays(date: string, days: number): string {
  const [y, m, d] = parseLocalDate(date);
  return format(addDays(new Date(Date.UTC(y, m, d) + 12 * MS_PER_HOUR), days), 'yyyy-MM-dd');
}

/** Day of week (0 = Sunday) of a local date. */
export function localWeekday(date: string): number {
  const [y, m, d] = parseLocalDate(date);
  return new Date(Date.UTC(y, m, d)).getUTCDay();
}

/** Local "YYYY-MM-DD" and "HH:MM" of an instant in the pharmacy timezone. */
export function toLocalParts(
  instant: Date,
  timeZone = env.APP_TIMEZONE,
): { date: string; time: string } {
  const local = new TZDate(instant.getTime(), timeZone);
  return { date: format(local, 'yyyy-MM-dd'), time: format(local, 'HH:mm') };
}

export function todayLocal(timeZone = env.APP_TIMEZONE): string {
  return toLocalParts(new Date(), timeZone).date;
}

/** date-fns `format` with Thai day/month names and the "yyyy" token as a Buddhist Era year (CE + 543). */
function formatBE(date: Date, pattern: string): string {
  return format(date, pattern.replace('yyyy', `'${date.getFullYear() + 543}'`), { locale: th });
}

/** "Tue 10 Nov 2569, 08:00" for emails (Buddhist Era year). */
export function formatInstant(instant: Date, timeZone = env.APP_TIMEZONE): string {
  return formatBE(new TZDate(instant.getTime(), timeZone), 'EEE d MMM yyyy, HH:mm');
}

/** "Tue 10 Nov 2569, 08:00–16:00" for emails (Buddhist Era year). */
export function formatShiftWindow(start: Date, end: Date, timeZone = env.APP_TIMEZONE): string {
  const s = new TZDate(start.getTime(), timeZone);
  const e = new TZDate(end.getTime(), timeZone);
  const sameDay = format(s, 'yyyy-MM-dd') === format(e, 'yyyy-MM-dd');
  // A shift ending exactly at midnight reads as "16:00–00:00", not as a second date.
  const endsAtMidnight = format(e, 'HH:mm') === '00:00' && e.getTime() - s.getTime() <= 86_400_000;
  const endLabel = sameDay || endsAtMidnight ? format(e, 'HH:mm') : formatBE(e, 'EEE d MMM HH:mm');
  return `${formatBE(s, 'EEE d MMM yyyy, HH:mm')}–${endLabel}`;
}

export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date, gapMs = 0): boolean {
  return aStart.getTime() < bEnd.getTime() + gapMs && bStart.getTime() < aEnd.getTime() + gapMs;
}
