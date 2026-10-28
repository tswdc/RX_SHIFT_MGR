import type { ShiftDto } from '@rx/shared';
import { ArrowLeftRight, Clock, Pencil, Trash2, UserMinus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AvatarStack } from '@/components/ui/avatar-stack';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CheckboxRow, Field, Select } from '@/components/ui/form';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { api } from '@/lib/api';
import { formatShiftDate, formatShiftFull, formatShiftTime, parseISO, toLocalDate } from '@/lib/dates';
import { SCHEDULE_KEYS, useApiMutation } from '@/lib/mutations';
import { useCoworkers, type Me } from '@/lib/queries';
import { AdminSwapDialog, type AdminSwapSource } from './AdminSwapDialog';
import { CapacityBadge } from './CapacityBadge';
import { SwapLockedBadge } from './SwapLockedBadge';

interface ShiftDetailsSheetProps {
  shift: ShiftDto | null;
  me: Me | undefined;
  onClose: () => void;
  onEdit: (shift: ShiftDto) => void;
}

/** Roster of one shift; admins can also staff, edit and delete it here. */
export function ShiftDetailsSheet({ shift, me, onClose, onEdit }: ShiftDetailsSheetProps) {
  const isAdmin = me?.role === 'ADMIN';
  return (
    <ResponsiveDialog
      open={shift !== null}
      onOpenChange={(open) => !open && onClose()}
      title={shift?.tag.name ?? 'Shift'}
      description={shift ? formatShiftFull(shift.startTime, shift.endTime) : undefined}
    >
      {shift && (
        <ShiftDetailsBody
          shift={shift}
          meId={me?.id}
          isAdmin={isAdmin}
          onClose={onClose}
          onEdit={onEdit}
        />
      )}
    </ResponsiveDialog>
  );
}

function ShiftDetailsBody({
  shift,
  meId,
  isAdmin,
  onClose,
  onEdit,
}: {
  shift: ShiftDto;
  meId: string | undefined;
  isAdmin: boolean;
  onClose: () => void;
  onEdit: (shift: ShiftDto) => void;
}) {
  const mine = shift.assignments.find((a) => a.userId === meId);
  const started = new Date(shift.startTime) <= new Date();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [swapSource, setSwapSource] = useState<AdminSwapSource | null>(null);

  const unassign = useApiMutation(
    (assignmentId: string) => api.delete(`/shifts/${shift.id}/assignments/${assignmentId}`),
    { invalidate: SCHEDULE_KEYS, success: 'Pharmacist removed from the shift', onSuccess: onClose },
  );
  const remove = useApiMutation(
    (series: boolean) =>
      series && shift.recurrenceGroupId
        ? api.delete(`/shifts/series/${shift.recurrenceGroupId}`, {
            fromDate: toLocalDate(parseISO(shift.startTime)),
          })
        : api.delete(`/shifts/${shift.id}`),
    { invalidate: SCHEDULE_KEYS, success: 'Shift deleted', onSuccess: onClose },
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="size-3 rounded-full"
          style={{ backgroundColor: shift.tag.colorCode }}
          aria-hidden
        />
        <CapacityBadge assigned={shift.assignedCount} required={shift.requiredStaffCount} />
        {shift.recurrenceGroupId && <Badge variant="outline">Recurring</Badge>}
      </div>

      {shift.notes && (
        <p className="rounded-lg bg-muted p-3 text-sm whitespace-pre-wrap">{shift.notes}</p>
      )}

      <section>
        <h3 className="mb-2 text-sm font-semibold">On duty</h3>
        {shift.assignments.length === 0 ? (
          <p className="text-sm text-understaffed">No one is assigned yet.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-xl border">
            {shift.assignments.map((a) => (
              <li key={a.id} className="flex min-h-tap flex-wrap items-center gap-3 px-3 py-2">
                <AvatarStack people={[{ id: a.userId, name: a.fullName }]} size="md" />
                <span className="flex-1 text-sm font-medium">
                  {a.fullName}
                  {a.userId === meId && <span className="ml-1 text-primary">(you)</span>}
                </span>
                {a.isSwapped && <SwapLockedBadge />}
                {a.hasPendingSwap && (
                  <Badge variant="warning">
                    <Clock className="size-3" aria-hidden />
                    Swap pending
                  </Badge>
                )}
                {isAdmin && !started && !a.isSwapped && !a.hasPendingSwap && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Swap ${a.fullName}'s shift`}
                    onClick={() =>
                      setSwapSource({ assignmentId: a.id, fullName: a.fullName, shift })
                    }
                  >
                    <ArrowLeftRight />
                  </Button>
                )}
                {isAdmin && !started && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${a.fullName}`}
                    disabled={unassign.isPending}
                    onClick={() => unassign.mutate(a.id)}
                  >
                    <UserMinus className="text-destructive" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {mine && !started && (
        <Button asChild variant="outline">
          <Link to={`/my-shifts?swap=${mine.id}`}>Swap this shift</Link>
        </Button>
      )}

      {isAdmin && !started && shift.assignedCount < shift.requiredStaffCount && (
        <AssignPharmacist shift={shift} />
      )}

      {isAdmin && (
        <section className="flex flex-col gap-2 border-t pt-4">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => onEdit(shift)} className="flex-1">
              <Pencil /> Edit shift
            </Button>
            <Button
              variant="outline"
              onClick={() => setConfirmDelete((v) => !v)}
              className="flex-1 text-destructive"
            >
              <Trash2 /> Delete
            </Button>
          </div>
          {confirmDelete && (
            <div className="flex flex-col gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
              <p className="text-sm">
                Deleting removes everyone assigned to this shift and cancels its pending swap
                requests.
              </p>
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => remove.mutate(false)}
              >
                Delete this shift
              </Button>
              {shift.recurrenceGroupId && (
                <Button
                  variant="destructive"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(true)}
                >
                  Delete this and later shifts in the series
                </Button>
              )}
            </div>
          )}
        </section>
      )}
      {isAdmin && (
        <AdminSwapDialog
          source={swapSource}
          onClose={() => setSwapSource(null)}
          onDone={() => {
            setSwapSource(null);
            onClose();
          }}
        />
      )}
    </div>
  );
}

function AssignPharmacist({ shift }: { shift: ShiftDto }) {
  const { data: coworkers = [] } = useCoworkers();
  const [userId, setUserId] = useState('');
  const [notify, setNotify] = useState(true);
  const taken = new Set(shift.assignments.map((a) => a.userId));
  const candidates = coworkers.filter((c) => c.worksShifts && !taken.has(c.id));

  const [previewOpen, setPreviewOpen] = useState(false);
  const person = coworkers.find((c) => c.id === userId);

  const assign = useApiMutation(
    () => api.post(`/shifts/${shift.id}/assignments`, { userId }, { notify }),
    {
      invalidate: SCHEDULE_KEYS,
      success: 'Pharmacist assigned',
      onSuccess: () => {
        setUserId('');
        setPreviewOpen(false);
      },
    },
  );

  // With emailing on, show the email before anything is saved.
  const handleAssign = () => (notify ? setPreviewOpen(true) : assign.mutate(undefined));

  return (
    <section className="flex flex-col gap-3 rounded-xl border p-3">
      <h3 className="text-sm font-semibold">
        Fill a seat ({shift.requiredStaffCount - shift.assignedCount} open)
      </h3>
      <Field label="Pharmacist" htmlFor="assign-user">
        <Select id="assign-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">Choose a pharmacist…</option>
          {candidates.map((c) => (
            <option key={c.id} value={c.id}>
              {c.fullName}
            </option>
          ))}
        </Select>
      </Field>
      <CheckboxRow
        label="Email the pharmacist"
        checked={notify}
        onChange={(e) => setNotify(e.target.checked)}
      />
      <Button disabled={!userId || assign.isPending} onClick={handleAssign}>
        <UserPlus /> Assign
      </Button>

      <ResponsiveDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        title="Preview email"
        description="Review what will be sent, then save. Nothing is sent until you confirm."
      >
        {person && (
          <div className="flex flex-col gap-4">
            <div className="rounded-xl border p-3 text-sm">
              <p className="text-xs text-muted-foreground">To: {person.fullName}</p>
              <p className="mt-1 font-medium">คุณมีเวรร้านยา 1 ครั้ง</p>
              <p className="mt-2 text-muted-foreground">เรียน {person.fullName},</p>
              <p className="text-muted-foreground">คุณมีเวรร้านยาที่ได้รับการจัดสรรค์ดังนี้:</p>
              <p className="mt-2">
                Shift 1: {shift.tag.name} · {formatShiftDate(shift.startTime)},{' '}
                {formatShiftTime(shift.startTime, shift.endTime)}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={() => setPreviewOpen(false)}>
                Back
              </Button>
              <Button disabled={assign.isPending} onClick={() => assign.mutate(undefined)}>
                {assign.isPending ? 'Saving…' : 'Save & send'}
              </Button>
            </div>
          </div>
        )}
      </ResponsiveDialog>
    </section>
  );
}
