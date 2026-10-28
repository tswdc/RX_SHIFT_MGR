import type { MyAssignmentDto } from '@rx/shared';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  addDays,
  addMonths,
  format,
  formatShiftTime,
  isSameDay,
  monthEnd,
  monthStart,
  now,
  parseISO,
  weekStart,
} from '@/lib/dates';
import { cn } from '@/lib/utils';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function MyShiftsCalendar({
  assignments,
  renderDay,
}: {
  assignments: MyAssignmentDto[];
  /** Rendered below the grid for the selected day. */
  renderDay: (day: Date, assignments: MyAssignmentDto[]) => React.ReactNode;
}) {
  const today = now();
  const [month, setMonth] = useState<Date>(() => {
    const first = assignments[0];
    return monthStart(first ? parseISO(first.shift.startTime) : today);
  });
  const [selected, setSelected] = useState<Date>(() => {
    const first = assignments[0];
    return first ? parseISO(first.shift.startTime) : today;
  });

  const cells = useMemo(() => {
    const start = weekStart(monthStart(month));
    const end = monthEnd(month);
    const out: Date[] = [];
    for (let d = start; d <= end || out.length % 7 !== 0; d = addDays(d, 1)) out.push(d);
    return out;
  }, [month]);

  const forDay = (day: Date) =>
    assignments.filter((a) => isSameDay(parseISO(a.shift.startTime), day));

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-3">
        <div className="mb-2 flex items-center justify-between">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous month"
            onClick={() => setMonth((m) => addMonths(m, -1))}
          >
            <ChevronLeft />
          </Button>
          <div className="font-semibold">{format(month, 'MMMM yyyy')}</div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next month"
            onClick={() => setMonth((m) => addMonths(m, 1))}
          >
            <ChevronRight />
          </Button>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
          {WEEKDAYS.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>

        <div className="mt-1 grid grid-cols-7 gap-1">
          {cells.map((day) => {
            const shifts = forDay(day);
            const inMonth = day.getMonth() === month.getMonth();
            const isSelected = isSameDay(day, selected);
            return (
              <button
                key={day.toISOString()}
                type="button"
                onClick={() => setSelected(day)}
                aria-pressed={isSelected}
                className={cn(
                  'flex min-h-16 min-w-0 flex-col items-stretch gap-1 rounded-md border p-1 text-sm transition-colors hover:bg-accent md:min-h-24',
                  !inMonth && 'text-muted-foreground opacity-50',
                  isSameDay(day, today) && 'border-primary',
                  isSelected && 'bg-accent ring-2 ring-primary',
                )}
              >
                <span className="text-center">{format(day, 'd')}</span>
                <span className="flex w-full flex-col gap-0.5">
                  {shifts.map((a) => (
                    <span
                      key={a.id}
                      className="block overflow-hidden rounded border-l-4 bg-muted px-1 py-0.5 text-left text-[10px] leading-tight text-foreground md:text-xs"
                      style={{ borderLeftColor: a.shift.tag.colorCode }}
                      title={`${a.shift.tag.name} ${formatShiftTime(a.shift.startTime, a.shift.endTime)}`}
                    >
                      <span className="block truncate font-medium">{a.shift.tag.name}</span>
                      <span className="block truncate text-muted-foreground">
                        {formatShiftTime(a.shift.startTime, a.shift.endTime)}
                      </span>
                    </span>
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </Card>

      <div>
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">
          {format(selected, 'EEEE d MMMM')}
        </h2>
        {renderDay(selected, forDay(selected))}
      </div>
    </div>
  );
}
