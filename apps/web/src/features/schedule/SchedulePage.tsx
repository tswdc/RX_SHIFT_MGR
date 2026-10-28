import type { ShiftDto } from '@rx/shared';
import { CalendarDays, FileDown, LayoutGrid, List, Plus, Upload, Wand2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { UpcomingList } from '@/components/calendar/UpcomingList';
import { AutoAssignSheet } from '@/components/shifts/AutoAssignSheet';
import { ExportPdfDialog } from '@/components/shifts/ExportPdfDialog';
import { ImportAssignmentsDialog } from '@/components/shifts/ImportAssignmentsDialog';
import { ShiftDetailsSheet } from '@/components/shifts/ShiftDetailsSheet';
import { ShiftFormSheet, type ShiftFormTarget } from '@/components/shifts/ShiftFormSheet';
import { type GridSpan, ShiftPlanningGrid } from '@/components/shifts/ShiftPlanningGrid';
import { Button } from '@/components/ui/button';
import { CheckboxRow, Select } from '@/components/ui/form';
import { ErrorNotice, PageHeader, Segmented, Spinner } from '@/components/ui/misc';
import { useIsDesktop } from '@/hooks/useMediaQuery';
import { errorMessage } from '@/lib/api';
import {
  addDays,
  addMonths,
  fromLocalDate,
  monthEnd,
  monthStart,
  now,
  toLocalDate,
  weekStart,
} from '@/lib/dates';
import { useCoworkers, useMe, useShiftTags, useShifts } from '@/lib/queries';

// FullCalendar is the largest dependency; phones default to the list and may never need it.
const CalendarView = lazy(() =>
  import('@/components/calendar/CalendarView').then((m) => ({ default: m.CalendarView })),
);

type View = 'calendar' | 'list' | 'grid';

/**
 * The team schedule. Desktop defaults to the calendar grid, phones to the
 * agenda list (one day at a time, swipeable); either can switch views.
 */
export function SchedulePage() {
  const isDesktop = useIsDesktop();
  const { data: me } = useMe();
  const isAdmin = me?.role === 'ADMIN';
  const { data: tags = [] } = useShiftTags();
  const { data: coworkers = [] } = useCoworkers();

  const [view, setView] = useState<View | null>(null);
  const activeView: View = view ?? (isDesktop ? 'calendar' : 'list');
  const [selectedDay, setSelectedDay] = useState<Date>(now);
  const [calendarRange, setCalendarRange] = useState<{ from: string; to: string } | null>(null);
  const [gridSpan, setGridSpan] = useState<GridSpan>('week');
  const [tagId, setTagId] = useState('');
  const [userId, setUserId] = useState('');
  const [mine, setMine] = useState(false);
  const [understaffed, setUnderstaffed] = useState(false);
  const [showFirstNames, setShowFirstNames] = useState(false);

  const [selected, setSelected] = useState<ShiftDto | null>(null);
  const [formTarget, setFormTarget] = useState<ShiftFormTarget | null>(null);
  const [autoAssignOpen, setAutoAssignOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  // The list loads today through the next 12 months; the grid the selected week or month; the calendar what it shows.
  const range =
    activeView === 'calendar' && calendarRange
      ? calendarRange
      : activeView === 'grid' && gridSpan === 'month'
        ? {
            from: toLocalDate(monthStart(selectedDay)),
            to: toLocalDate(monthEnd(selectedDay)),
          }
        : activeView === 'list'
          ? { from: toLocalDate(now()), to: toLocalDate(addMonths(now(), 12)) }
          : {
              from: toLocalDate(weekStart(selectedDay)),
              to: toLocalDate(addDays(weekStart(selectedDay), 6)),
            };

  const shifts = useShifts({
    ...range,
    tagId: tagId || undefined,
    userId: userId || undefined,
    mine: mine || undefined,
    understaffed: understaffed || undefined,
  });

  // Keep the open sheet in sync with refetched data after a mutation.
  const selectedFresh = selected
    ? (shifts.data?.find((s) => s.id === selected.id) ?? selected)
    : null;

  return (
    <div>
      <PageHeader
        title="Schedule"
        actions={
          <>
            <Button variant="outline" onClick={() => setExportOpen(true)}>
              <FileDown /> Export PDF
            </Button>
            {isAdmin && (
              <>
                <Button variant="outline" onClick={() => setImportOpen(true)}>
                  <Upload /> Import
                </Button>
                <Button variant="outline" onClick={() => setAutoAssignOpen(true)}>
                  <Wand2 /> Auto-assign
                </Button>
                <Button
                  onClick={() => setFormTarget({ mode: 'create', date: toLocalDate(selectedDay) })}
                >
                  <Plus /> New shift
                </Button>
              </>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
        <Segmented
          label="View"
          value={activeView}
          onChange={setView}
          options={[
            { value: 'calendar', label: 'Calendar', icon: <CalendarDays /> },
            { value: 'list', label: 'List', icon: <List /> },
            { value: 'grid', label: 'Grid', icon: <LayoutGrid /> },
          ]}
        />
        <div className="grid grid-cols-2 gap-2 md:flex md:flex-1 md:flex-wrap md:items-center">
          <Select
            aria-label="Filter by shift tag"
            value={tagId}
            onChange={(e) => setTagId(e.target.value)}
            className="md:w-48"
          >
            <option value="">All shift tags</option>
            {tags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by pharmacist"
            value={userId}
            onChange={(e) => {
              setUserId(e.target.value);
              if (e.target.value) setMine(false);
            }}
            className="md:w-56"
          >
            <option value="">All pharmacists</option>
            {coworkers
              .filter((c) => c.worksShifts)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName}
                </option>
              ))}
          </Select>
          <CheckboxRow
            label="Only my shifts"
            checked={mine}
            onChange={(e) => {
              setMine(e.target.checked);
              if (e.target.checked) setUserId('');
            }}
          />
          <CheckboxRow
            label="Understaffed only"
            checked={understaffed}
            onChange={(e) => setUnderstaffed(e.target.checked)}
          />
          {activeView === 'calendar' && (
            <CheckboxRow
              label="Show first names"
              checked={showFirstNames}
              onChange={(e) => setShowFirstNames(e.target.checked)}
            />
          )}
        </div>
      </div>

      {shifts.error && <ErrorNotice message={errorMessage(shifts.error)} />}

      {activeView === 'calendar' ? (
        <Suspense fallback={<Spinner />}>
          <CalendarView
            shifts={shifts.data ?? []}
            meId={me?.id}
            onSelectShift={setSelected}
            onRangeChange={(start, end) =>
              setCalendarRange({ from: start, to: toLocalDate(addDays(fromLocalDate(end), -1)) })
            }
            onDateClick={isAdmin ? (date) => setFormTarget({ mode: 'create', date }) : undefined}
            showFirstNames={showFirstNames}
          />
        </Suspense>
      ) : activeView === 'grid' ? (
        shifts.isPending ? (
          <Spinner />
        ) : (
          <ShiftPlanningGrid
            shifts={shifts.data ?? []}
            selectedDay={selectedDay}
            onSelectDay={setSelectedDay}
            span={gridSpan}
            onSpanChange={setGridSpan}
            isAdmin={isAdmin}
            meId={me?.id}
            onSelectShift={setSelected}
            coworkers={coworkers}
          />
        )
      ) : shifts.isPending ? (
        <Spinner />
      ) : (
        <UpcomingList shifts={shifts.data ?? []} meId={me?.id} onSelectShift={setSelected} />
      )}

      <ShiftDetailsSheet
        shift={selectedFresh}
        me={me}
        onClose={() => setSelected(null)}
        onEdit={(shift) => {
          setSelected(null);
          setFormTarget({ mode: 'edit', shift });
        }}
      />
      <ExportPdfDialog open={exportOpen} onOpenChange={setExportOpen} />
      {isAdmin && (
        <>
          <ShiftFormSheet target={formTarget} onClose={() => setFormTarget(null)} />
          <ImportAssignmentsDialog open={importOpen} onOpenChange={setImportOpen} />
          <AutoAssignSheet
            open={autoAssignOpen}
            onOpenChange={setAutoAssignOpen}
            initialDate={selectedDay}
          />
        </>
      )}
    </div>
  );
}
