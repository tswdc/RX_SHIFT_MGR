import type { AssignmentImportResult } from '@rx/shared';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CheckboxRow, Field, Input } from '@/components/ui/form';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { ApiError, apiDownload, apiRequest, errorMessage } from '@/lib/api';
import { SCHEDULE_KEYS, useApiMutation } from '@/lib/mutations';

/** Admin: assign people to existing shifts from a CSV/Excel file. */
export function ImportAssignmentsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<AssignmentImportResult | null>(null);
  const [dryRunFirst, setDryRunFirst] = useState(true);
  const [notify, setNotify] = useState(true);
  // Set once the admin accepts creating the shifts the file refers to but that do not exist yet.
  const [createMissing, setCreateMissing] = useState(false);

  const upload = useApiMutation(
    async ({ dryRun, create = createMissing }: { dryRun: boolean; create?: boolean }) => {
      const form = new FormData();
      if (file) form.append('file', file);
      try {
        return await apiRequest<AssignmentImportResult>('/shifts/assignments/import', {
          method: 'POST',
          body: form,
          query: { dryRun, notify, createMissing: create },
        });
      } catch (error) {
        // A rejected file carries the per-row problems; show them instead of a bare toast.
        if (error instanceof ApiError && error.code === 'IMPORT_INVALID') {
          return error.details as AssignmentImportResult;
        }
        throw error;
      }
    },
    {
      invalidate: SCHEDULE_KEYS,
      success: (r) =>
        r.errors.length > 0
          ? ''
          : r.dryRun
            ? `ตรวจสอบ ${r.totalRows} แถวแล้ว ไม่พบปัญหา`
            : `นำเข้าแล้ว: จัดเวร ${r.assigned} รายการ, เคยจัดไว้แล้ว ${r.alreadyAssigned} รายการ${
                r.createdShifts > 0 ? `, สร้างเวรใหม่ ${r.createdShifts} เวร` : ''
              }`,
      onSuccess: (r) => {
        setResult(r);
        if (r.errors.length > 0) toast.error(`มี ${r.errors.length} แถวที่ต้องแก้ไข`);
      },
    },
  );

  const reset = () => {
    setFile(null);
    setResult(null);
    setCreateMissing(false);
  };
  const ready = result?.dryRun && result.errors.length === 0;

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
      title="นำเข้าการจัดเวร"
      description="ไฟล์ CSV หรือ Excel ที่มีคอลัมน์ date (YYYY-MM-DD), shift (ชื่อเวร) และ email เพิ่มคอลัมน์ startTime (HH:MM) เฉพาะเมื่อชื่อเวรเดียวกันปรากฏสองครั้งในวันเดียว เวรต้องมีอยู่ในระบบแล้ว"
      footer={
        ready ? (
          <Button disabled={upload.isPending} onClick={() => upload.mutate({ dryRun: false })}>
            {result.createdShifts > 0 &&
              `สร้าง ${result.createdShifts} เวรและ`}
            จัดเวรให้ {result.assigned} คน
          </Button>
        ) : (
          <Button
            disabled={!file || upload.isPending}
            onClick={() => upload.mutate({ dryRun: dryRunFirst })}
          >
            {upload.isPending ? 'กำลังอัปโหลด…' : dryRunFirst ? 'ตรวจสอบไฟล์' : 'นำเข้า'}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <Button
          variant="link"
          className="self-start px-0"
          onClick={() =>
            apiDownload(
              '/shifts/assignments/import/template',
              'assignments-import-template.csv',
            ).catch((e: unknown) => toast.error(errorMessage(e)))
          }
        >
          <Download /> ดาวน์โหลดไฟล์แม่แบบ
        </Button>
        <Field label="ไฟล์" htmlFor="import-assignments-file">
          <Input
            id="import-assignments-file"
            type="file"
            accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            className="py-2"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setResult(null);
              setCreateMissing(false);
            }}
          />
        </Field>
        <CheckboxRow
          label="ตรวจสอบไฟล์ก่อนนำเข้า (ทดลองรัน)"
          checked={dryRunFirst}
          onChange={(e) => setDryRunFirst(e.target.checked)}
        />
        <CheckboxRow
          label="ส่งอีเมลแจ้งผู้ที่ได้รับเวรใหม่"
          checked={notify}
          onChange={(e) => setNotify(e.target.checked)}
        />

        {result && (
          <div className="flex flex-col gap-2 rounded-xl border p-3 text-sm">
            <p className="font-medium">
              {result.errors.length > 0
                ? 'ไม่มีการนำเข้า'
                : result.dryRun
                  ? 'ทดลองรัน: ยังไม่ได้บันทึกข้อมูล'
                  : 'นำเข้าเสร็จสิ้น'}{' '}
              · {result.totalRows} แถว
            </p>
            {result.errors.length === 0 && (
              <p>
                ใหม่ {result.assigned} รายการ, เคยจัดไว้แล้ว {result.alreadyAssigned} รายการ
                {result.createdShifts > 0 && `, จะสร้างเวรใหม่ ${result.createdShifts} เวร`}
              </p>
            )}
            {result.missingShifts.length > 0 && (
              <div className="flex flex-col gap-2 rounded-lg bg-amber-500/10 p-2">
                <p className="font-medium">
                  มี {result.missingShifts.length} เวรในไฟล์ที่ยังไม่มีในระบบ
                </p>
                <ul className="flex max-h-32 flex-col gap-0.5 overflow-y-auto">
                  {result.missingShifts.map((slot) => (
                    <li key={`${slot.date}|${slot.shift}|${slot.startTime}`}>
                      {slot.date} · {slot.shift} · {slot.startTime}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">
                  เวรใหม่จะใช้เวลาและจำนวนบุคลากรเริ่มต้นของประเภทเวรนั้น
                </p>
                <Button
                  variant="outline"
                  disabled={upload.isPending}
                  onClick={() => {
                    setCreateMissing(true);
                    upload.mutate({ dryRun: true, create: true });
                  }}
                >
                  สร้างเวรที่ขาดและตรวจสอบอีกครั้ง
                </Button>
              </div>
            )}
            {result.errors.length > 0 && (
              <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                {result.errors.map((err) => (
                  <li
                    key={err.row}
                    className="rounded-lg bg-destructive/5 px-2 py-1 text-destructive"
                  >
                    แถว {err.row}
                    {err.email ? ` (${err.email})` : ''}: {err.messages.join('; ')}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </ResponsiveDialog>
  );
}
