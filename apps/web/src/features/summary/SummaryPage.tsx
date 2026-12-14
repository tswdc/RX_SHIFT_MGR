import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { ErrorNotice, PageHeader, Spinner } from '@/components/ui/misc';
import { Button } from '@/components/ui/button';
import { apiDownload, errorMessage } from '@/lib/api';
import { endOfMonth } from 'date-fns';
import { format, formatGregorian, formatShiftFull, now, parseISO } from '@/lib/dates';
import { useMe, useSummary, useSwapHistory } from '@/lib/queries';
import { SwapStatusBadge } from '@/components/swaps/SwapRequestCard';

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
  const swaps = useSwapHistory(from, to);
  const data = summary.data;
  const tagNames = data?.byTag.map((t) => t.name) ?? [];

  return (
    <div>
      <PageHeader
        title="สรุป"
        description="จำนวนเวรและความครบถ้วนของอัตรากำลังในช่วงเวลาที่เลือก"
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:max-w-md">
        <Field label="ตั้งแต่" htmlFor="sum-from">
          <Input id="sum-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="ถึง" htmlFor="sum-to">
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
        ส่งออกเป็น Excel
      </Button>
      {exportError && <ErrorNotice message={exportError} />}

      {summary.error && <ErrorNotice message={errorMessage(summary.error)} />}
      {!data ? (
        summary.isPending && <Spinner />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="จำนวนเวร" value={data.totals.shifts} />
            <Stat label="ชั่วโมงทำงาน" value={data.totals.hours} />
            <Stat label="เวรของคุณ" value={data.mine.total} />
            <Stat label="ชั่วโมงของคุณ" value={data.mine.hours} />
            <Stat label="ตำแหน่งที่เติมแล้ว" value={data.totals.seatsFilled} />
            <Stat label="ตำแหน่งว่าง" value={data.totals.seatsOpen} tone="warn" />
            <Stat label="เวรที่ขาดคน" value={data.totals.understaffedShifts} tone="warn" />
          </div>

          <section>
            <h2 className="mb-2 font-semibold">แยกตามประเภทเวร</h2>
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
                        {tag.shifts} เวร · {tag.hours} ชม.
                      </span>
                    </div>
                    <div
                      className="mt-3 h-2 overflow-hidden rounded-full bg-muted"
                      role="img"
                      aria-label={`เติมตำแหน่งแล้ว ${pct}%`}
                    >
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, backgroundColor: tag.colorCode }}
                      />
                    </div>
                    <div className="mt-1 text-sm text-muted-foreground">
                      เติมแล้ว {tag.seatsFilled}/{tag.seatsRequired} ตำแหน่ง ({pct}%)
                    </div>
                    <div className="mt-2 text-sm">
                      คุณ: <strong>{data.mine.byTag[tag.name] ?? 0}</strong>
                    </div>
                  </Card>
                );
              })}
            </div>
            <p className="mt-2 text-sm">
              รวมของคุณ: <strong>{data.mine.total}</strong> เวร
            </p>
          </section>

          {me?.role === 'ADMIN' && data.perPharmacist && (
            <section>
              <h2 className="mb-2 font-semibold">แยกตามเภสัชกร</h2>
              <ul className="flex flex-col gap-2 md:hidden">
                {data.perPharmacist.map((p) => (
                  <li key={p.userId}>
                    <Card className="p-3">
                      <div className="flex justify-between font-medium">
                        <span>{p.fullName}</span>
                        <span>
                          {p.total} · {p.hours} ชม.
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
                      <th className="p-3 font-medium">เภสัชกร</th>
                      {tagNames.map((name) => (
                        <th key={name} className="p-3 text-right font-medium">
                          {name}
                        </th>
                      ))}
                      <th className="p-3 text-right font-medium">รวม</th>
                      <th className="p-3 text-right font-medium">ชั่วโมง</th>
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

          <section>
            <h2 className="mb-2 font-semibold">ประวัติการแลกเวร</h2>
            {swaps.error && <ErrorNotice message={errorMessage(swaps.error)} />}
            {swaps.isPending ? (
              <Spinner />
            ) : !swaps.data?.length ? (
              <p className="text-sm text-muted-foreground">ไม่มีการแลกเวรในช่วงเวลานี้</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {swaps.data.map((s) => (
                  <li key={s.id}>
                    <Card className="flex flex-col gap-1 p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">
                          {s.requester.fullName} ⇄ {s.target.fullName}
                        </span>
                        <SwapStatusBadge status={s.status} />
                      </div>
                      <div>
                        {s.requester.fullName}: {s.requester.tagName} ·{' '}
                        {formatShiftFull(s.requester.startTime, s.requester.endTime)}
                      </div>
                      <div>
                        {s.target.fullName}: {s.target.tagName} ·{' '}
                        {formatShiftFull(s.target.startTime, s.target.endTime)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        ส่งเมื่อ {format(parseISO(s.createdAt), 'd MMM yyyy, HH:mm')}
                        {s.respondedAt &&
                          ` · ตอบเมื่อ ${format(parseISO(s.respondedAt), 'd MMM yyyy, HH:mm')}`}
                        {s.cancelledAt &&
                          ` · ยกเลิกเมื่อ ${format(parseISO(s.cancelledAt), 'd MMM yyyy, HH:mm')}`}
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
