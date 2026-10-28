import type { ShiftDto } from '@rx/shared';
import { api } from '@/lib/api';
import {
  addDays,
  addMonths,
  format,
  formatShiftTime,
  monthEnd,
  monthStart,
  parseISO,
  toLocalDate,
  weekStart,
  fromLocalDate,
} from '@/lib/dates';
import { firstName } from '@/lib/utils';

export const MAX_EXPORT_MONTHS = 12;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** First day of each month from (fromYear, fromMonth) to (toYear, toMonth), inclusive; months are 0-based, years CE. */
export function monthsBetween(
  fromYear: number,
  fromMonth: number,
  toYear: number,
  toMonth: number,
): Date[] {
  const count = (toYear - fromYear) * 12 + (toMonth - fromMonth) + 1;
  const first = fromLocalDate(`${fromYear}-${String(fromMonth + 1).padStart(2, '0')}-01`);
  return Array.from({ length: Math.max(count, 0) }, (_, i) => addMonths(first, i));
}

const WEEKDAYS = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์', 'อาทิตย์'];

function monthPage(month: Date, shifts: ShiftDto[]): string {
  const byDay = new Map<string, ShiftDto[]>();
  for (const shift of shifts) {
    const key = toLocalDate(parseISO(shift.startTime));
    byDay.set(key, [...(byDay.get(key) ?? []), shift]);
  }

  const gridStart = weekStart(monthStart(month));
  const gridEnd = addDays(weekStart(monthEnd(month)), 6);
  const dayCount = Math.round((gridEnd.getTime() - gridStart.getTime()) / 86_400_000) + 1;
  const cells = Array.from({ length: dayCount }, (_, i) => {
    const day = addDays(gridStart, i);
    const inMonth = day.getMonth() === month.getMonth();
    const items = (byDay.get(toLocalDate(day)) ?? [])
      .slice()
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .map((s) => {
        const names = s.assignments.map((a) => escapeHtml(firstName(a.fullName))).join(', ');
        return `<div class="shift" style="border-left-color:${escapeHtml(s.tag.colorCode)}">
          <b>${escapeHtml(s.tag.name)}</b> ${formatShiftTime(s.startTime, s.endTime)}
          <div class="names">${names || '—'}</div></div>`;
      })
      .join('');
    return `<div class="cell${inMonth ? '' : ' out'}"><div class="d">${day.getDate()}</div>${items}</div>`;
  }).join('');

  return `<section>
    <h1>${format(month, 'MMMM yyyy')}</h1>
    <div class="grid" style="grid-template-rows:auto repeat(${dayCount / 7},minmax(0,1fr))">
      ${WEEKDAYS.map((w) => `<div class="wd">${w}</div>`).join('')}${cells}
    </div></section>`;
}

const STYLES = `
  @page { size: A4 landscape; margin: 8mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Sarabun','Noto Sans Thai','Leelawadee UI',Tahoma,sans-serif; margin: 0; color: #111; }
  section { display: flex; flex-direction: column; height: 193mm; page-break-after: always; overflow: hidden; }
  section:last-child { page-break-after: auto; }
  h1 { font-size: 16pt; margin: 0 0 4px; }
  .grid { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(7, 1fr); border-top: 1px solid #999; border-left: 1px solid #999; }
  .wd { background: #eee; font-size: 8pt; font-weight: 600; text-align: center; padding: 2px; border-right: 1px solid #999; border-bottom: 1px solid #999; }
  .cell { min-height: 0; overflow: hidden; padding: 2px; border-right: 1px solid #999; border-bottom: 1px solid #999; break-inside: avoid; }
  .cell.out { background: #f6f6f6; color: #999; }
  .d { font-size: calc(16pt)); font-weight: 600; }
  .shift { font-size: calc(30pt * var(--s, 1)); line-height: 1.25; border-left: 3px solid #888; padding-left: 3px; margin-top: 2px; }
  .names { font-size: calc(30pt * var(--s, 1)); }
`;

/** Loads every month in range (the API caps a request at 62 days) and prints one landscape page per month. */
export async function exportCalendarPdf(months: Date[]): Promise<void> {
  const lists = await Promise.all(
    months.map((m) =>
      api.get<ShiftDto[]>('/shifts', {
        from: toLocalDate(monthStart(m)),
        to: toLocalDate(monthEnd(m)),
      }),
    ),
  );
  const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>ตารางเวร</title>
    <style>${STYLES}</style></head><body>${months.map((m, i) => monthPage(m, lists[i] ?? [])).join('')}</body></html>`;

  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const cleanup = () => setTimeout(() => frame.remove(), 1000);
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) return cleanup();
    // Per month, use the largest text size at which no day overflows its cell, so the page is filled.
    for (const section of win.document.querySelectorAll<HTMLElement>('section')) {
      const cells = [...section.querySelectorAll<HTMLElement>('.cell')];
      const fits = (s: number) => {
        section.style.setProperty('--s', s.toFixed(3));
        return !cells.some((c) => c.scrollHeight > c.clientHeight + 1);
      };
      let lo = 0.3;
      let hi = 3;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
      fits(lo);
    }
    win.addEventListener('afterprint', cleanup);
    win.focus();
    win.print();
  };
  frame.srcdoc = html;
}
