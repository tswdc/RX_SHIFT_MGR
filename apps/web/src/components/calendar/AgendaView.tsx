import type { ShiftDto } from '@rx/shared';
import { CalendarX, ChevronLeft, ChevronRight } from 'lucide-react';
import { useRef } from 'react';
import { ShiftCard } from '@/components/shifts/ShiftCard';
import { EmptyState } from '@/components/ui/misc';
import { addDays, days, format, isSameDay, now, parseISO, weekStart } from '@/lib/dates';
import { cn } from '@/lib/utils';

interface AgendaViewProps {
  shifts: ShiftDto[];
  selectedDay: Date;
  onSelectDay: (day: Date) => void;
  meId: string | undefined;
  onSelectShift: (shift: ShiftDto) => void;
  /** Phones show one day at a time; desktop list mode shows the whole week. */
  singleDay: boolean;
}

const SWIPE_THRESHOLD_PX = 60;

/**
 * Mobile-first agenda: a sticky week ribbon to pick the day, horizontal swipe
 * to move a day back/forward, and full-width shift cards so multi-pharmacist
 * rosters never get truncated.
 */
export function AgendaView({
  shifts,
  selectedDay,
  onSelectDay,
  meId,
  onSelectShift,
  singleDay,
}: AgendaViewProps) {
  const week = days(weekStart(selectedDay), 7);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (t) touch.current = { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touch.current;
    const t = e.changedTouches[0];
    touch.current = null;
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy) * 1.5) {
      onSelectDay(addDays(selectedDay, dx < 0 ? 1 : -1));
    }
  };

  const shiftsOn = (day: Date) => shifts.filter((s) => isSameDay(parseISO(s.startTime), day));
  const shownDays = singleDay ? [selectedDay] : week;

  return (
    <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 -mx-4 border-b bg-background/95 px-2 pb-2 backdrop-blur md:static md:mx-0 md:rounded-xl md:border md:px-2 md:pt-2">
        <div className="flex items-center justify-between px-2 py-1">
          <button
            type="button"
            onClick={() => onSelectDay(addDays(selectedDay, -7))}
            className="grid size-tap place-items-center rounded-lg hover:bg-accent"
            aria-label="Previous week"
          >
            <ChevronLeft className="size-5" />
          </button>
          <span className="text-sm font-semibold">{format(week[0] as Date, 'MMMM yyyy')}</span>
          <button
            type="button"
            onClick={() => onSelectDay(addDays(selectedDay, 7))}
            className="grid size-tap place-items-center rounded-lg hover:bg-accent"
            aria-label="Next week"
          >
            <ChevronRight className="size-5" />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1" role="tablist" aria-label="Day">
          {week.map((day) => {
            const count = shiftsOn(day).length;
            const understaffed = shiftsOn(day).some((s) => s.staffingStatus === 'UNDERSTAFFED');
            const selected = isSameDay(day, selectedDay);
            return (
              <button
                key={day.toISOString()}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSelectDay(day)}
                className={cn(
                  'flex min-h-14 flex-col items-center justify-center rounded-lg text-xs',
                  selected ? 'bg-primary text-primary-foreground' : 'hover:bg-accent',
                  isSameDay(day, now()) && !selected && 'font-bold text-primary',
                )}
              >
                <span>{format(day, 'EEE')}</span>
                <span className="text-base font-semibold">{format(day, 'd')}</span>
                <span
                  className={cn(
                    'mt-0.5 size-1.5 rounded-full',
                    count === 0
                      ? 'bg-transparent'
                      : understaffed
                        ? 'bg-understaffed'
                        : selected
                          ? 'bg-primary-foreground'
                          : 'bg-fully-staffed',
                  )}
                  aria-hidden
                />
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-5">
        {shownDays.map((day) => {
          const list = shiftsOn(day);
          return (
            <section key={day.toISOString()} aria-label={format(day, 'EEEE d MMMM')}>
              <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
                {format(day, 'EEEE d MMMM')}
              </h2>
              {list.length === 0 ? (
                singleDay ? (
                  <EmptyState icon={<CalendarX />} title="No shifts on this day">
                    Swipe left or right to see other days.
                  </EmptyState>
                ) : (
                  <p className="text-sm text-muted-foreground">No shifts</p>
                )
              ) : (
                <div className="flex flex-col gap-2">
                  {list.map((shift) => (
                    <ShiftCard key={shift.id} shift={shift} meId={meId} onSelect={onSelectShift} />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
