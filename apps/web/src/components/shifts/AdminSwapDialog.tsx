import type { ShiftDto, SwapOptionDto } from '@rx/shared';
import { ArrowLeftRight } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorNotice, Spinner } from '@/components/ui/misc';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { api, errorMessage } from '@/lib/api';
import { formatShiftDate, formatShiftFull, formatShiftTime } from '@/lib/dates';
import { SCHEDULE_KEYS, useApiMutation } from '@/lib/mutations';
import { useSwapOptions } from '@/lib/queries';

export interface AdminSwapSource {
  assignmentId: string;
  fullName: string;
  shift: ShiftDto;
}

/** Admin: swap one pharmacist's shift with another pharmacist's, applied immediately. */
export function AdminSwapDialog({
  source,
  onClose,
  onDone,
}: {
  source: AdminSwapSource | null;
  onClose: () => void;
  onDone: () => void;
}) {
  return (
    <ResponsiveDialog
      open={source !== null}
      onOpenChange={(open) => !open && onClose()}
      title="แลกเวรให้เภสัชกร"
      description={
        source
          ? `${source.fullName}, ${source.shift.tag.name}, ${formatShiftFull(source.shift.startTime, source.shift.endTime)}`
          : undefined
      }
    >
      {source && <AdminSwapPicker key={source.assignmentId} source={source} onDone={onDone} />}
    </ResponsiveDialog>
  );
}

function AdminSwapPicker({ source, onDone }: { source: AdminSwapSource; onDone: () => void }) {
  const options = useSwapOptions(source.assignmentId);
  const [chosen, setChosen] = useState<SwapOptionDto | null>(null);

  const swap = useApiMutation(
    (target: SwapOptionDto) =>
      api.post('/swaps/admin', {
        assignmentAId: source.assignmentId,
        assignmentBId: target.assignmentId,
      }),
    {
      invalidate: SCHEDULE_KEYS,
      success: 'แลกเวรแล้ว และส่งอีเมลแจ้งเภสัชกรทั้งสองคนแล้ว',
      onSuccess: onDone,
    },
  );

  if (options.isPending) return <Spinner />;
  if (options.error) return <ErrorNotice message={errorMessage(options.error)} />;
  if (options.data.blockedReason) return <ErrorNotice message={options.data.blockedReason} />;

  if (chosen) {
    return (
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border p-3 text-sm">
          <p>
            <strong>{source.fullName}</strong> ให้เวร <strong>{source.shift.tag.name}</strong>{' '}
            วันที่ {formatShiftFull(source.shift.startTime, source.shift.endTime)} แก่{' '}
            <strong>{chosen.fullName}</strong>
          </p>
          <p className="mt-2">
            และรับเวร <strong>{chosen.tagName}</strong> ของเขาวันที่{' '}
            {formatShiftFull(chosen.startTime, chosen.endTime)}
          </p>
        </div>
        <p className="text-sm text-muted-foreground">
          การแลกเวรมีผลทันที และนับเป็นการแลก 1 ครั้งในเดือนนี้ของเภสัชกรทั้งสองคน
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => setChosen(null)}>
            ย้อนกลับ
          </Button>
          <Button disabled={swap.isPending} onClick={() => swap.mutate(chosen)}>
            {swap.isPending ? 'กำลังแลกเวร…' : 'แลกเวรทันที'}
          </Button>
        </div>
      </div>
    );
  }

  if (options.data.options.length === 0) {
    return (
      <EmptyState icon={<ArrowLeftRight />} title="ไม่มีเวรที่แลกได้">
        เวรที่อยู่ระหว่างรอดำเนินการ เริ่มภายใน 24 ชั่วโมง เวลาซ้อนทับกัน
        หรือเจ้าของเวรแลกครบจำนวนครั้งต่อเดือนแล้ว จะไม่แสดงในรายการ
      </EmptyState>
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {options.data.options.map((option) => (
        <li key={option.assignmentId}>
          <button
            type="button"
            onClick={() => setChosen(option)}
            className="flex min-h-tap w-full gap-3 rounded-xl border p-3 text-left hover:bg-accent/50"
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
  );
}
