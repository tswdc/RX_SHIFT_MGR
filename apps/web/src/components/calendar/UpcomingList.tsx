import type { ShiftDto } from '@rx/shared';
import { CalendarX } from 'lucide-react';
import { ShiftCard } from '@/components/shifts/ShiftCard';
import { EmptyState } from '@/components/ui/misc';
import { format, parseISO } from '@/lib/dates';

interface UpcomingListProps {
  shifts: ShiftDto[];
  meId: string | undefined;
  onSelectShift: (shift: ShiftDto) => void;
}

/** Shifts from today onward, grouped by day; days without shifts are skipped. */
export function UpcomingList({ shifts, meId, onSelectShift }: UpcomingListProps) {
  const groups = new Map<string, { day: Date; shifts: ShiftDto[] }>();
  for (const shift of [...shifts].sort((a, b) => a.startTime.localeCompare(b.startTime))) {
    const day = parseISO(shift.startTime);
    const key = format(day, 'yyyy-MM-dd');
    const group = groups.get(key);
    if (group) group.shifts.push(shift);
    else groups.set(key, { day, shifts: [shift] });
  }

  if (groups.size === 0) {
    return (
      <EmptyState icon={<CalendarX />} title="ไม่มีเวรที่กำลังจะมาถึง">
        ไม่มีเวรที่กำหนดไว้ใน 12 เดือนข้างหน้า
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {[...groups.entries()].map(([key, group]) => (
        <section key={key} aria-label={format(group.day, 'EEEE d MMMM yyyy')}>
          <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
            {format(group.day, 'EEEE d MMMM yyyy')}
          </h2>
          <div className="flex flex-col gap-2">
            {group.shifts.map((shift) => (
              <ShiftCard key={shift.id} shift={shift} meId={meId} onSelect={onSelectShift} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
