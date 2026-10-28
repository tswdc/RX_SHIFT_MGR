import type { MyAssignmentDto } from '@rx/shared';
import { ArrowLeftRight, CalendarCheck, CalendarDays, Clock, List, Send } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CapacityBadge } from '@/components/shifts/CapacityBadge';
import { SwapLockedBadge } from '@/components/shifts/SwapLockedBadge';
import { SwapRequestCard } from '@/components/swaps/SwapRequestCard';
import { AvatarStack } from '@/components/ui/avatar-stack';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorNotice, PageHeader, Spinner } from '@/components/ui/misc';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { errorMessage } from '@/lib/api';
import { formatShiftDate, formatShiftTime } from '@/lib/dates';
import { useMe, useMyAssignments, useSwaps } from '@/lib/queries';
import { MyShiftsCalendar } from './MyShiftsCalendar';
import { SwapDrawer } from './SwapDrawer';

export function MyShiftsPage() {
  const { data: me } = useMe();
  const assignments = useMyAssignments();
  const swaps = useSwaps();
  const [params, setParams] = useSearchParams();
  const [mySwapsOpen, setMySwapsOpen] = useState(false);
  const [view, setView] = useState<'list' | 'calendar'>('list');

  // `?swap=<assignmentId>` (from the schedule's shift sheet) opens the drawer.
  const swapId = params.get('swap');
  const swapping = assignments.data?.find((a) => a.id === swapId) ?? null;
  const openSwap = (a: MyAssignmentDto) => setParams({ swap: a.id });
  const closeSwap = () => setParams({});

  const sentPending =
    swaps.data?.filter((s) => s.status === 'PENDING' && s.requester.userId === me?.id) ?? [];

  return (
    <div>
      <PageHeader
        title="My Shifts"
        description="Your upcoming duty shifts"
        actions={
          <Button variant="outline" onClick={() => setMySwapsOpen(true)}>
            <Send /> My swaps
            {sentPending.length > 0 && <Badge variant="warning">{sentPending.length}</Badge>}
          </Button>
        }
      />

      {assignments.isPending ? (
        <Spinner />
      ) : assignments.error ? (
        <ErrorNotice message={errorMessage(assignments.error)} />
      ) : assignments.data.length === 0 ? (
        <EmptyState icon={<CalendarCheck />} title="No upcoming shifts">
          New assignments will appear here and arrive by email.
        </EmptyState>
      ) : (
        <>
          <div className="mb-4 inline-flex rounded-md border p-0.5" role="group" aria-label="View">
            <Button
              size="sm"
              variant={view === 'list' ? 'default' : 'ghost'}
              onClick={() => setView('list')}
            >
              <List /> List
            </Button>
            <Button
              size="sm"
              variant={view === 'calendar' ? 'default' : 'ghost'}
              onClick={() => setView('calendar')}
            >
              <CalendarDays /> Calendar
            </Button>
          </div>

          {view === 'list' ? (
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {assignments.data.map((a) => (
                <li key={a.id}>
                  <AssignmentCard assignment={a} onSwap={() => openSwap(a)} />
                </li>
              ))}
            </ul>
          ) : (
            <MyShiftsCalendar
              assignments={assignments.data}
              renderDay={(_day, items) =>
                items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No shifts on this day.</p>
                ) : (
                  <ul className="grid gap-3 md:grid-cols-2">
                    {items.map((a) => (
                      <li key={a.id}>
                        <AssignmentCard assignment={a} onSwap={() => openSwap(a)} />
                      </li>
                    ))}
                  </ul>
                )
              }
            />
          )}
        </>
      )}

      <SwapDrawer assignment={swapping} onClose={closeSwap} />

      <ResponsiveDialog
        open={mySwapsOpen}
        onOpenChange={setMySwapsOpen}
        title="My swap requests"
        description="Requests you sent that are waiting for an answer"
      >
        {sentPending.length === 0 ? (
          <EmptyState icon={<ArrowLeftRight />} title="No pending requests" />
        ) : (
          <div className="flex flex-col gap-3">
            {sentPending.map((s) => (
              <SwapRequestCard key={s.id} swap={s} meId={me?.id} />
            ))}
          </div>
        )}
      </ResponsiveDialog>
    </div>
  );
}

function AssignmentCard({
  assignment,
  onSwap,
}: {
  assignment: MyAssignmentDto;
  onSwap: () => void;
}) {
  const { shift } = assignment;
  return (
    <Card className="flex h-full flex-col gap-3 p-4">
      <div className="flex items-start gap-3">
        <span
          className="mt-1 size-3 shrink-0 rounded-full"
          style={{ backgroundColor: shift.tag.colorCode }}
          aria-hidden
        />
        <div className="flex-1">
          <div className="font-semibold">{shift.tag.name}</div>
          <div className="text-sm text-muted-foreground">
            {formatShiftDate(shift.startTime)}, {formatShiftTime(shift.startTime, shift.endTime)}
          </div>
        </div>
        <CapacityBadge assigned={shift.assignedCount} required={shift.requiredStaffCount} compact />
      </div>

      {shift.coworkers.length > 0 && (
        <div className="flex items-center gap-2 text-sm">
          <AvatarStack people={shift.coworkers.map((c) => ({ id: c.userId, name: c.fullName }))} />
          <span className="text-muted-foreground">
            With {shift.coworkers.map((c) => c.fullName).join(', ')}
          </span>
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-2">
        {assignment.isSwapped ? (
          <>
            <SwapLockedBadge />
            <Button
              variant="outline"
              disabled
              className="ml-auto"
              title="Shifts that have already been swapped once cannot be swapped again"
            >
              <ArrowLeftRight /> Swap
            </Button>
          </>
        ) : assignment.pendingSwapRequestId ? (
          <Badge variant="warning">
            <Clock className="size-3" aria-hidden /> Swap pending
          </Badge>
        ) : assignment.canSwap ? (
          <Button variant="outline" className="ml-auto" onClick={onSwap}>
            <ArrowLeftRight /> Swap
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">{assignment.swapBlockedReason}</span>
        )}
      </div>
    </Card>
  );
}
