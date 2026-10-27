import { ArrowLeftRight } from 'lucide-react';
import { useState } from 'react';
import { SwapRequestCard } from '@/components/swaps/SwapRequestCard';
import { EmptyState, ErrorNotice, PageHeader, Segmented, Spinner } from '@/components/ui/misc';
import { errorMessage } from '@/lib/api';
import { useMe, useSwaps } from '@/lib/queries';

type Tab = 'received' | 'sent' | 'history';

const EMPTY: Record<Tab, string> = {
  received: 'No requests waiting for your answer',
  sent: 'You have no pending requests',
  history: 'No past swap requests',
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
        title="Swaps"
        description="Each shift can be swapped once. Requests close 24 hours before the shift."
      />
      <div className="mb-4">
        <Segmented
          label="Swap requests"
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'received',
              label: `Received${lists.received.length ? ` (${lists.received.length})` : ''}`,
            },
            { value: 'sent', label: `Sent${lists.sent.length ? ` (${lists.sent.length})` : ''}` },
            { value: 'history', label: 'History' },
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
