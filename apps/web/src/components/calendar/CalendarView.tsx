import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import interactionPlugin from '@fullcalendar/react/interaction';
import timeGridPlugin from '@fullcalendar/react/timegrid';
import classicThemePlugin from '@fullcalendar/react/themes/classic';
import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/classic/theme.css';
import '@fullcalendar/react/themes/classic/palette.css';
import type { ShiftDto } from '@rx/shared';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AvatarStack } from '@/components/ui/avatar-stack';
import { useIsDesktop } from '@/hooks/useMediaQuery';
import { config } from '@/lib/config';
import { cn, firstName } from '@/lib/utils';

interface CalendarViewProps {
  shifts: ShiftDto[];
  meId: string | undefined;
  onSelectShift: (shift: ShiftDto) => void;
  /** Visible range as pharmacy-timezone dates "yyyy-MM-dd"; `end` is exclusive. */
  onRangeChange: (start: string, end: string) => void;
  onDateClick?: (date: string) => void;
  /** Show assigned pharmacists' first names instead of initials avatars. */
  showFirstNames?: boolean;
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
  showFirstNames = false,
}: CalendarViewProps) {
  const isDesktop = useIsDesktop();
  // Desktop month view: show every event, and shrink the whole grid to fit the viewport height
  // (rather than hiding events behind "+more"). Week/day views scroll inside a viewport-high box.
  const wrapRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [availHeight, setAvailHeight] = useState<number | null>(null);
  const [naturalHeight, setNaturalHeight] = useState(0);
  const [viewType, setViewType] = useState('');
  const monthFit = isDesktop && viewType === 'dayGridMonth';
  useLayoutEffect(() => {
    if (!isDesktop) {
      setAvailHeight(null);
      return;
    }
    const measure = () => {
      const top = wrapRef.current?.getBoundingClientRect().top ?? 0;
      // 2rem of page padding below the card.
      setAvailHeight(Math.max(window.innerHeight - top - 32, 360));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [isDesktop]);
  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setNaturalHeight(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const CHROME = 34; // card padding (2 × 1rem) + border
  const MIN_SCALE = 0.8; // below this the page scrolls instead of making text unreadable
  const scale =
    monthFit && availHeight && naturalHeight
      ? Math.min(1, Math.max(MIN_SCALE, (availHeight - CHROME) / naturalHeight))
      : 1;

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
    <div
      ref={wrapRef}
      className="rx-calendar rounded-xl border bg-card p-2 md:p-4"
      style={
        monthFit
          ? scale < 1
            ? { height: naturalHeight * scale + CHROME, overflow: 'hidden' }
            : undefined
          : isDesktop && availHeight
            ? { height: availHeight }
            : undefined
      }
    >
      <div
        ref={innerRef}
        style={
          monthFit
            ? {
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
                width: `${100 / scale}%`,
              }
            : { height: '100%' }
        }
      >
        <FullCalendar
          key={isDesktop ? 'desktop' : 'mobile'}
          plugins={[classicThemePlugin, dayGridPlugin, timeGridPlugin, interactionPlugin]}
          initialView={isDesktop ? 'dayGridMonth' : 'timeGridDay'}
          headerToolbar={
            isDesktop
              ? { start: 'prev,next today', center: 'title', end: 'dayGridMonth,timeGridWeek' }
              : { start: 'prev,next', center: 'title', end: 'today' }
          }
          todayText="วันนี้"
          monthText="เดือน"
          weekTextLong="สัปดาห์"
          dayText="วัน"
          timeZone={config.timeZone}
          firstDay={1}
          eventDisplay="block"
          height={monthFit || !isDesktop ? 'auto' : '100%'}
          dayMaxEvents={false}
          allDaySlot={false}
          scrollTime="07:00:00"
          nowIndicator
          eventTimeFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
          slotHeaderFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
          events={events}
          datesSet={(info) => {
            setViewType(info.view.type);
            onRangeChange(info.startStr.slice(0, 10), info.endStr.slice(0, 10));
          }}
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
                  <span className="truncate text-base font-semibold">
                    {info.timeText} {shift.tag.name}
                  </span>
                  {shift.assignments.some((a) => a.userId === meId) && (
                    <span className="shrink-0 rounded bg-white px-1 text-lg font-bold text-slate-900">
                      คุณ
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <span
                    className={cn(
                      'rounded bg-white/90 px-1.5 text-sm leading-5 font-semibold',
                      shift.staffingStatus === 'UNDERSTAFFED'
                        ? 'text-orange-700'
                        : 'text-slate-900',
                    )}
                  >
                    {shift.assignedCount}/{shift.requiredStaffCount} เภสัชกร
                  </span>
                  {showFirstNames ? (
                    <span className="text-lg leading-5 font-medium break-words">
                      {shift.assignments.map((a) => firstName(a.fullName)).join(', ')}
                    </span>
                  ) : (
                    <AvatarStack
                      people={shift.assignments.map((a) => ({ id: a.userId, name: a.fullName }))}
                      max={3}
                    />
                  )}
                </div>
              </div>
            );
          }}
        />
      </div>
    </div>
  );
}
