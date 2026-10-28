import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { ErrorNotice, PageHeader, Spinner } from '@/components/ui/misc';
import { Button } from '@/components/ui/button';
import { apiDownload, errorMessage } from '@/lib/api';
import { endOfMonth } from 'date-fns';
import { formatGregorian, now } from '@/lib/dates';
import { useMe, useSummary } from '@/lib/queries';

const monthStart = () => formatGregorian(now(), 'yyyy-MM-01');
const monthEnd = () => {
  return formatGregorian(endOfMonth(now()), 'yyyy-MM-dd');
};

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'warn' }) {
  return (
    <Card className="p-4">
      <div
        className={
          tone === 'warn' && value > 0
            ? 'text-2xl font-semibold text-understaffed'
            : 'text-2xl font-semibold'
        }
      >
        {value}
      </div>
      <div className="text-sm text-muted-foreground">{label}</div>
    </Card>
  );
}

/** Staffing totals per tag, my own counts and (admins) every pharmacist's balance. */
export function SummaryPage() {
  const { data: me } = useMe();
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(monthEnd);
  const [exportError, setExportError] = useState('');
  const summary = useSummary(from, to);
  const data = summary.data;
  const tagNames = data?.byTag.map((t) => t.name) ?? [];

  return (
    <div>
      <PageHeader title="Summary" description="Shift counts and coverage for a period" />
      <div className="mb-4 grid grid-cols-2 gap-3 md:max-w-md">
        <Field label="From" htmlFor="sum-from">
          <Input id="sum-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To" htmlFor="sum-to">
          <Input id="sum-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <Button
        variant="outline"
        className="mb-4"
        disabled={!data}
        onClick={() => {
          setExportError('');
          apiDownload(
            `/analytics/summary/export?from=${from}&to=${to}`,
            `summary-${from}-to-${to}.xlsx`,
          ).catch((e) => setExportError(errorMessage(e)));
        }}
      >
        Export to Excel
      </Button>
      {exportError && <ErrorNotice message={exportError} />}

      {summary.error &&<ErrorNotice message={errorMessage(summary.error)} />}
      {!data ? (
        summary.isPending && <Spinner />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Shifts" value={data.totals.shifts} />
            <Stat label="Working hours" value={data.totals.hours} />
            <Stat label="Your shifts" value={data.mine.total} />
            <Stat label="Your hours" value={data.mine.hours} />
            <Stat label="Seats filled" value={data.totals.seatsFilled} />
            <Stat label="Seats open" value={data.totals.seatsOpen} tone="warn" />
            <Stat label="Understaffed shifts" value={data.totals.understaffedShifts} tone="warn" />
          </div>

          <section>
            <h2 className="mb-2 font-semibold">By shift tag</h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.byTag.map((tag) => {
                const pct = tag.seatsRequired
                  ? Math.round((tag.seatsFilled / tag.seatsRequired) * 100)
                  : 0;
                return (
                  <Card key={tag.tagId} className="p-4">
                    <div className="flex items-center gap-2 font-medium">
                      <span
                        className="size-3 rounded-full"
                        style={{ backgroundColor: tag.colorCode }}
                        aria-hidden
                      />
                      {tag.name}
                      <span className="ml-auto text-sm text-muted-foreground">
                        {tag.shifts} shifts · {tag.hours} h
                      </span>
                    </div>
                    <div
                      className="mt-3 h-2 overflow-hidden rounded-full bg-muted"
                      role="img"
                      aria-label={`${pct}% of seats filled`}
                    >
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, backgroundColor: tag.colorCode }}
                      />
                    </div>
                    <div className="mt-1 text-sm text-muted-foreground">
                      {tag.seatsFilled}/{tag.seatsRequired} seats filled ({pct}%)
                    </div>
                    <div className="mt-2 text-sm">
                      You: <strong>{data.mine.byTag[tag.name] ?? 0}</strong>
                    </div>
                  </Card>
                );
              })}
            </div>
            <p className="mt-2 text-sm">
              Your total: <strong>{data.mine.total}</strong> shift{data.mine.total === 1 ? '' : 's'}
            </p>
          </section>

          {me?.role === 'ADMIN' && data.perPharmacist && (
            <section>
              <h2 className="mb-2 font-semibold">Per pharmacist</h2>
              <ul className="flex flex-col gap-2 md:hidden">
                {data.perPharmacist.map((p) => (
                  <li key={p.userId}>
                    <Card className="p-3">
                      <div className="flex justify-between font-medium">
                        <span>{p.fullName}</span>
                        <span>
                          {p.total} · {p.hours} h
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                        {tagNames.map((name) => (
                          <span key={name}>
                            {name}: {p.byTag[name] ?? 0}
                          </span>
                        ))}
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
              <Card className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="p-3 font-medium">Pharmacist</th>
                      {tagNames.map((name) => (
                        <th key={name} className="p-3 text-right font-medium">
                          {name}
                        </th>
                      ))}
                      <th className="p-3 text-right font-medium">Total</th>
                      <th className="p-3 text-right font-medium">Hours</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.perPharmacist.map((p) => (
                      <tr key={p.userId} className="border-b last:border-0">
                        <td className="p-3">{p.fullName}</td>
                        {tagNames.map((name) => (
                          <td key={name} className="p-3 text-right tabular-nums">
                            {p.byTag[name] ?? 0}
                          </td>
                        ))}
                        <td className="p-3 text-right font-medium tabular-nums">{p.total}</td>
                        <td className="p-3 text-right tabular-nums">{p.hours}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
