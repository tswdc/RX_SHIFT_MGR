import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/form';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { errorMessage } from '@/lib/api';
import { exportCalendarPdf, MAX_EXPORT_MONTHS, monthsBetween } from '@/lib/calendar-pdf';
import { format, fromLocalDate, now } from '@/lib/dates';

interface ExportPdfDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const MONTHS = Array.from({ length: 12 }, (_, i) =>
  format(fromLocalDate(`2000-${String(i + 1).padStart(2, '0')}-15`), 'MMM'),
);

/** Choose a month range (Thai Buddhist years) and print the calendar to PDF. */
export function ExportPdfDialog({ open, onOpenChange }: ExportPdfDialogProps) {
  const today = now();
  const [fromMonth, setFromMonth] = useState(today.getMonth());
  const [fromYear, setFromYear] = useState(today.getFullYear());
  const [toMonth, setToMonth] = useState(today.getMonth());
  const [toYear, setToYear] = useState(today.getFullYear());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const years = Array.from({ length: 6 }, (_, i) => today.getFullYear() - 1 + i);
  const months = monthsBetween(fromYear, fromMonth, toYear, toMonth);
  const invalid =
    months.length === 0
      ? 'The end month must not be before the start month.'
      : months.length > MAX_EXPORT_MONTHS
        ? `Choose at most ${MAX_EXPORT_MONTHS} months.`
        : null;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await exportCalendarPdf(months);
      onOpenChange(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const picker = (
    id: string,
    month: number,
    year: number,
    setMonth: (v: number) => void,
    setYear: (v: number) => void,
  ) => (
    <div className="grid grid-cols-2 gap-2">
      <Select id={`${id}-month`} value={month} onChange={(e) => setMonth(Number(e.target.value))}>
        {MONTHS.map((name, i) => (
          <option key={name} value={i}>
            {name}
          </option>
        ))}
      </Select>
      <Select id={`${id}-year`} value={year} onChange={(e) => setYear(Number(e.target.value))}>
        {years.map((y) => (
          <option key={y} value={y}>
            {y + 543}
          </option>
        ))}
      </Select>
    </div>
  );

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Export calendar to PDF"
      description="One landscape page per month. In the print dialog choose “Save as PDF”."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={run} disabled={busy || !!invalid}>
            {busy ? 'Preparing…' : 'Export'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="From" htmlFor="export-from-month">
          {picker('export-from', fromMonth, fromYear, setFromMonth, setFromYear)}
        </Field>
        <Field label="To" htmlFor="export-to-month">
          {picker('export-to', toMonth, toYear, setToMonth, setToYear)}
        </Field>
        {(invalid ?? error) && <p className="text-sm text-destructive">{invalid ?? error}</p>}
      </div>
    </ResponsiveDialog>
  );
}
