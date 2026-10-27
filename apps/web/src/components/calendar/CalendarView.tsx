import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import interactionPlugin from '@fullcalendar/react/interaction';
import timeGridPlugin from '@fullcalendar/react/timegrid';
import classicThemePlugin from '@fullcalendar/react/themes/classic';
import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/classic/theme.css';
import '@fullcalendar/react/themes/classic/palette.css';
import type { ShiftDto } from '@rx/shared';
import { useMemo } from 'react';
import { AvatarStack } from '@/components/ui/avatar-stack';
import { useIsDesktop } from '@/hooks/useMediaQuery';
import { config } from '@/lib/config';
import { cn } from '@/lib/utils';

interface CalendarViewProps {
  shifts: ShiftDto[];
  meId: string | undefined;
  onSelectShift: (shift: ShiftDto) => void;
  /** Visible range as pharmacy-timezone dates "yyyy-MM-dd"; `end` is exclusive. */
  onRangeChange: (start: string, end: string) => void;
  onDateClick?: (date: string) => void;
}

/**
 * FullCalendar grid. Desktop gets Month/Week; phones get a compact single-day
 * timeline. Each event shows the live capacity badge and stacked avatars.
 */
export function CalendarView({
  shifts,
  meId,
  onSelectShift,
  onRangeChange,
  onDateClick,
}: CalendarViewProps) {
  const isDesktop = useIsDesktop();
  const byId = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);

  const events = useMemo(
    () =>
      shifts.map((shift) => ({
        id: shift.id,
        title: shift.tag.name,
        start: shift.startTime,
        end: shift.endTime,
        color: shift.tag.colorCode,
      })),
    [shifts],
  );

  return (
    <div className="rx-calendar rounded-xl border bg-card p-2 md:p-4">
      <FullCalendar
        key={isDesktop ? 'desktop' : 'mobile'}
        plugins={[classicThemePlugin, dayGridPlugin, timeGridPlugin, interactionPlugin]}
        initialView={isDesktop ? 'dayGridMonth' : 'timeGridDay'}
        headerToolbar={
          isDesktop
            ? { start: 'prev,next today', center: 'title', end: 'dayGridMonth,timeGridWeek' }
            : { start: 'prev,next', center: 'title', end: 'today' }
        }
        timeZone={config.timeZone}
        firstDay={1}
        eventDisplay="block"
        height="auto"
        dayMaxEvents={4}
        allDaySlot={false}
        scrollTime="07:00:00"
        nowIndicator
        eventTimeFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
        slotHeaderFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
        events={events}
        datesSet={(info) => onRangeChange(info.startStr.slice(0, 10), info.endStr.slice(0, 10))}
        dateClick={onDateClick ? (info) => onDateClick(info.dateStr.slice(0, 10)) : undefined}
        eventClick={(info) => {
          const shift = byId.get(info.event.id);
          if (shift) onSelectShift(shift);
        }}
        eventContent={(info) => {
          const shift = byId.get(info.event.id);
          if (!shift) return info.event.title;
          return (
            <div className="flex w-full min-w-0 flex-col gap-0.5 overflow-hidden p-0.5 text-white">
              <div className="flex items-center justify-between gap-1">
                <span className="truncate text-xs font-semibold">
                  {info.timeText} {shift.tag.name}
                </span>
                {shift.assignments.some((a) => a.userId === meId) && (
                  <span className="shrink-0 rounded bg-white px-1 text-[10px] font-bold text-slate-900">
                    You
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span
                  className={cn(
                    'rounded bg-white/90 px-1 text-[10px] leading-4 font-semibold',
                    shift.staffingStatus === 'UNDERSTAFFED' ? 'text-orange-700' : 'text-slate-900',
                  )}
                >
                  {shift.assignedCount}/{shift.requiredStaffCount} Pharmacists
                </span>
                <AvatarStack
                  people={shift.assignments.map((a) => ({ id: a.userId, name: a.fullName }))}
                  max={3}
                />
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}
