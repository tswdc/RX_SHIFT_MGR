import type { SwapRequestDto, SwapSideDto, SwapStatus } from '@rx/shared';
import { ArrowDown } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { api } from '@/lib/api';
import { format, formatShiftFull, parseISO } from '@/lib/dates';
import { SCHEDULE_KEYS, useApiMutation } from '@/lib/mutations';

const STATUS_BADGE: Record<
  SwapStatus,
  { label: string; variant: 'warning' | 'full' | 'destructive' | 'outline' }
> = {
  PENDING: { label: 'Pending', variant: 'warning' },
  ACCEPTED: { label: 'Accepted', variant: 'full' },
  DECLINED: { label: 'Declined', variant: 'destructive' },
  CANCELLED: { label: 'Cancelled', variant: 'outline' },
  EXPIRED: { label: 'Expired', variant: 'outline' },
};

export function SwapStatusBadge({ status }: { status: SwapStatus }) {
  const { label, variant } = STATUS_BADGE[status];
  return <Badge variant={variant}>{label}</Badge>;
}

function Side({ label, side }: { label: string; side: SwapSideDto }) {
  return (
    <div className="flex gap-3">
      <span
        className="w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: side.colorCode }}
        aria-hidden
      />
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="font-medium">
          {side.tagName} · {formatShiftFull(side.startTime, side.endTime)}
        </div>
        <div className="text-sm text-muted-foreground">{side.fullName}’s shift</div>
      </div>
    </div>
  );
}

/**
 * One swap request from the viewer's point of view: the receiver can accept
 * or decline a pending request, the sender can cancel it.
 */
export function SwapRequestCard({
  swap,
  meId,
}: {
  swap: SwapRequestDto;
  meId: string | undefined;
}) {
  const received = swap.target.userId === meId;
  const pending = swap.status === 'PENDING';

  const act = useApiMutation(
    (action: 'accept' | 'decline' | 'cancel') =>
      api.post<SwapRequestDto>(`/swaps/${swap.id}/${action}`),
    {
      invalidate: SCHEDULE_KEYS,
      success: (result) =>
        result.status === 'ACCEPTED'
          ? 'Swap accepted. Both shifts are now locked.'
          : result.status === 'DECLINED'
            ? 'Swap declined'
            : 'Swap request cancelled',
    },
  );

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">
          {received
            ? `${swap.requester.fullName} wants to swap with you`
            : `You asked ${swap.target.fullName}`}
        </span>
        <SwapStatusBadge status={swap.status} />
      </div>

      <Side label={received ? 'You would take' : 'You give away'} side={swap.requester} />
      <ArrowDown className="ml-0.5 size-4 text-muted-foreground" aria-hidden />
      <Side label={received ? 'You would give away' : 'You would take'} side={swap.target} />

      <p className="text-xs text-muted-foreground">
        {pending
          ? `Must be answered by ${format(parseISO(swap.expiresAt), 'EEE d MMM, HH:mm')}`
          : `Sent ${format(parseISO(swap.createdAt), 'd MMM, HH:mm')}`}
      </p>

      {pending &&
        (received ? (
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              disabled={act.isPending}
              onClick={() => act.mutate('decline')}
            >
              Decline
            </Button>
            <Button disabled={act.isPending} onClick={() => act.mutate('accept')}>
              Accept
            </Button>
          </div>
        ) : (
          <Button
            variant="outline"
            className="text-destructive"
            disabled={act.isPending}
            onClick={() => act.mutate('cancel')}
          >
            Cancel request
          </Button>
        ))}
    </Card>
  );
}
