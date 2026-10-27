import { createShiftTagSchema, type ShiftTagDto } from '@rx/shared';
import { Pencil, Plus, Tags } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { EmptyState, ErrorNotice, Spinner } from '@/components/ui/misc';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation } from '@/lib/mutations';
import { useShiftTags } from '@/lib/queries';

type Editing = { mode: 'create' } | { mode: 'edit'; tag: ShiftTagDto };

export function ShiftTagsPanel() {
  const tags = useShiftTags();
  const [editing, setEditing] = useState<Editing | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button onClick={() => setEditing({ mode: 'create' })}>
          <Plus /> Add shift tag
        </Button>
      </div>
      {tags.isPending ? (
        <Spinner />
      ) : tags.error ? (
        <ErrorNotice message={errorMessage(tags.error)} />
      ) : tags.data.length === 0 ? (
        <EmptyState icon={<Tags />} title="No shift tags yet">
          Add “Morning Shift” and “Evening Shift” to start scheduling.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {tags.data.map((tag) => (
            <li key={tag.id}>
              <Card className="flex items-center gap-3 p-4">
                <span
                  className="size-8 shrink-0 rounded-lg"
                  style={{ backgroundColor: tag.colorCode }}
                  aria-hidden
                />
                <div className="flex-1">
                  <div className="font-medium">{tag.name}</div>
                  <div className="text-sm text-muted-foreground">
                    {tag.defaultStartTime}–{tag.defaultEndTime} · {tag.defaultRequiredStaff}{' '}
                    pharmacist
                    {tag.defaultRequiredStaff === 1 ? '' : 's'}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Edit ${tag.name}`}
                  onClick={() => setEditing({ mode: 'edit', tag })}
                >
                  <Pencil />
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <ResponsiveDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={editing?.mode === 'edit' ? 'Edit shift tag' : 'New shift tag'}
        description="Defaults are copied into new shifts; existing shifts keep their own times and headcount."
      >
        {editing && (
          <TagForm
            key={editing.mode === 'edit' ? editing.tag.id : 'new'}
            editing={editing}
            onDone={() => setEditing(null)}
          />
        )}
      </ResponsiveDialog>
    </div>
  );
}

function TagForm({ editing, onDone }: { editing: Editing; onDone: () => void }) {
  const tag = editing.mode === 'edit' ? editing.tag : undefined;
  const [form, setForm] = useState({
    name: tag?.name ?? '',
    colorCode: tag?.colorCode ?? '#0EA5E9',
    defaultStartTime: tag?.defaultStartTime ?? '08:00',
    defaultEndTime: tag?.defaultEndTime ?? '16:00',
    defaultRequiredStaff: String(tag?.defaultRequiredStaff ?? 1),
  });
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = useApiMutation(
    () => {
      const parsed = createShiftTagSchema.safeParse({
        ...form,
        colorCode: form.colorCode.toUpperCase(),
      });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Check the form');
      return tag
        ? api.patch(`/shift-tags/${tag.id}`, parsed.data)
        : api.post('/shift-tags', parsed.data);
    },
    { invalidate: ['tags', 'shifts'], success: 'Shift tag saved', onSuccess: onDone },
  );
  const remove = useApiMutation(() => api.delete(`/shift-tags/${tag?.id ?? ''}`), {
    invalidate: ['tags'],
    success: 'Shift tag deleted',
    onSuccess: onDone,
  });

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        save.mutate(undefined, { onError: (err) => setError(errorMessage(err)) });
      }}
    >
      <Field label="Name" htmlFor="t-name">
        <Input id="t-name" value={form.name} onChange={set('name')} placeholder="Morning Shift" />
      </Field>
      <Field label="Colour" htmlFor="t-color">
        <div className="flex gap-2">
          <Input
            id="t-color"
            type="color"
            value={form.colorCode}
            onChange={set('colorCode')}
            className="w-16 p-1"
          />
          <Input
            aria-label="Colour hex code"
            value={form.colorCode}
            onChange={set('colorCode')}
            className="flex-1 font-mono"
          />
        </div>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Default start" htmlFor="t-start">
          <Input
            id="t-start"
            type="time"
            value={form.defaultStartTime}
            onChange={set('defaultStartTime')}
          />
        </Field>
        <Field label="Default end" htmlFor="t-end">
          <Input
            id="t-end"
            type="time"
            value={form.defaultEndTime}
            onChange={set('defaultEndTime')}
          />
        </Field>
      </div>
      <Field label="Default pharmacists needed" htmlFor="t-staff">
        <Input
          id="t-staff"
          type="number"
          inputMode="numeric"
          min={1}
          max={50}
          value={form.defaultRequiredStaff}
          onChange={set('defaultRequiredStaff')}
        />
      </Field>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={save.isPending}>
        Save
      </Button>
      {tag && (
        <Button
          type="button"
          variant="ghost"
          className="text-destructive"
          disabled={remove.isPending}
          onClick={() => remove.mutate(undefined)}
        >
          Delete tag (only if no shifts use it)
        </Button>
      )}
    </form>
  );
}
