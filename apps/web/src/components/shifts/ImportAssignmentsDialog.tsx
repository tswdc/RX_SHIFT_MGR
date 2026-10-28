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
            ? `Checked ${r.totalRows} rows: no problems`
            : `Imported: ${r.assigned} assigned, ${r.alreadyAssigned} already assigned${
                r.createdShifts > 0 ? `, ${r.createdShifts} shifts created` : ''
              }`,
      onSuccess: (r) => {
        setResult(r);
        if (r.errors.length > 0) toast.error(`${r.errors.length} row(s) need fixing`);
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
      title="Import assignments"
      description="CSV or Excel with the columns date (YYYY-MM-DD), shift (the shift name), and email. Add startTime (HH:MM) only if a shift name occurs twice in one day. Shifts must already exist."
      footer={
        ready ? (
          <Button disabled={upload.isPending} onClick={() => upload.mutate({ dryRun: false })}>
            {result.createdShifts > 0 &&
              `Create ${result.createdShifts} ${result.createdShifts === 1 ? 'shift' : 'shifts'} and `}
            Assign {result.assigned} {result.assigned === 1 ? 'person' : 'people'}
          </Button>
        ) : (
          <Button
            disabled={!file || upload.isPending}
            onClick={() => upload.mutate({ dryRun: dryRunFirst })}
          >
            {upload.isPending ? 'Uploading…' : dryRunFirst ? 'Check file' : 'Import'}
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
          <Download /> Download the template
        </Button>
        <Field label="File" htmlFor="import-assignments-file">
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
          label="Check the file before importing (dry run)"
          checked={dryRunFirst}
          onChange={(e) => setDryRunFirst(e.target.checked)}
        />
        <CheckboxRow
          label="Email people about their new shifts"
          checked={notify}
          onChange={(e) => setNotify(e.target.checked)}
        />

        {result && (
          <div className="flex flex-col gap-2 rounded-xl border p-3 text-sm">
            <p className="font-medium">
              {result.errors.length > 0
                ? 'Nothing imported'
                : result.dryRun
                  ? 'Dry run: nothing saved yet'
                  : 'Import complete'}{' '}
              · {result.totalRows} rows
            </p>
            {result.errors.length === 0 && (
              <p>
                {result.assigned} new, {result.alreadyAssigned} already assigned
                {result.createdShifts > 0 && `, ${result.createdShifts} shifts will be created`}
              </p>
            )}
            {result.missingShifts.length > 0 && (
              <div className="flex flex-col gap-2 rounded-lg bg-amber-500/10 p-2">
                <p className="font-medium">
                  {result.missingShifts.length} shift
                  {result.missingShifts.length === 1 ? '' : 's'} in the file{' '}
                  {result.missingShifts.length === 1 ? 'does' : 'do'} not exist yet
                </p>
                <ul className="flex max-h-32 flex-col gap-0.5 overflow-y-auto">
                  {result.missingShifts.map((slot) => (
                    <li key={`${slot.date}|${slot.shift}|${slot.startTime}`}>
                      {slot.date} · {slot.shift} · {slot.startTime}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">
                  New shifts use the shift type&apos;s default hours and number of staff.
                </p>
                <Button
                  variant="outline"
                  disabled={upload.isPending}
                  onClick={() => {
                    setCreateMissing(true);
                    upload.mutate({ dryRun: true, create: true });
                  }}
                >
                  Create missing shifts and check again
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
                    Row {err.row}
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
