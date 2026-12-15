import { type MyAssignmentDto, type SwapOptionDto } from '@rx/shared';
import { ArrowLeftRight, ChevronDown, Search } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { EmptyState, ErrorNotice, Segmented, Spinner } from '@/components/ui/misc';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { api, errorMessage } from '@/lib/api';
import { formatShiftFull, formatShiftDate, formatShiftTime } from '@/lib/dates';
import { SCHEDULE_KEYS, useApiMutation } from '@/lib/mutations';
import { useSwapOptions } from '@/lib/queries';
import { cn } from '@/lib/utils';
import {
  distinctTags,
  filterOptions,
  groupByDay,
  groupByPerson,
  loadRecentPeers,
  rememberPeer,
} from './swapPicker';

/**
 * Pick a co-worker's shift to trade for one of mine. The server lists only
 * valid options (not locked, not pending, more than 24h away, no overlap,
 * not already on my shift's roster).
 */
export function SwapDrawer({
  assignment,
  onClose,
}: {
  assignment: MyAssignmentDto | null;
  onClose: () => void;
}) {
  return (
    <ResponsiveDialog
      open={assignment !== null}
      onOpenChange={(open) => !open && onClose()}
      title="แลกเวร"
      description={
        assignment
          ? `เวร${assignment.shift.tag.name}ของคุณ ${formatShiftFull(assignment.shift.startTime, assignment.shift.endTime)}`
          : undefined
      }
    >
      {assignment && <SwapPicker key={assignment.id} assignment={assignment} onDone={onClose} />}
    </ResponsiveDialog>
  );
}

function SwapPicker({ assignment, onDone }: { assignment: MyAssignmentDto; onDone: () => void }) {
  const options = useSwapOptions(assignment.canSwap ? assignment.id : undefined);
  const [chosen, setChosen] = useState<SwapOptionDto | null>(null);
  const [search, setSearch] = useState('');
  const [tag, setTag] = useState<string | null>(null);
  const [view, setView] = useState<'day' | 'person'>('person');
  const [openPerson, setOpenPerson] = useState<string | null>(null);
  const [recent] = useState(() => loadRecentPeers());

  const request = useApiMutation(
    (target: SwapOptionDto) =>
      api.post('/swaps', {
        requesterAssignmentId: assignment.id,
        targetAssignmentId: target.assignmentId,
      }),
    {
      invalidate: SCHEDULE_KEYS,
      success: (_) => `ส่งคำขอแลกเวรถึง ${chosen?.fullName ?? 'เพื่อนร่วมงาน'} แล้ว`,
      onSuccess: () => {
        if (chosen) rememberPeer(chosen.userId);
        onDone();
      },
    },
  );

  if (!assignment.canSwap)
    return (
      <ErrorNotice message={assignment.swapBlockedReason ?? 'ไม่สามารถแลกเวรนี้ได้ในขณะนี้'} />
    );
  if (options.isPending) return <Spinner />;
  if (options.error) return <ErrorNotice message={errorMessage(options.error)} />;
  if (options.data.blockedReason) return <ErrorNotice message={options.data.blockedReason} />;

  const all = options.data.options;
  const list = filterOptions(all, { term: search, tagName: tag });
  const tags = distinctTags(all);
  const filtering = search.trim() !== '' || tag !== null;

  if (chosen) {
    return (
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border p-3 text-sm">
          <p>
            คุณยกเวร <strong>{assignment.shift.tag.name}</strong> วันที่{' '}
            {formatShiftFull(assignment.shift.startTime, assignment.shift.endTime)} ให้{' '}
            <strong>{chosen.fullName}</strong>
          </p>
          <p className="mt-2">
            และรับเวร <strong>{chosen.tagName}</strong> ของเขาวันที่{' '}
            {formatShiftFull(chosen.startTime, chosen.endTime)}
          </p>
        </div>
        <p className="text-sm text-muted-foreground">
          {chosen.fullName} จะได้รับอีเมลเพื่อยอมรับหรือปฏิเสธ การแลกที่สำเร็จนับเป็น 1
          ครั้งในเดือนนี้ของทั้งสองคน
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => setChosen(null)}>
            ย้อนกลับ
          </Button>
          <Button disabled={request.isPending} onClick={() => request.mutate(chosen)}>
            {request.isPending ? 'กำลังส่ง…' : 'ส่งคำขอ'}
          </Button>
        </div>
      </div>
    );
  }

  const people = view === 'person' ? groupByPerson(list, recent) : [];
  const days = view === 'day' ? groupByDay(list) : [];

  return (
    <div className="flex flex-col gap-3">
      <details className="rounded-xl border bg-muted/40 text-sm">
        <summary className="flex min-h-tap cursor-pointer items-center px-3 font-medium">
          วิธีแลกเวร
        </summary>
        <ol className="list-decimal space-y-1 px-8 pb-3 text-muted-foreground">
          <li>ค้นหาชื่อเพื่อน หรือกรองตามประเภทเวรและวันที่</li>
          <li>สลับมุมมอง “ตามวัน” หรือ “ตามคน” เพื่อดูเวรที่แลกได้</li>
          <li>แตะเวรที่ต้องการ แล้วตรวจสอบรายละเอียดก่อนกด “ส่งคำขอ”</li>
          <li>เพื่อนจะได้รับอีเมลเพื่อยอมรับหรือปฏิเสธ เวรจะเปลี่ยนเมื่อเพื่อนยอมรับเท่านั้น</li>
        </ol>
      </details>
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          type="search"
          aria-label="ค้นหาเพื่อนร่วมงาน ประเภทเวร หรือวันที่"
          placeholder="ค้นหาชื่อ เวร หรือวันที่"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-9"
        />
      </div>
      <Segmented
        label="มุมมองรายการ"
        value={view}
        onChange={setView}
        options={[          
          { value: 'person', label: 'ตามคน' },
		  { value: 'day', label: 'ตามวัน' },
        ]}
      />
      {tags.length > 1 && (
        <div
          className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
          role="group"
          aria-label="กรองตามประเภทเวร"
        >
          {[{ name: null, colorCode: '' }, ...tags].map((t) => (
            <button
              key={t.name ?? 'all'}
              type="button"
              aria-pressed={tag === t.name}
              onClick={() => setTag(t.name)}
              className={cn(
                'inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm',
                tag === t.name ? 'border-primary bg-primary/10 font-medium' : 'hover:bg-accent/50',
              )}
            >
              {t.name && (
                <span
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: t.colorCode }}
                  aria-hidden
                />
              )}
              {t.name ?? 'ทั้งหมด'}
            </button>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {filtering
          ? `พบ ${list.length} จาก ${all.length} เวร`
          : `แลกได้ ${all.length} เวร จาก ${new Set(all.map((o) => o.userId)).size} คน (ภายใน 90 วัน)`}
      </p>
      {list.length === 0 ? (
        <EmptyState icon={<ArrowLeftRight />} title="ไม่มีเวรที่แลกได้">
          {filtering ? (
            <Button
              variant="outline"
              onClick={() => {
                setSearch('');
                setTag(null);
              }}
            >
              ล้างตัวกรอง
            </Button>
          ) : (
            'เวรของเพื่อนร่วมงานที่อยู่ระหว่างรอดำเนินการ เริ่มภายใน 24 ชั่วโมง เวลาซ้อนทับกับเวรของคุณ หรือเจ้าของเวรแลกครบจำนวนครั้งต่อเดือนแล้ว จะไม่แสดงในรายการ'
          )}
        </EmptyState>
      ) : view === 'day' ? (
        <div className="flex flex-col gap-3">
          {days.map((day) => (
            <section key={day.key} className="flex flex-col gap-2">
              <h3 className="sticky top-0 z-10 bg-background py-1 text-xs font-semibold text-muted-foreground">
                {day.label}
              </h3>
              <ul className="flex flex-col gap-2">
                {day.options.map((option) => (
                  <li key={option.assignmentId}>
                    <OptionButton option={option} showName onPick={setChosen} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {people.map((person) => {
            const expanded =
              openPerson === person.userId || (search.trim() !== '' && people.length <= 3);
            return (
              <li key={person.userId} className="rounded-xl border">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpenPerson(expanded ? null : person.userId)}
                  className="flex min-h-tap w-full items-center gap-3 p-3 text-left"
                >
                  <span
                    className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium"
                    aria-hidden
                  >
                    {person.fullName.trim().charAt(0)}
                  </span>
                  <span className="flex-1">
                    <span className="block font-medium">{person.fullName}</span>
                    <span className="block text-sm text-muted-foreground">
                      {person.options.length} เวรที่แลกได้
                      {recent.includes(person.userId) && ' · แลกล่าสุด'}
                    </span>
                  </span>
                  <ChevronDown
                    className={cn(
                      'size-5 text-muted-foreground transition-transform',
                      expanded && 'rotate-180',
                    )}
                    aria-hidden
                  />
                </button>
                {expanded && (
                  <ul className="flex flex-col gap-2 border-t p-2">
                    {person.options.map((option) => (
                      <li key={option.assignmentId}>
                        <OptionButton option={option} showName={false} onPick={setChosen} />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function OptionButton({
  option,
  showName,
  onPick,
}: {
  option: SwapOptionDto;
  showName: boolean;
  onPick: (option: SwapOptionDto) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onPick(option)}
      className="flex min-h-tap w-full gap-3 rounded-xl border p-3 text-left hover:bg-accent/50"
    >
      <span
        className="w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: option.colorCode }}
        aria-hidden
      />
      <span className="flex-1">
        {showName && <span className="block font-medium">{option.fullName}</span>}
        <span className={cn('block text-sm', showName ? 'text-muted-foreground' : 'font-medium')}>
          {option.tagName} · {formatShiftDate(option.startTime)},{' '}
          {formatShiftTime(option.startTime, option.endTime)}
        </span>
      </span>
    </button>
  );
}
