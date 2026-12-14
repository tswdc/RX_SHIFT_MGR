import type { AuditLogDto } from '@rx/shared';
import { ScrollText, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/form';
import { EmptyState, ErrorNotice, Spinner } from '@/components/ui/misc';
import { errorMessage } from '@/lib/api';
import { TZDate } from '@date-fns/tz';
import { addDays } from 'date-fns';
import { config } from '@/lib/config';
import { format, fromLocalDate, parseISO, toLocalDate } from '@/lib/dates';
import { useAuditLogs, useCoworkers } from '@/lib/queries';

/** Thai label per action key; unknown keys fall back to the raw key. */
const ACTION_LABEL: Record<string, string> = {
  SIGN_IN: 'เข้าสู่ระบบ',
  'POST /swaps': 'ขอแลกเวร',
  'POST /swaps/admin': 'ผู้ดูแลสลับเวร',
  'POST /swaps/:id/cancel': 'ยกเลิกคำขอแลกเวร',
  'POST /swaps/:id/accept': 'ตอบรับคำขอแลกเวร',
  'POST /swaps/:id/decline': 'ปฏิเสธคำขอแลกเวร',
  'POST /auth/accept-terms': 'ยอมรับข้อกำหนด',
  'POST /shifts': 'สร้างเวร',
  'PATCH /shifts/:id': 'แก้ไขเวร',
  'DELETE /shifts/:id': 'ลบเวร',
  'POST /personnel': 'เพิ่มบุคลากร',
  'PATCH /personnel/:id': 'แก้ไขบุคลากร',
  'DELETE /personnel/:id': 'ลบบุคลากร',
  'POST /personnel/import': 'นำเข้าบุคลากร',
  'POST /shift-tags': 'เพิ่มประเภทเวร',
  'PATCH /shift-tags/:id': 'แก้ไขประเภทเวร',
  'DELETE /shift-tags/:id': 'ลบประเภทเวร',
  'POST /scheduler/auto-assign': 'จัดเวรอัตโนมัติ',
};

/** Filter groups: the value is matched against the action key on the server. */
const GROUPS = [
  { value: '', label: 'ทุกประเภท' },
  { value: 'SIGN_IN', label: 'เข้าสู่ระบบ' },
  { value: '/swaps', label: 'แลกเวร' },
  { value: '/shifts', label: 'เวร' },
  { value: '/scheduler', label: 'จัดเวรอัตโนมัติ' },
  { value: '/personnel', label: 'บุคลากร' },
  { value: '/shift-tags', label: 'ประเภทเวร' },
] as const;

type Tone = 'default' | 'full' | 'warning' | 'destructive' | 'outline';

function toneOf(action: string): Tone {
  if (action === 'SIGN_IN') return 'outline';
  if (action.startsWith('DELETE') || action.endsWith('/cancel') || action.endsWith('/decline')) {
    return 'destructive';
  }
  if (action.includes('/swaps')) return 'warning';
  if (action.startsWith('POST')) return 'full';
  return 'default';
}

const labelOf = (action: string) => ACTION_LABEL[action] ?? action;

const PRESETS = [
  { key: 'all', label: 'ทั้งหมด', days: null },
  { key: 'today', label: 'วันนี้', days: 0 },
  { key: '7', label: '7 วัน', days: 6 },
  { key: '30', label: '30 วัน', days: 29 },
] as const;

/** Start of a pharmacy-timezone calendar day, as an offset-carrying ISO instant. */
const dayStart = (date: string) => new TZDate(`${date}T00:00:00`, config.timeZone).toISOString();

function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function AuditPanel() {
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('');
  const [userId, setUserId] = useState('');
  const [preset, setPreset] = useState<string>('7');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const debouncedSearch = useDebounced(search.trim());
  const coworkers = useCoworkers();

  const range = useMemo(() => {
    if (preset === 'custom') {
      return {
        from: fromDate ? dayStart(fromDate) : undefined,
        to: toDate ? dayStart(toLocalDate(addDays(fromLocalDate(toDate), 1))) : undefined,
      };
    }
    const p = PRESETS.find((x) => x.key === preset);
    if (!p || p.days === null) return {};
    return { from: dayStart(toLocalDate(addDays(new Date(), -p.days))) };
  }, [preset, fromDate, toDate]);

  const logs = useAuditLogs({
    search: debouncedSearch || undefined,
    action: group || undefined,
    userId: userId || undefined,
    ...range,
  });

  const items = useMemo(() => logs.data?.pages.flatMap((p) => p.items) ?? [], [logs.data]);
  const days = useMemo(() => groupByDay(items), [items]);

  // Load the next page automatically when the end of the list scrolls into view.
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = logs;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasNextPage) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage) void fetchNextPage();
      },
      { rootMargin: '400px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, items.length]);

  const filtered = Boolean(search || group || userId || preset !== '7');
  const clear = () => {
    setSearch('');
    setGroup('');
    setUserId('');
    setPreset('7');
    setFromDate('');
    setToDate('');
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3 p-3">
        <Input
          type="search"
          placeholder="ค้นหาชื่อหรืออีเมลผู้ใช้"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="ค้นหาผู้ใช้"
        />
        <div className="grid gap-2 sm:grid-cols-2">
          <Select
            value={group}
            onChange={(e) => setGroup(e.target.value)}
            aria-label="ประเภทการกระทำ"
          >
            {GROUPS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </Select>
          <Select value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="ผู้ใช้">
            <option value="">ผู้ใช้ทุกคน</option>
            {coworkers.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="ช่วงเวลา">
          {[...PRESETS, { key: 'custom', label: 'กำหนดเอง' }].map((p) => (
            <Button
              key={p.key}
              size="sm"
              variant={preset === p.key ? 'default' : 'outline'}
              aria-pressed={preset === p.key}
              onClick={() => setPreset(p.key)}
            >
              {p.label}
            </Button>
          ))}
          {filtered && (
            <Button size="sm" variant="ghost" onClick={clear}>
              <X /> ล้างตัวกรอง
            </Button>
          )}
        </div>
        {preset === 'custom' && (
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="date"
              value={fromDate}
              max={toDate || undefined}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label="ตั้งแต่วันที่"
            />
            <Input
              type="date"
              value={toDate}
              min={fromDate || undefined}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="ถึงวันที่"
            />
          </div>
        )}
      </Card>

      {logs.isPending ? (
        <Spinner />
      ) : logs.error ? (
        <ErrorNotice message={errorMessage(logs.error)} />
      ) : items.length === 0 ? (
        <EmptyState icon={<ScrollText />} title="ไม่พบประวัติการใช้งาน">
          {filtered
            ? 'ลองเปลี่ยนหรือล้างตัวกรอง'
            : 'การเข้าสู่ระบบและการเปลี่ยนแปลงข้อมูลของผู้ใช้จะแสดงที่นี่'}
        </EmptyState>
      ) : (
        <>
          <div className="text-sm text-muted-foreground" aria-live="polite">
            แสดง {items.length} รายการล่าสุด
            {hasNextPage ? ' · เลื่อนลงเพื่อดูเพิ่มเติม' : ' · ครบทุกรายการแล้ว'}
          </div>
          {days.map(([day, rows]) => (
            <section key={day} aria-label={day}>
              <h3 className="sticky top-0 z-10 -mx-1 bg-background/95 px-1 py-2 text-sm font-semibold backdrop-blur">
                {day} <span className="font-normal text-muted-foreground">· {rows.length}</span>
              </h3>
              <ul className="flex flex-col divide-y rounded-xl border bg-card">
                {rows.map((row) => (
                  <li
                    key={row.id}
                    className="flex flex-col gap-1 p-3 md:flex-row md:items-center md:gap-4"
                  >
                    <time
                      className="w-14 shrink-0 text-xs tabular-nums text-muted-foreground md:text-sm"
                      dateTime={row.createdAt}
                    >
                      {format(parseISO(row.createdAt), 'HH:mm:ss')}
                    </time>
                    <div className="md:w-56 md:shrink-0">
                      <Badge variant={toneOf(row.action)}>{labelOf(row.action)}</Badge>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{row.actorName}</div>
                      <div className="truncate text-xs text-muted-foreground">{row.actorEmail}</div>
                    </div>
                    {row.entityId && (
                      <code className="text-xs text-muted-foreground" title={row.entityId}>
                        {row.entityId.slice(0, 8)}
                      </code>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div ref={sentinel} className="flex justify-center py-2">
            {hasNextPage && (
              <Button
                variant="outline"
                disabled={isFetchingNextPage}
                onClick={() => void fetchNextPage()}
              >
                {isFetchingNextPage ? 'กำลังโหลด…' : 'โหลดเพิ่มเติม'}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Rows (already newest first) grouped by pharmacy-timezone day, keeping order. */
function groupByDay(rows: AuditLogDto[]): [string, AuditLogDto[]][] {
  const out: [string, AuditLogDto[]][] = [];
  for (const row of rows) {
    const day = format(parseISO(row.createdAt), 'EEEE d MMM yyyy');
    const last = out[out.length - 1];
    if (last && last[0] === day) last[1].push(row);
    else out.push([day, [row]]);
  }
  return out;
}
