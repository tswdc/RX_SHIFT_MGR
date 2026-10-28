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
  PENDING: { label: 'รอตอบรับ', variant: 'warning' },
  ACCEPTED: { label: 'ยอมรับแล้ว', variant: 'full' },
  DECLINED: { label: 'ปฏิเสธแล้ว', variant: 'destructive' },
  CANCELLED: { label: 'ยกเลิกแล้ว', variant: 'outline' },
  EXPIRED: { label: 'หมดอายุ', variant: 'outline' },
};

function SwapStatusBadge({ status }: { status: SwapStatus }) {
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
        <div className="text-sm text-muted-foreground">เวรของ {side.fullName}</div>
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
          ? 'ยอมรับการแลกเวรแล้ว ทั้งสองเวรถูกล็อกแล้ว'
          : result.status === 'DECLINED'
            ? 'ปฏิเสธการแลกเวรแล้ว'
            : 'ยกเลิกคำขอแลกเวรแล้ว',
    },
  );

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">
          {received
            ? `${swap.requester.fullName} ขอแลกเวรกับคุณ`
            : `คุณขอแลกเวรกับ ${swap.target.fullName}`}
        </span>
        <SwapStatusBadge status={swap.status} />
      </div>

      <Side label={received ? 'คุณจะได้รับ' : 'คุณจะยกให้'} side={swap.requester} />
      <ArrowDown className="ml-0.5 size-4 text-muted-foreground" aria-hidden />
      <Side label={received ? 'คุณจะยกให้' : 'คุณจะได้รับ'} side={swap.target} />

      <p className="text-xs text-muted-foreground">
        {pending
          ? `ต้องตอบภายใน ${format(parseISO(swap.expiresAt), 'EEE d MMM, HH:mm')}`
          : `ส่งเมื่อ ${format(parseISO(swap.createdAt), 'd MMM, HH:mm')}`}
      </p>

      {pending &&
        (received ? (
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              disabled={act.isPending}
              onClick={() => act.mutate('decline')}
            >
              ปฏิเสธ
            </Button>
            <Button disabled={act.isPending} onClick={() => act.mutate('accept')}>
              ยอมรับ
            </Button>
          </div>
        ) : (
          <Button
            variant="outline"
            className="text-destructive"
            disabled={act.isPending}
            onClick={() => act.mutate('cancel')}
          >
            ยกเลิกคำขอ
          </Button>
        ))}
    </Card>
  );
}
