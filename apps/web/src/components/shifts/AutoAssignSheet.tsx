import type { AutoAssignResult } from '@rx/shared';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { CheckboxRow, Field, Input } from '@/components/ui/form';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { api } from '@/lib/api';
import { addDays, formatShiftDate, toLocalDate, weekStart } from '@/lib/dates';
import { SCHEDULE_KEYS, useApiMutation } from '@/lib/mutations';

interface AutoAssignSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialDate: Date;
}

/**
 * Admin tool: pick a period, preview the fair assignment (dry run), then
 * confirm to save it. The preview shows the resulting per-tag balance.
 */
export function AutoAssignSheet({ open, onOpenChange, initialDate }: AutoAssignSheetProps) {
  const [from, setFrom] = useState(() => toLocalDate(weekStart(initialDate)));
  const [to, setTo] = useState(() => toLocalDate(addDays(weekStart(initialDate), 6)));
  const [minRestHours, setMinRestHours] = useState('8');
  const [notify, setNotify] = useState(true);
  const [preview, setPreview] = useState<AutoAssignResult | null>(null);

  const body = (dryRun: boolean) => ({
    from,
    to,
    dryRun,
    notify,
    minRestHours: Number(minRestHours) || 0,
  });

  const runPreview = useApiMutation(
    () => api.post<AutoAssignResult>('/scheduler/auto-assign', body(true)),
    {
      invalidate: [],
      onSuccess: setPreview,
    },
  );
  const confirm = useApiMutation(
    () => api.post<AutoAssignResult>('/scheduler/auto-assign', body(false)),
    {
      invalidate: SCHEDULE_KEYS,
      success: (result) =>
        `จัดเวรแล้ว ${result.assignments.length} ตำแหน่ง`,
      onSuccess: () => {
        setPreview(null);
        onOpenChange(false);
      },
    },
  );

  // Any change to the inputs invalidates the preview.
  const edit = (fn: () => void) => {
    fn();
    setPreview(null);
  };

  const tagNames = preview
    ? [...new Set(preview.tallies.flatMap((t) => Object.keys(t.byTag)))].sort()
    : [];

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="จัดเวรอัตโนมัติ"
      description="เติมตำแหน่งว่างเพื่อให้จำนวนเวรช่วงเช้า/ช่วงเย็นและภาระงานรวมใกล้เคียงกัน"
      className="md:max-w-2xl"
      footer={
        preview ? (
          <>
            <Button variant="outline" onClick={() => setPreview(null)}>
              ย้อนกลับ
            </Button>
            <Button
              disabled={confirm.isPending || preview.assignments.length === 0}
              onClick={() => confirm.mutate(undefined)}
            >
              {confirm.isPending
                ? 'กำลังจัดเวร…'
                : `ยืนยัน ${preview.assignments.length} รายการ`}
            </Button>
          </>
        ) : (
          <Button disabled={runPreview.isPending} onClick={() => runPreview.mutate(undefined)}>
            {runPreview.isPending ? 'กำลังคำนวณ…' : 'แสดงตัวอย่าง'}
          </Button>
        )
      }
    >
      {!preview ? (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="ตั้งแต่" htmlFor="aa-from">
              <Input
                id="aa-from"
                type="date"
                value={from}
                onChange={(e) => edit(() => setFrom(e.target.value))}
              />
            </Field>
            <Field label="ถึง" htmlFor="aa-to">
              <Input
                id="aa-to"
                type="date"
                value={to}
                onChange={(e) => edit(() => setTo(e.target.value))}
              />
            </Field>
          </div>
          <Field label="เวลาพักขั้นต่ำระหว่างเวร (ชั่วโมง)" htmlFor="aa-rest">
            <Input
              id="aa-rest"
              type="number"
              inputMode="numeric"
              min={0}
              max={24}
              value={minRestHours}
              onChange={(e) => edit(() => setMinRestHours(e.target.value))}
            />
          </Field>
          <CheckboxRow
            label="ส่งอีเมลแจ้งเภสัชกรแต่ละคนเกี่ยวกับเวรใหม่"
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
          />
          <p className="text-sm text-muted-foreground">
            คงรายการที่จัดไว้เดิม เติมเฉพาะตำแหน่งว่าง และจะไม่จัดให้ผู้ที่มีเวรซ้อนทับกัน
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2 text-center">
            <div className="rounded-xl border p-3">
              <CheckCircle2 className="mx-auto mb-1 size-5 text-fully-staffed" />
              <div className="text-2xl font-semibold">{preview.assignments.length}</div>
              <div className="text-xs text-muted-foreground">
                จากตำแหน่งว่าง {preview.seatsConsidered} ตำแหน่งที่เติมได้
              </div>
            </div>
            <div className="rounded-xl border p-3">
              <AlertTriangle className="mx-auto mb-1 size-5 text-understaffed" />
              <div className="text-2xl font-semibold">
                {preview.unfilled.reduce((n, u) => n + u.openSeats, 0)}
              </div>
              <div className="text-xs text-muted-foreground">ตำแหน่งที่ยังว่าง</div>
            </div>
          </div>

          {preview.unfilled.length > 0 && (
            <section>
              <h3 className="mb-2 text-sm font-semibold">ยังขาดคน</h3>
              <ul className="flex flex-col gap-1 text-sm">
                {preview.unfilled.map((u) => (
                  <li key={u.shiftId} className="rounded-lg bg-understaffed/10 px-3 py-2">
                    <span className="font-medium">
                      {formatShiftDate(u.startTime)} · {u.tagName}
                    </span>{' '}
                    (ว่าง {u.openSeats}): {u.reason}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h3 className="mb-2 text-sm font-semibold">ความสมดุลหลังจัดเวรครั้งนี้</h3>
            {/* Cards on phones, a table on desktop. */}
            <ul className="flex flex-col gap-2 md:hidden">
              {preview.tallies.map((t) => (
                <li key={t.userId} className="rounded-xl border p-3">
                  <div className="flex justify-between font-medium">
                    <span>{t.fullName}</span>
                    <span>{t.total}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                    {tagNames.map((name) => (
                      <span key={name}>
                        {name}: {t.byTag[name] ?? 0}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-2 font-medium">เภสัชกร</th>
                  {tagNames.map((name) => (
                    <th key={name} className="py-2 text-right font-medium">
                      {name}
                    </th>
                  ))}
                  <th className="py-2 text-right font-medium">รวม</th>
                </tr>
              </thead>
              <tbody>
                {preview.tallies.map((t) => (
                  <tr key={t.userId} className="border-b last:border-0">
                    <td className="py-2">{t.fullName}</td>
                    {tagNames.map((name) => (
                      <td key={name} className="py-2 text-right tabular-nums">
                        {t.byTag[name] ?? 0}
                      </td>
                    ))}
                    <td className="py-2 text-right font-medium tabular-nums">{t.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </ResponsiveDialog>
  );
}
