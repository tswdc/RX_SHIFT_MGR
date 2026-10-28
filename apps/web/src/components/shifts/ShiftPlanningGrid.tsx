import type {
  BatchAssignmentsInput,
  BatchAssignmentsResultDto,
  CoworkerDto,
  ShiftDto,
} from '@rx/shared';
import {
  ChevronLeft,
  ChevronRight,
  Lock,
  Minus,
  Plus,
  Save,
  Undo2,
  Users,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { CapacityBadge } from '@/components/shifts/CapacityBadge';
import { AvatarStack } from '@/components/ui/avatar-stack';
import { Button } from '@/components/ui/button';
import { EmptyState, Segmented, Spinner } from '@/components/ui/misc';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { api } from '@/lib/api';
import {
  addDays,
  addMonths,
  format,
  formatShiftDate,
  formatShiftTime,
  isSameDay,
  monthEnd,
  monthStart,
  now,
  parseISO,
  weekStart,
} from '@/lib/dates';
import { SCHEDULE_KEYS, useApiMutation } from '@/lib/mutations';
import { cn } from '@/lib/utils';

export type GridSpan = 'week' | 'month';

interface ShiftPlanningGridProps {
  shifts: ShiftDto[];
  selectedDay: Date;
  onSelectDay: (day: Date) => void;
  span: GridSpan;
  onSpanChange: (span: GridSpan) => void;
  isAdmin: boolean;
  meId: string | undefined;
  onSelectShift: (shift: ShiftDto) => void;
  coworkers: CoworkerDto[];
}

/**
 * Batch planning matrix:
 * Column headers show date and shift with live capacity status.
 * Rows show personnel names.
 * Admin can tick / untick to assign or change shift assignments, staging changes
 * before saving them in a single atomic batch.
 */
export function ShiftPlanningGrid({
  shifts,
  selectedDay,
  onSelectDay,
  span,
  onSpanChange,
  isAdmin,
  meId,
  onSelectShift,
  coworkers,
}: ShiftPlanningGridProps) {
  const isMonth = span === 'month';
  const rangeStart = isMonth ? monthStart(selectedDay) : weekStart(selectedDay);
  const rangeEnd = isMonth ? monthEnd(selectedDay) : addDays(rangeStart, 6);
  const isCurrentRange = isMonth
    ? isSameDay(rangeStart, monthStart(now()))
    : isSameDay(rangeStart, weekStart(now()));
  const step = (dir: 1 | -1) =>
    onSelectDay(isMonth ? addMonths(selectedDay, dir) : addDays(selectedDay, 7 * dir));
  const unit = isMonth ? 'month' : 'week';

  const [stagedAssign, setStagedAssign] = useState<
    Map<string, { shiftId: string; userId: string }>
  >(new Map());
  const [stagedUnassign, setStagedUnassign] = useState<
    Map<string, { shiftId: string; userId: string }>
  >(new Map());
  const [notify, setNotify] = useState<boolean>(true);

  const totalStaged = stagedAssign.size + stagedUnassign.size;

  const sortedShifts = useMemo(() => {
    return [...shifts].sort(
      (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
    );
  }, [shifts]);

  const eligibleStaff = useMemo(() => {
    return coworkers
      .filter((c) => c.worksShifts)
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [coworkers]);

  const batchMutation = useApiMutation(
    (input: BatchAssignmentsInput) =>
      api.post<BatchAssignmentsResultDto>('/shifts/batch-assignments', input),
    {
      invalidate: SCHEDULE_KEYS,
      success: (result) =>
        `Saved: ${result.assignedCount} assigned, ${result.unassignedCount} unassigned`,
      onSuccess: () => {
        setStagedAssign(new Map());
        setStagedUnassign(new Map());
      },
    },
  );

  const toggleAssignment = (shift: ShiftDto, user: CoworkerDto) => {
    if (!isAdmin) return;
    const isPast = new Date(shift.startTime) <= new Date();
    if (isPast) return;

    const assignment = shift.assignments.find((a) => a.userId === user.id);
    if (assignment?.isSwapped) return;

    const key = `${shift.id}:${user.id}`;
    const isOriginal = Boolean(assignment);

    if (isOriginal) {
      setStagedUnassign((prev) => {
        const next = new Map(prev);
        if (next.has(key)) {
          next.delete(key);
        } else {
          next.set(key, { shiftId: shift.id, userId: user.id });
        }
        return next;
      });
    } else {
      setStagedAssign((prev) => {
        const next = new Map(prev);
        if (next.has(key)) {
          next.delete(key);
        } else {
          next.set(key, { shiftId: shift.id, userId: user.id });
        }
        return next;
      });
    }
  };

  const getEffectiveAssignedCount = (shift: ShiftDto) => {
    let count = shift.assignments.length;
    for (const [key] of stagedAssign) {
      if (key.startsWith(`${shift.id}:`)) count++;
    }
    for (const [key] of stagedUnassign) {
      if (key.startsWith(`${shift.id}:`)) count--;
    }
    return count;
  };

  const getPharmacistShiftCount = (userId: string) => {
    let count = 0;
    for (const shift of sortedShifts) {
      const isOriginal = shift.assignments.some((a) => a.userId === userId);
      const isStagedUn = stagedUnassign.has(`${shift.id}:${userId}`);
      const isStagedAs = stagedAssign.has(`${shift.id}:${userId}`);
      if ((isOriginal && !isStagedUn) || isStagedAs) {
        count++;
      }
    }
    return count;
  };

  const [previewOpen, setPreviewOpen] = useState(false);

  const applyBatch = () => {
    batchMutation.mutate(
      {
        assign: Array.from(stagedAssign.values()),
        unassign: Array.from(stagedUnassign.values()),
        notify,
      },
      { onSuccess: () => setPreviewOpen(false) },
    );
  };

  // With emailing on, show who will be emailed what before anything is saved.
  const handleApply = () => (notify ? setPreviewOpen(true) : applyBatch());

  /** One email per pharmacist, mirroring the server's batched assignment email. */
  const emailPreview = useMemo(() => {
    const shiftById = new Map(sortedShifts.map((s) => [s.id, s]));
    const byUser = new Map<string, { person: CoworkerDto; shifts: ShiftDto[] }>();
    for (const { shiftId, userId } of stagedAssign.values()) {
      const shift = shiftById.get(shiftId);
      const person = coworkers.find((c) => c.id === userId);
      if (!shift || !person) continue;
      const entry = byUser.get(userId) ?? { person, shifts: [] };
      entry.shifts.push(shift);
      byUser.set(userId, entry);
    }
    return Array.from(byUser.values()).sort((a, b) =>
      a.person.fullName.localeCompare(b.person.fullName),
    );
  }, [stagedAssign, sortedShifts, coworkers]);

  const handleDiscard = () => {
    setStagedAssign(new Map());
    setStagedUnassign(new Map());
  };

  const totalRequiredSeats = useMemo(
    () => sortedShifts.reduce((acc, s) => acc + s.requiredStaffCount, 0),
    [sortedShifts],
  );

  const totalEffectiveAssignedSeats = useMemo(() => {
    let total = 0;
    for (const shift of sortedShifts) {
      let count = shift.assignments.length;
      for (const [key] of stagedAssign) {
        if (key.startsWith(`${shift.id}:`)) count++;
      }
      for (const [key] of stagedUnassign) {
        if (key.startsWith(`${shift.id}:`)) count--;
      }
      total += count;
    }
    return total;
  }, [sortedShifts, stagedAssign, stagedUnassign]);

  return (
    <div className="relative flex flex-col gap-3">
      {/* Week Ribbon & Range Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3 shadow-xs">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => step(-1)}
            aria-label={`Previous ${unit}`}
          >
            <ChevronLeft className="size-5" />
          </Button>
          <span className="text-sm font-semibold tracking-tight md:text-base">
            {isMonth
              ? format(rangeStart, 'MMMM yyyy')
              : `${format(rangeStart, 'd MMM')} – ${format(rangeEnd, 'd MMM yyyy')}`}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => step(1)}
            aria-label={`Next ${unit}`}
          >
            <ChevronRight className="size-5" />
          </Button>
          {!isCurrentRange && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onSelectDay(now())}
              className="ml-2 h-8 text-xs"
            >
              This {unit}
            </Button>
          )}
          <div className="ml-2">
            <Segmented
              label="Grid range"
              value={span}
              onChange={onSpanChange}
              options={[
                { value: 'week', label: 'Week' },
                { value: 'month', label: 'Month' },
              ]}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 font-medium text-foreground">
            <Users className="size-3.5" />
            {eligibleStaff.length} Pharmacists
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 font-medium text-foreground">
            {sortedShifts.length} Shifts
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 font-medium text-foreground">
            {totalEffectiveAssignedSeats} / {totalRequiredSeats} Seats filled
          </span>
        </div>
      </div>

      {sortedShifts.length === 0 ? (
        <EmptyState
          icon={<Users />}
          title={`No shifts found for this ${unit}`}
        >
          {isAdmin ? (
            <p>Create new shifts or run auto-assignment from the top buttons to plan this period.</p>
          ) : (
            <p>No shifts have been scheduled for this period yet.</p>
          )}
        </EmptyState>
      ) : (
        /* Matrix Container */
        <div className="relative max-h-[75vh] overflow-auto rounded-xl border bg-card shadow-xs">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="sticky top-0 z-20 bg-muted/95 backdrop-blur">
              <tr className="border-b">
                {/* Sticky Left Corner: Pharmacists Header */}
                <th className="sticky left-0 z-30 min-w-[180px] max-w-[220px] border-r bg-muted px-4 py-3 font-semibold text-foreground shadow-xs">
                  <div className="flex items-center justify-between">
                    <span>Pharmacist</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      ({eligibleStaff.length})
                    </span>
                  </div>
                </th>

                {/* Shift Columns */}
                {sortedShifts.map((shift) => {
                  const effectiveCount = getEffectiveAssignedCount(shift);
                  return (
                    <th
                      key={shift.id}
                      title={`${formatShiftDate(shift.startTime)} · ${shift.tag.name} · ${formatShiftTime(shift.startTime, shift.endTime)}`}
                      className={cn(
                        'border-r font-normal transition-colors hover:bg-accent/40',
                        isMonth
                          ? 'min-w-[64px] max-w-[72px] px-1 py-2 text-center'
                          : 'min-w-[140px] max-w-[170px] px-3 py-2.5',
                      )}
                    >
                      {isMonth ? (
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="text-[10px] uppercase leading-none text-muted-foreground">
                            {format(parseISO(shift.startTime), 'EEE')}
                          </span>
                          <span className="text-sm font-semibold leading-tight text-foreground">
                            {format(parseISO(shift.startTime), 'd MMM')}
                          </span>
                          <button
                            type="button"
                            onClick={() => onSelectShift(shift)}
                            className="flex max-w-full items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                            aria-label={`${shift.tag.name}, view or edit shift details`}
                          >
                            <span
                              className="size-2 shrink-0 rounded-full"
                              style={{ backgroundColor: shift.tag.colorCode }}
                              aria-hidden
                            />
                            <span className="truncate">{shift.tag.name.slice(0, 3)}</span>
                          </button>
                          <CapacityBadge
                            assigned={effectiveCount}
                            required={shift.requiredStaffCount}
                            compact
                          />
                        </div>
                      ) : (
                      <div className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-foreground">
                          {formatShiftDate(shift.startTime)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onSelectShift(shift)}
                          className="flex items-center gap-1.5 text-left text-xs font-medium text-primary hover:underline"
                          title="Click to view or edit shift details"
                        >
                          <span
                            className="size-2 rounded-full shrink-0"
                            style={{ backgroundColor: shift.tag.colorCode }}
                            aria-hidden
                          />
                          <span className="truncate">{shift.tag.name}</span>
                        </button>
                        <span className="text-[11px] text-muted-foreground font-mono">
                          {formatShiftTime(shift.startTime, shift.endTime)}
                        </span>
                        <div className="pt-0.5">
                          <CapacityBadge
                            assigned={effectiveCount}
                            required={shift.requiredStaffCount}
                            compact
                          />
                        </div>
                      </div>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody className="divide-y divide-border">
              {eligibleStaff.map((staff) => {
                const shiftCount = getPharmacistShiftCount(staff.id);
                const isMe = staff.id === meId;

                return (
                  <tr key={staff.id} className="group hover:bg-accent/30 transition-colors">
                    {/* Sticky Pharmacist Name Cell */}
                    <td className="sticky left-0 z-10 border-r bg-card px-4 py-2.5 font-medium group-hover:bg-accent/50 shadow-xs">
                      <div className="flex items-center gap-2.5">
                        <AvatarStack people={[{ id: staff.id, name: staff.fullName }]} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold md:text-sm">
                            {staff.fullName}
                            {isMe && <span className="ml-1 text-[11px] text-primary">(you)</span>}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {shiftCount} {shiftCount === 1 ? 'shift' : 'shifts'}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Shift Cells */}
                    {sortedShifts.map((shift) => {
                      const assignment = shift.assignments.find((a) => a.userId === staff.id);
                      const isOriginal = Boolean(assignment);
                      const isSwapped = Boolean(assignment?.isSwapped);
                      const isPast = new Date(shift.startTime) <= new Date();

                      const key = `${shift.id}:${staff.id}`;
                      const isStagedUn = stagedUnassign.has(key);
                      const isStagedAs = stagedAssign.has(key);
                      const isTicked = (isOriginal && !isStagedUn) || isStagedAs;

                      return (
                        <td
                          key={shift.id}
                          className={cn(
                            'border-r p-1 text-center transition-colors',
                            isStagedAs && 'bg-emerald-500/10 dark:bg-emerald-500/20',
                            isStagedUn && 'bg-rose-500/10 dark:bg-rose-500/20',
                            !isStagedAs && !isStagedUn && isTicked && 'bg-primary/5',
                          )}
                        >
                          <div className="flex items-center justify-center">
                            {isAdmin ? (
                              <button
                                type="button"
                                disabled={isSwapped || isPast || batchMutation.isPending}
                                onClick={() => toggleAssignment(shift, staff)}
                                title={
                                  isSwapped
                                    ? 'Swapped shift (cannot be unassigned)'
                                    : isPast
                                      ? 'Shift has already started'
                                      : `${isTicked ? 'Unassign' : 'Assign'} ${staff.fullName} - ${shift.tag.name}`
                                }
                                aria-label={`${isTicked ? 'Assigned' : 'Unassigned'} ${staff.fullName} to ${shift.tag.name}`}
                                className={cn(
                                  'group/cell relative flex size-9 items-center justify-center rounded-lg border transition-all',
                                  isSwapped &&
                                    'cursor-not-allowed border-muted-foreground/30 bg-muted/60 text-muted-foreground',
                                  isPast &&
                                    'cursor-not-allowed border-transparent opacity-40 bg-muted/40',
                                  !isSwapped &&
                                    !isPast &&
                                    'cursor-pointer hover:border-primary hover:shadow-xs active:scale-95',
                                  isStagedAs &&
                                    'border-emerald-600 bg-emerald-600 text-white dark:bg-emerald-500',
                                  isStagedUn &&
                                    'border-dashed border-rose-500 bg-rose-50 text-rose-600 dark:bg-rose-950/40',
                                  !isStagedAs &&
                                    !isStagedUn &&
                                    isTicked &&
                                    'border-primary bg-primary text-primary-foreground',
                                  !isStagedAs &&
                                    !isStagedUn &&
                                    !isTicked &&
                                    'border-input bg-background text-transparent hover:text-muted-foreground/40',
                                )}
                              >
                                {isSwapped ? (
                                  <Lock className="size-3.5" />
                                ) : isStagedAs ? (
                                  <Plus className="size-4 stroke-[3]" />
                                ) : isStagedUn ? (
                                  <Minus className="size-4 stroke-[3]" />
                                ) : (
                                  <input
                                    type="checkbox"
                                    readOnly
                                    tabIndex={-1}
                                    checked={isTicked}
                                    className="pointer-events-none size-4 accent-primary"
                                    aria-hidden
                                  />
                                )}

                                {/* Subtle status indicators */}
                                {isStagedAs && (
                                  <span className="absolute -top-1 -right-1 size-2 rounded-full bg-emerald-500 ring-2 ring-background" />
                                )}
                                {isStagedUn && (
                                  <span className="absolute -top-1 -right-1 size-2 rounded-full bg-rose-500 ring-2 ring-background" />
                                )}
                              </button>
                            ) : (
                              /* Read-only view for non-admins */
                              <div
                                className={cn(
                                  'flex size-7 items-center justify-center rounded-md text-xs',
                                  isTicked
                                    ? 'bg-primary/10 text-primary font-bold'
                                    : 'text-muted-foreground/30',
                                )}
                              >
                                {isTicked ? (isSwapped ? <Lock className="size-3" /> : '✓') : '—'}
                              </div>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Floating Action Bar for Staged Changes */}
      {totalStaged > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex max-w-[95vw] flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card/95 px-5 py-3 shadow-2xl backdrop-blur md:gap-6">
          <div className="flex items-center gap-2 text-sm font-medium">
            <span className="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
              {totalStaged}
            </span>
            <span>
              {totalStaged === 1 ? '1 change staged' : `${totalStaged} changes staged`}
            </span>
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-muted-foreground">
              {stagedAssign.size > 0 && (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300 font-semibold">
                  +{stagedAssign.size} to assign
                </span>
              )}
              {stagedUnassign.size > 0 && (
                <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-700 dark:text-rose-300 font-semibold">
                  -{stagedUnassign.size} to remove
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
              <input
                type="checkbox"
                checked={notify}
                onChange={(e) => setNotify(e.target.checked)}
                className="size-4 rounded accent-primary"
              />
              <span className="hidden sm:inline">Email pharmacists</span>
              <span className="sm:hidden">Notify</span>
            </label>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={batchMutation.isPending}
              onClick={handleDiscard}
            >
              <Undo2 className="size-4 mr-1" />
              Discard
            </Button>

            <Button
              type="button"
              size="sm"
              disabled={batchMutation.isPending}
              onClick={handleApply}
            >
              {batchMutation.isPending ? (
                <Spinner className="size-4 mr-1 p-0" />
              ) : (
                <Save className="size-4 mr-1" />
              )}
              Save Changes
            </Button>
          </div>
        </div>
      )}

      <ResponsiveDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        title="Preview emails"
        description="Review what will be sent, then save. Nothing is sent until you confirm."
      >
        <div className="flex flex-col gap-4">
          {emailPreview.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No assignment emails will be sent. Only removals are staged
              {stagedUnassign.size > 0 ? '; any pending swaps they cancel notify the people involved' : ''}.
            </p>
          ) : (
            <ul className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto">
              {emailPreview.map(({ person, shifts: list }) => (
                <li key={person.id} className="rounded-xl border p-3 text-sm">
                  <p className="text-xs text-muted-foreground">To: {person.fullName}</p>
                  <p className="mt-1 font-medium">คุณมีเวรร้านยา {list.length} ครั้ง</p>
                  <p className="mt-2 text-muted-foreground">เรียน {person.fullName},</p>
                  <p className="text-muted-foreground">คุณมีเวรร้านยาที่ได้รับการจัดสรรค์ดังนี้:</p>
                  <ul className="mt-2 flex flex-col gap-1">
                    {list
                      .slice()
                      .sort(
                        (a, b) =>
                          new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
                      )
                      .map((s, i) => (
                        <li key={s.id}>
                          Shift {i + 1}: {s.tag.name} · {formatShiftDate(s.startTime)},{' '}
                          {formatShiftTime(s.startTime, s.endTime)}
                        </li>
                      ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => setPreviewOpen(false)}>
              Back
            </Button>
            <Button disabled={batchMutation.isPending} onClick={applyBatch}>
              {batchMutation.isPending ? 'Saving…' : 'Save & send'}
            </Button>
          </div>
        </div>
      </ResponsiveDialog>
    </div>
  );
}
