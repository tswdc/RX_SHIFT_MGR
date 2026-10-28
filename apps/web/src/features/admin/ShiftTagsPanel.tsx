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
          <Plus /> เพิ่มประเภทเวร
        </Button>
      </div>
      {tags.isPending ? (
        <Spinner />
      ) : tags.error ? (
        <ErrorNotice message={errorMessage(tags.error)} />
      ) : tags.data.length === 0 ? (
        <EmptyState icon={<Tags />} title="ยังไม่มีประเภทเวร">
          เพิ่ม “ช่วงเช้า” และ “ช่วงเย็น” เพื่อเริ่มจัดตารางเวร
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
                    {tag.defaultStartTime}–{tag.defaultEndTime} · {tag.defaultRequiredStaff} เภสัชกร
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`แก้ไข ${tag.name}`}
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
        title={editing?.mode === 'edit' ? 'แก้ไขประเภทเวร' : 'เพิ่มประเภทเวรใหม่'}
        description="ค่าเริ่มต้นจะถูกคัดลอกไปยังเวรใหม่ ส่วนเวรที่มีอยู่แล้วจะคงเวลาและจำนวนคนเดิมไว้"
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
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'ตรวจสอบแบบฟอร์ม');
      return tag
        ? api.patch(`/shift-tags/${tag.id}`, parsed.data)
        : api.post('/shift-tags', parsed.data);
    },
    { invalidate: ['tags', 'shifts'], success: 'บันทึกประเภทเวรแล้ว', onSuccess: onDone },
  );
  const remove = useApiMutation(() => api.delete(`/shift-tags/${tag?.id ?? ''}`), {
    invalidate: ['tags'],
    success: 'ลบประเภทเวรแล้ว',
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
      <Field label="ชื่อ" htmlFor="t-name">
        <Input id="t-name" value={form.name} onChange={set('name')} placeholder="ช่วงเช้า" />
      </Field>
      <Field label="สี" htmlFor="t-color">
        <div className="flex gap-2">
          <Input
            id="t-color"
            type="color"
            value={form.colorCode}
            onChange={set('colorCode')}
            className="w-16 p-1"
          />
          <Input
            aria-label="รหัสสี (hex)"
            value={form.colorCode}
            onChange={set('colorCode')}
            className="flex-1 font-mono"
          />
        </div>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="เวลาเริ่มต้น" htmlFor="t-start">
          <Input
            id="t-start"
            type="time"
            value={form.defaultStartTime}
            onChange={set('defaultStartTime')}
          />
        </Field>
        <Field label="เวลาสิ้นสุด" htmlFor="t-end">
          <Input
            id="t-end"
            type="time"
            value={form.defaultEndTime}
            onChange={set('defaultEndTime')}
          />
        </Field>
      </div>
      <Field label="จำนวนเภสัชกรที่ต้องการ (ค่าเริ่มต้น)" htmlFor="t-staff">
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
        บันทึก
      </Button>
      {tag && (
        <Button
          type="button"
          variant="ghost"
          className="text-destructive"
          disabled={remove.isPending}
          onClick={() => remove.mutate(undefined)}
        >
          ลบประเภทเวร (เมื่อไม่มีเวรใช้งานเท่านั้น)
        </Button>
      )}
    </form>
  );
}
