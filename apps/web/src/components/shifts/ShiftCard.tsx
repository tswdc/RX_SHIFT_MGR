import type { ShiftDto } from '@rx/shared';
import { ArrowLeftRight } from 'lucide-react';
import { AvatarStack } from '@/components/ui/avatar-stack';
import { formatShiftTime } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { CapacityBadge } from './CapacityBadge';

/** One shift in the agenda list: never truncates the roster (names wrap). */
export function ShiftCard({
  shift,
  meId,
  onSelect,
}: {
  shift: ShiftDto;
  meId: string | undefined;
  onSelect: (shift: ShiftDto) => void;
}) {
  const mine = shift.assignments.some((a) => a.userId === meId);
  return (
    <button
      type="button"
      onClick={() => onSelect(shift)}
      className={cn(
        'flex min-h-tap w-full gap-3 rounded-xl border bg-card p-3 text-left transition-colors hover:bg-accent/50',
        mine && 'border-primary/50 ring-1 ring-primary/30',
      )}
    >
      <span
        className="w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: shift.tag.colorCode }}
        aria-hidden
      />
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            {shift.tag.name}
            {mine && <span className="ml-2 text-xs font-medium text-primary">คุณ</span>}
          </span>
          <CapacityBadge
            assigned={shift.assignedCount}
            required={shift.requiredStaffCount}
            compact
          />
        </span>
        <span className="text-sm text-muted-foreground">
          {formatShiftTime(shift.startTime, shift.endTime)}
        </span>
        {shift.assignments.length > 0 ? (
          <span className="flex items-center gap-2">
            <AvatarStack
              people={shift.assignments.map((a) => ({ id: a.userId, name: a.fullName }))}
              max={4}
            />
            <span className="text-sm">
              {shift.assignments.map((a, i) => (
                <span key={a.id}>
                  {i > 0 && ', '}
                  {a.fullName}
                  {a.isSwapped && (
                    <ArrowLeftRight
                      className="ml-0.5 inline size-3 text-swap-locked"
                      aria-label="แลกแล้ว"
                    />
                  )}
                </span>
              ))}
            </span>
          </span>
        ) : (
          <span className="text-sm text-understaffed">ยังไม่มีผู้ได้รับมอบหมาย</span>
        )}
      </span>
    </button>
  );
}
