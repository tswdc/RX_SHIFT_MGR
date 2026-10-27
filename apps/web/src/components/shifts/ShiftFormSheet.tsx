import {
  createRecurringShiftsSchema,
  createShiftSchema,
  updateSeriesSchema,
  updateShiftSchema,
  type ShiftDto,
} from '@rx/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Segmented } from '@/components/ui/misc';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { api } from '@/lib/api';
import { format, parseISO, toLocalDate } from '@/lib/dates';
import { SCHEDULE_KEYS, useApiMutation } from '@/lib/mutations';
import { useShiftTags } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** Create a new shift (on `date`) or edit an existing one. */
export type ShiftFormTarget = { mode: 'create'; date: string } | { mode: 'edit'; shift: ShiftDto };

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface FormState {
  tagId: string;
  date: string;
  endDate: string;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  requiredStaffCount: string;
  notes: string;
}

function initialState(target: ShiftFormTarget): FormState {
  if (target.mode === 'edit') {
    const { shift } = target;
    return {
      tagId: shift.tag.id,
      date: toLocalDate(parseISO(shift.startTime)),
      endDate: toLocalDate(parseISO(shift.startTime)),
      daysOfWeek: [],
      startTime: format(parseISO(shift.startTime), 'HH:mm'),
      endTime: format(parseISO(shift.endTime), 'HH:mm'),
      requiredStaffCount: String(shift.requiredStaffCount),
      notes: shift.notes ?? '',
    };
  }
  const date = target.date;
  return {
    tagId: '',
    date,
    endDate: date,
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: '',
    endTime: '',
    requiredStaffCount: '',
    notes: '',
  };
}

/** First validation message per field, from a zod error. */
function fieldErrors(issues: { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? 'form');
    out[key] ??= issue.message;
  }
  return out;
}

export function ShiftFormSheet({
  target,
  onClose,
}: {
  target: ShiftFormTarget | null;
  onClose: () => void;
}) {
  return (
    <ResponsiveDialog
      open={target !== null}
      onOpenChange={(open) => !open && onClose()}
      title={target?.mode === 'edit' ? 'Edit shift' : 'New shift'}
      description={
        target?.mode === 'edit'
          ? `${target.shift.tag.name}, ${format(parseISO(target.shift.startTime), 'EEE d MMM')}`
          : 'Create one shift or a recurring series'
      }
    >
      {target && (
        <ShiftForm
          key={target.mode === 'edit' ? target.shift.id : target.date}
          target={target}
          onDone={onClose}
        />
      )}
    </ResponsiveDialog>
  );
}

function ShiftForm({ target, onDone }: { target: ShiftFormTarget; onDone: () => void }) {
  const { data: tags = [] } = useShiftTags();
  const [form, setForm] = useState<FormState>(() => initialState(target));
  const [kind, setKind] = useState<'single' | 'recurring'>('single');
  const [scope, setScope] = useState<'one' | 'series'>('one');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  // New shifts start from the first tag's defaults; changing the tag reloads them.
  useEffect(() => {
    if (target.mode === 'create' && !form.tagId && tags[0]) applyTag(tags[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tags]);

  function applyTag(tagId: string) {
    const tag = tags.find((t) => t.id === tagId);
    if (!tag) return set('tagId', tagId);
    setForm((f) => ({
      ...f,
      tagId,
      ...(target.mode === 'create' && {
        startTime: tag.defaultStartTime,
        endTime: tag.defaultEndTime,
        requiredStaffCount: String(tag.defaultRequiredStaff),
      }),
    }));
  }

  const save = useApiMutation(
    async () => {
      const common = {
        tagId: form.tagId,
        startTime: form.startTime,
        endTime: form.endTime,
        requiredStaffCount: form.requiredStaffCount,
      };
      const notes = form.notes.trim();

      if (target.mode === 'create') {
        if (kind === 'single') {
          const body = createShiftSchema.safeParse({
            ...common,
            date: form.date,
            notes: notes || undefined,
          });
          if (!body.success) throw new FormError(body.error.issues);
          return api.post('/shifts', body.data);
        }
        const body = createRecurringShiftsSchema.safeParse({
          ...common,
          startDate: form.date,
          endDate: form.endDate,
          daysOfWeek: form.daysOfWeek,
          notes: notes || undefined,
        });
        if (!body.success) throw new FormError(body.error.issues);
        return api.post('/shifts/recurring', body.data);
      }

      const { shift } = target;
      if (scope === 'series' && shift.recurrenceGroupId) {
        const body = updateSeriesSchema.safeParse({
          ...common,
          fromDate: form.date,
          notes: notes || null,
        });
        if (!body.success) throw new FormError(body.error.issues);
        return api.patch(`/shifts/series/${shift.recurrenceGroupId}`, body.data);
      }
      const body = updateShiftSchema.safeParse({
        ...common,
        date: form.date,
        notes: notes || null,
      });
      if (!body.success) throw new FormError(body.error.issues);
      return api.patch(`/shifts/${shift.id}`, body.data);
    },
    {
      invalidate: SCHEDULE_KEYS,
      success:
        target.mode === 'edit'
          ? 'Shift updated'
          : kind === 'recurring'
            ? 'Recurring shifts created'
            : 'Shift created',
      onSuccess: onDone,
    },
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    save.mutate(undefined, {
      onError: (error) => {
        if (error instanceof FormError) setErrors(fieldErrors(error.issues));
      },
    });
  };

  const isSeriesEdit = target.mode === 'edit' && scope === 'series';

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {target.mode === 'create' && (
        <Segmented
          label="Shift type"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'single', label: 'One shift' },
            { value: 'recurring', label: 'Recurring' },
          ]}
        />
      )}
      {target.mode === 'edit' && target.shift.recurrenceGroupId && (
        <Segmented
          label="Apply changes to"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'one', label: 'This shift' },
            { value: 'series', label: 'This and later' },
          ]}
        />
      )}

      <Field label="Shift tag" htmlFor="shift-tag" error={errors.tagId}>
        <Select id="shift-tag" value={form.tagId} onChange={(e) => applyTag(e.target.value)}>
          {tags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name} ({tag.defaultStartTime}–{tag.defaultEndTime})
            </option>
          ))}
        </Select>
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field
          label={kind === 'recurring' ? 'From' : isSeriesEdit ? 'Starting from' : 'Date'}
          htmlFor="shift-date"
          error={errors.date ?? errors.startDate ?? errors.fromDate}
        >
          <Input
            id="shift-date"
            type="date"
            value={form.date}
            onChange={(e) => set('date', e.target.value)}
          />
        </Field>
        {kind === 'recurring' && target.mode === 'create' && (
          <Field label="Until" htmlFor="shift-end-date" error={errors.endDate}>
            <Input
              id="shift-end-date"
              type="date"
              value={form.endDate}
              onChange={(e) => set('endDate', e.target.value)}
            />
          </Field>
        )}
      </div>

      {kind === 'recurring' && target.mode === 'create' && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Weekdays</legend>
          <div className="grid grid-cols-7 gap-1">
            {WEEKDAY_LABELS.map((label, day) => {
              const on = form.daysOfWeek.includes(day);
              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    set(
                      'daysOfWeek',
                      on
                        ? form.daysOfWeek.filter((d) => d !== day)
                        : [...form.daysOfWeek, day].sort(),
                    )
                  }
                  className={cn(
                    'min-h-tap rounded-lg border text-xs font-medium',
                    on ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-accent',
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {errors.daysOfWeek && (
            <p className="mt-1 text-sm text-destructive">{errors.daysOfWeek}</p>
          )}
        </fieldset>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label="Starts" htmlFor="shift-start" error={errors.startTime}>
          <Input
            id="shift-start"
            type="time"
            value={form.startTime}
            onChange={(e) => set('startTime', e.target.value)}
          />
        </Field>
        <Field label="Ends" htmlFor="shift-end" error={errors.endTime}>
          <Input
            id="shift-end"
            type="time"
            value={form.endTime}
            onChange={(e) => set('endTime', e.target.value)}
          />
        </Field>
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">
        An end time earlier than the start means the shift ends the next day.
      </p>

      <Field label="Pharmacists needed" htmlFor="shift-headcount" error={errors.requiredStaffCount}>
        <Input
          id="shift-headcount"
          type="number"
          inputMode="numeric"
          min={1}
          max={50}
          value={form.requiredStaffCount}
          onChange={(e) => set('requiredStaffCount', e.target.value)}
        />
      </Field>

      <Field label="Notes (optional)" htmlFor="shift-notes" error={errors.notes}>
        <Textarea
          id="shift-notes"
          value={form.notes}
          onChange={(e) => set('notes', e.target.value)}
        />
      </Field>

      {errors.form && <p className="text-sm text-destructive">{errors.form}</p>}

      <Button type="submit" disabled={save.isPending || !form.tagId}>
        {save.isPending ? 'Saving…' : target.mode === 'edit' ? 'Save changes' : 'Create'}
      </Button>
    </form>
  );
}

/** Client-side validation failure, shown next to the fields instead of a toast. */
class FormError extends Error {
  constructor(readonly issues: { path: PropertyKey[]; message: string }[]) {
    super(issues[0]?.message ?? 'Check the highlighted fields');
  }
}
