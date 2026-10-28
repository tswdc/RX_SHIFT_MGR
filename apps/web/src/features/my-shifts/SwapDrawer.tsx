import { SWAP_LOCKED_MESSAGE, type MyAssignmentDto, type SwapOptionDto } from '@rx/shared';
import { ArrowLeftRight, Search } from 'lucide-react';
import { useState } from 'react';
import { SwapLockedBadge } from '@/components/shifts/SwapLockedBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { EmptyState, ErrorNotice, Spinner } from '@/components/ui/misc';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { api, errorMessage } from '@/lib/api';
import { formatShiftFull, formatShiftDate, formatShiftTime } from '@/lib/dates';
import { SCHEDULE_KEYS, useApiMutation } from '@/lib/mutations';
import { useSwapOptions } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * Pick a co-worker's shift to trade for one of mine. The server lists only
 * valid options (not locked, not pending, more than 24h away, no overlap,
 * not already on my shift's roster).
 */
export function SwapDrawer({
  assignment,
  onClose,
}: {
  assignment: MyAssignmentDto | null;
  onClose: () => void;
}) {
  return (
    <ResponsiveDialog
      open={assignment !== null}
      onOpenChange={(open) => !open && onClose()}
      title="แลกเวร"
      description={
        assignment
          ? `เวร${assignment.shift.tag.name}ของคุณ ${formatShiftFull(assignment.shift.startTime, assignment.shift.endTime)}`
          : undefined
      }
    >
      {assignment && <SwapPicker key={assignment.id} assignment={assignment} onDone={onClose} />}
    </ResponsiveDialog>
  );
}

function SwapPicker({ assignment, onDone }: { assignment: MyAssignmentDto; onDone: () => void }) {
  const options = useSwapOptions(assignment.canSwap ? assignment.id : undefined);
  const [chosen, setChosen] = useState<SwapOptionDto | null>(null);
  const [search, setSearch] = useState('');

  const request = useApiMutation(
    (target: SwapOptionDto) =>
      api.post('/swaps', {
        requesterAssignmentId: assignment.id,
        targetAssignmentId: target.assignmentId,
      }),
    {
      invalidate: SCHEDULE_KEYS,
      success: (_) => `ส่งคำขอแลกเวรถึง ${chosen?.fullName ?? 'เพื่อนร่วมงาน'} แล้ว`,
      onSuccess: onDone,
    },
  );

  if (assignment.isSwapped) {
    return (
      <div className="flex flex-col items-start gap-3">
        <SwapLockedBadge />
        <p className="text-sm">{SWAP_LOCKED_MESSAGE}</p>
      </div>
    );
  }
  if (!assignment.canSwap)
    return (
      <ErrorNotice
        message={assignment.swapBlockedReason ?? 'ไม่สามารถแลกเวรนี้ได้ในขณะนี้'}
      />
    );
  if (options.isPending) return <Spinner />;
  if (options.error) return <ErrorNotice message={errorMessage(options.error)} />;
  if (options.data.blockedReason) return <ErrorNotice message={options.data.blockedReason} />;

  const term = search.trim().toLowerCase();
  const list = options.data.options.filter(
    (o) =>
      !term || o.fullName.toLowerCase().includes(term) || o.tagName.toLowerCase().includes(term),
  );

  if (chosen) {
    return (
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border p-3 text-sm">
          <p>
            คุณยกเวร <strong>{assignment.shift.tag.name}</strong> วันที่{' '}
            {formatShiftFull(assignment.shift.startTime, assignment.shift.endTime)} ให้{' '}
            <strong>{chosen.fullName}</strong>
          </p>
          <p className="mt-2">
            และรับเวร <strong>{chosen.tagName}</strong> ของเขาวันที่{' '}
            {formatShiftFull(chosen.startTime, chosen.endTime)}
          </p>
        </div>
        <p className="text-sm text-muted-foreground">
          {chosen.fullName} จะได้รับอีเมลเพื่อยอมรับหรือปฏิเสธ เมื่อยอมรับแล้วทั้งสองเวรจะถูกล็อกและแลกซ้ำอีกไม่ได้
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => setChosen(null)}>
            ย้อนกลับ
          </Button>
          <Button disabled={request.isPending} onClick={() => request.mutate(chosen)}>
            {request.isPending ? 'กำลังส่ง…' : 'ส่งคำขอ'}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {options.data.options.length > 6 && (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            aria-label="ค้นหาเพื่อนร่วมงานหรือประเภทเวร"
            placeholder="ค้นหาชื่อหรือเวร"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
      )}
      {list.length === 0 ? (
        <EmptyState icon={<ArrowLeftRight />} title="ไม่มีเวรที่แลกได้">
          เวรของเพื่อนร่วมงานที่ถูกล็อก อยู่ระหว่างรอดำเนินการ เริ่มภายใน 24 ชั่วโมง หรือเวลาซ้อนทับกับเวรของคุณ จะไม่แสดงในรายการ
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((option) => (
            <li key={option.assignmentId}>
              <button
                type="button"
                onClick={() => setChosen(option)}
                className={cn(
                  'flex min-h-tap w-full gap-3 rounded-xl border p-3 text-left hover:bg-accent/50',
                )}
              >
                <span
                  className="w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: option.colorCode }}
                  aria-hidden
                />
                <span className="flex-1">
                  <span className="block font-medium">{option.fullName}</span>
                  <span className="block text-sm text-muted-foreground">
                    {option.tagName} · {formatShiftDate(option.startTime)},{' '}
                    {formatShiftTime(option.startTime, option.endTime)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
