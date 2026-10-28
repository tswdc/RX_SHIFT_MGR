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
      title="Swap shift for a pharmacist"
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
      success: 'Shifts swapped; both pharmacists were emailed',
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
            <strong>{source.fullName}</strong> gives <strong>{source.shift.tag.name}</strong> on{' '}
            {formatShiftFull(source.shift.startTime, source.shift.endTime)} to{' '}
            <strong>{chosen.fullName}</strong>,
          </p>
          <p className="mt-2">
            and takes their <strong>{chosen.tagName}</strong> on{' '}
            {formatShiftFull(chosen.startTime, chosen.endTime)}.
          </p>
        </div>
        <p className="text-sm text-muted-foreground">
          The swap happens immediately. Both shifts are then locked and can’t be swapped again.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => setChosen(null)}>
            Back
          </Button>
          <Button disabled={swap.isPending} onClick={() => swap.mutate(chosen)}>
            {swap.isPending ? 'Swapping…' : 'Swap now'}
          </Button>
        </div>
      </div>
    );
  }

  if (options.data.options.length === 0) {
    return (
      <EmptyState icon={<ArrowLeftRight />} title="No shifts available to swap">
        Shifts that are locked, already pending, within 24 hours or overlapping aren’t listed.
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
