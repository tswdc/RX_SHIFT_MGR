import type { SwapLinkViewDto, SwapRequestDto } from '@rx/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Info, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ErrorNotice, Spinner } from '@/components/ui/misc';
import { apiRequest, errorMessage } from '@/lib/api';
import { formatShiftFull } from '@/lib/dates';

type Decision = 'ACCEPT' | 'DECLINE';

/**
 * Landing page for the Accept/Decline links in swap emails. Works without
 * signing in (the single-use token is the credential). Opening the link only
 * shows the request; the swap changes only when the button is pressed, so
 * email link scanners can't accept a swap by prefetching it.
 */
export function SwapRespondPage() {
  const [params] = useSearchParams();
  const requestId = params.get('requestId') ?? '';
  const token = params.get('token') ?? '';
  const initial: Decision =
    params.get('decision')?.toUpperCase() === 'DECLINE' ? 'DECLINE' : 'ACCEPT';
  const [decision, setDecision] = useState<Decision>(initial);

  const view = useQuery({
    queryKey: ['swap-link', requestId, token],
    queryFn: () =>
      apiRequest<SwapLinkViewDto>('/public/swaps/link', {
        anonymous: true,
        query: { requestId, token },
      }),
    enabled: Boolean(requestId && token),
    retry: false,
  });
  const respond = useMutation({
    mutationFn: (d: Decision) =>
      apiRequest<SwapRequestDto>('/public/swaps/respond', {
        method: 'POST',
        anonymous: true,
        body: { requestId, token, decision: d },
      }),
  });

  let body: React.ReactNode;
  if (!requestId || !token)
    body = (
      <ErrorNotice message="ลิงก์ไม่สมบูรณ์ กรุณาเปิดอีเมลอีกครั้งแล้วกดปุ่มในอีเมล" />
    );
  else if (view.isPending) body = <Spinner />;
  else if (view.error) body = <ErrorNotice message={errorMessage(view.error)} />;
  else if (respond.data)
    body = (
      <Outcome
        ok={respond.data.status === 'ACCEPTED'}
        title={respond.data.status === 'ACCEPTED' ? 'ยอมรับการแลกเวรแล้ว' : 'ปฏิเสธการแลกเวรแล้ว'}
        text={
          respond.data.status === 'ACCEPTED'
            ? 'แลกเวรเรียบร้อยแล้วและทั้งสองเวรถูกล็อก ทั้งสองฝ่ายจะได้รับอีเมลยืนยัน'
            : `แจ้ง ${respond.data.requester.fullName} แล้ว`
        }
      />
    );
  else if (view.data.status !== 'PENDING' || !view.data.request)
    body = (
      <Outcome
        info
        title="ไม่มีรายการที่ต้องดำเนินการ"
        text={view.data.message ?? 'คำขอแลกเวรนี้ปิดแล้ว'}
      />
    );
  else {
    const req = view.data.request;
    body = (
      <div className="flex flex-col gap-4">
        <p>
          <strong>{req.requester.fullName}</strong> ขอแลกเวรกับคุณ
        </p>
        <div className="flex flex-col gap-2 rounded-xl border p-3 text-sm">
          <div>
            <div className="text-xs text-muted-foreground">คุณจะได้รับ</div>
            <div className="font-medium">
              {req.requester.tagName} ·{' '}
              {formatShiftFull(req.requester.startTime, req.requester.endTime)}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">คุณจะยกให้</div>
            <div className="font-medium">
              {req.target.tagName} · {formatShiftFull(req.target.startTime, req.target.endTime)}
            </div>
          </div>
        </div>
        {respond.error && <ErrorNotice message={errorMessage(respond.error)} />}
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant={decision === 'DECLINE' ? 'destructive' : 'outline'}
            disabled={respond.isPending}
            onClick={() => {
              setDecision('DECLINE');
              respond.mutate('DECLINE');
            }}
          >
            ปฏิเสธ
          </Button>
          <Button
            variant={decision === 'ACCEPT' ? 'default' : 'outline'}
            disabled={respond.isPending}
            onClick={() => {
              setDecision('ACCEPT');
              respond.mutate('ACCEPT');
            }}
          >
            ยอมรับการแลกเวร
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          เมื่อยอมรับแล้ว ทั้งสองเวรจะแลกซ้ำอีกไม่ได้
        </p>
      </div>
    );
  }

  return (
    <main className="flex min-h-dvh items-start justify-center p-4 pt-[max(2rem,env(safe-area-inset-top))] md:items-center">
      <Card className="w-full max-w-md p-5">
        <div className="mb-4 flex items-center gap-2">
          <img src="/icons/icon.svg" alt="" className="size-8" />
          <h1 className="text-lg font-semibold">คำขอแลกเวร</h1>
        </div>
        {body}
        <Button asChild variant="link" className="mt-4 px-0">
          <Link to="/my-shifts">เปิด RX Shift Manager</Link>
        </Button>
      </Card>
    </main>
  );
}

function Outcome({
  ok,
  info,
  title,
  text,
}: {
  ok?: boolean;
  info?: boolean;
  title: string;
  text: string;
}) {
  const Icon = info ? Info : ok ? CheckCircle2 : XCircle;
  return (
    <div className="flex flex-col items-center gap-2 py-4 text-center">
      <Icon
        className={
          info
            ? 'size-10 text-muted-foreground'
            : ok
              ? 'size-10 text-fully-staffed'
              : 'size-10 text-muted-foreground'
        }
      />
      <p className="font-semibold">{title}</p>
      <p className="text-sm text-muted-foreground">{text}</p>
    </div>
  );
}
