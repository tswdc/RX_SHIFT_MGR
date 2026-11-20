import { ArrowLeftRight } from 'lucide-react';
import { useState } from 'react';
import { SwapRequestCard } from '@/components/swaps/SwapRequestCard';
import { EmptyState, ErrorNotice, PageHeader, Segmented, Spinner } from '@/components/ui/misc';
import { errorMessage } from '@/lib/api';
import { useMe, useSwaps } from '@/lib/queries';

type Tab = 'received' | 'sent' | 'history';

const EMPTY: Record<Tab, string> = {
  received: 'ไม่มีคำขอที่รอการตอบกลับจากคุณ',
  sent: 'คุณไม่มีคำขอที่รอดำเนินการ',
  history: 'ไม่มีประวัติคำขอแลกเวร',
};

export function SwapsPage() {
  const { data: me } = useMe();
  const swaps = useSwaps();
  const [tab, setTab] = useState<Tab>('received');

  const all = swaps.data ?? [];
  const lists: Record<Tab, typeof all> = {
    received: all.filter((s) => s.status === 'PENDING' && s.target.userId === me?.id),
    sent: all.filter((s) => s.status === 'PENDING' && s.requester.userId === me?.id),
    history: all.filter((s) => s.status !== 'PENDING'),
  };
  const shown = lists[tab];

  return (
    <div>
      <PageHeader
        title="แลกเวร"
        description="แต่ละคนแลกเวรได้จำนวนครั้งจำกัดต่อเดือน และปิดรับคำขอ 24 ชั่วโมงก่อนเริ่มเวร"
      />
      <div className="mb-4">
        <Segmented
          label="คำขอแลกเวร"
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'received',
              label: `ที่ได้รับ${lists.received.length ? ` (${lists.received.length})` : ''}`,
            },
            { value: 'sent', label: `ที่ส่ง${lists.sent.length ? ` (${lists.sent.length})` : ''}` },
            { value: 'history', label: 'ประวัติ' },
          ]}
        />
      </div>
      {swaps.isPending ? (
        <Spinner />
      ) : swaps.error ? (
        <ErrorNotice message={errorMessage(swaps.error)} />
      ) : shown.length === 0 ? (
        <EmptyState icon={<ArrowLeftRight />} title={EMPTY[tab]} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((swap) => (
            <SwapRequestCard key={swap.id} swap={swap} meId={me?.id} />
          ))}
        </div>
      )}
    </div>
  );
}
