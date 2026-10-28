import {
  emailSchema,
  localDateSchema,
  timeOfDaySchema,
  type AssignmentImportResult,
  type AssignmentImportRowError,
  type MissingShiftSlot,
} from '@rx/shared';
import { AppError, unprocessable } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { headerKey, readSpreadsheet } from '../../lib/spreadsheet';
import { formatShiftWindow, localRange, overlaps, shiftWindow, toLocalParts } from '../../lib/time';
import { batchAssignments } from './shifts.service';

const MAX_IMPORT_ROWS = 2000;
export const ASSIGNMENT_TEMPLATE_CSV =
  'date,shift,email,startTime\n2026-11-02,ช่วงเช้า,jane.doe@example.com,\n';

const HEADER_ALIASES: Record<string, 'date' | 'shift' | 'email' | 'startTime'> = {
  date: 'date',
  day: 'date',
  shift: 'shift',
  shiftname: 'shift',
  shifttag: 'shift',
  tag: 'shift',
  email: 'email',
  emailaddress: 'email',
  mail: 'email',
  starttime: 'startTime',
  start: 'startTime',
};

function normalizeHeader(header: string): string {
  const key = headerKey(header);
  return HEADER_ALIASES[key] ?? key;
}

/** "8:00" → "08:00" so Excel-typed times match. */
const padTime = (value: string): string => (/^\d:\d{2}$/.test(value) ? `0${value}` : value);

interface ParsedRow {
  row: number;
  date: string;
  shift: string;
  email: string;
  startTime: string | undefined;
}

/**
 * Assign people to existing shifts from a file with the columns date
 * (YYYY-MM-DD), shift (the shift tag name), email and optional startTime
 * (HH:MM, only needed when a tag has several shifts on one day). All-or-nothing:
 * if any row is invalid the response lists every problem and nothing is saved.
 *
 * A row whose shift does not exist yet is an error, but the result lists those
 * slots in `missingShifts`; with `createMissing` they are created from the
 * shift type's default times and headcount, then filled.
 */
export async function importAssignments(
  buffer: Buffer,
  filename: string,
  dryRun: boolean,
  notify: boolean,
  createMissing = false,
): Promise<AssignmentImportResult> {
  const raw = await readSpreadsheet(buffer, filename, normalizeHeader);
  if (raw.length === 0) throw unprocessable('The file has no assignment rows');
  if (raw.length > MAX_IMPORT_ROWS) {
    throw unprocessable(`The file has ${raw.length} rows; the maximum is ${MAX_IMPORT_ROWS}`);
  }
  const columns = new Set(Object.keys(raw[0]?.values ?? {}));
  const missing = ['date', 'shift', 'email'].filter((column) => !columns.has(column));
  if (missing.length > 0) {
    throw unprocessable(
      `Missing required column(s): ${missing.join(', ')}. Expected: date, shift, email (optional: startTime)`,
    );
  }

  const errors: AssignmentImportRowError[] = [];
  const rows: ParsedRow[] = [];
  for (const { row, values } of raw) {
    const date = localDateSchema.safeParse((values.date ?? '').trim());
    const email = emailSchema.safeParse(values.email ?? '');
    const startTime = padTime((values.startTime ?? '').trim());
    const time = startTime === '' ? undefined : timeOfDaySchema.safeParse(startTime);
    const shift = (values.shift ?? '').trim();
    const messages = [
      ...(date.success ? [] : ['Date must be YYYY-MM-DD']),
      ...(shift ? [] : ['Shift name is required']),
      ...(email.success ? [] : ['A valid email is required']),
      ...(time && !time.success ? ['startTime must be HH:MM'] : []),
    ];
    if (!date.success || !email.success || !shift || (time && !time.success)) {
      errors.push({ row, ...(values.email?.trim() && { email: values.email.trim() }), messages });
      continue;
    }
    rows.push({ row, date: date.data, shift, email: email.data, startTime: time?.data });
  }

  const dates = rows.map((r) => r.date).sort();
  const window = dates.length > 0 ? localRange(dates[0] as string, dates.at(-1) as string) : null;
  const shifts = window
    ? await prisma.shift.findMany({
        where: { startTime: { gte: window.start, lt: window.end } },
        include: { tag: true, assignments: true },
      })
    : [];
  const tags = await prisma.shiftTag.findMany();
  const tagByName = new Map(tags.map((t) => [t.name.toLowerCase(), t]));
  const users = await prisma.user.findMany({ where: { email: { in: rows.map((r) => r.email) } } });
  const userByEmail = new Map(users.map((u) => [u.email, u]));

  type ShiftRow = (typeof shifts)[number];
  const shiftsByKey = new Map<string, ShiftRow[]>();
  for (const s of shifts) {
    const key = `${toLocalParts(s.startTime).date}|${s.tag.name.toLowerCase()}`;
    shiftsByKey.set(key, [...(shiftsByKey.get(key) ?? []), s]);
  }

  const fail = (r: ParsedRow, message: string) =>
    errors.push({ row: r.row, email: r.email, messages: [message] });

  // Slots that do not exist yet: reported, or (createMissing) planned as new shifts.
  const missingSlots = new Map<string, MissingShiftSlot>();
  const planned = new Map<string, ShiftRow>();
  const isPlanned = (shift: ShiftRow) => shift.id.startsWith('new:');
  const planShift = (r: ParsedRow): ShiftRow | null => {
    const tag = tagByName.get(r.shift.toLowerCase());
    if (!tag) return null;
    const time = r.startTime ?? tag.defaultStartTime;
    const key = `${r.date}|${tag.id}|${time}`;
    if (!createMissing) {
      missingSlots.set(key, { date: r.date, shift: tag.name, startTime: time });
      return null;
    }
    let shift = planned.get(key);
    if (!shift) {
      const { start, end } = shiftWindow(r.date, time, tag.defaultEndTime);
      const now = new Date();
      shift = {
        id: `new:${key}`,
        tagId: tag.id,
        startTime: start,
        endTime: end,
        requiredStaffCount: tag.defaultRequiredStaff,
        recurrenceGroupId: null,
        notes: null,
        createdAt: now,
        updatedAt: now,
        tag,
        assignments: [],
      };
      planned.set(key, shift);
    }
    return shift;
  };

  const pending: { row: ParsedRow; shift: ShiftRow; userId: string }[] = [];
  const firstRowFor = new Map<string, number>();
  let alreadyAssigned = 0;

  for (const r of rows) {
    const user = userByEmail.get(r.email);
    if (!user) {
      fail(r, 'No such person; import personnel first');
      continue;
    }
    if (!user.isActive || !user.worksShifts) {
      fail(r, `${user.fullName} is ${user.isActive ? 'not a shift worker' : 'deactivated'}`);
      continue;
    }
    const candidates = (shiftsByKey.get(`${r.date}|${r.shift.toLowerCase()}`) ?? []).filter(
      (s) => r.startTime === undefined || toLocalParts(s.startTime).time === r.startTime,
    );
    if (candidates.length > 1) {
      fail(r, `Several "${r.shift}" shifts on ${r.date}; fill in the startTime column`);
      continue;
    }
    const shift = candidates[0] ?? planShift(r);
    if (!shift) {
      fail(r, `No "${r.shift}" shift on ${r.date}${r.startTime ? ` at ${r.startTime}` : ''}`);
      continue;
    }
    const key = `${shift.id}:${user.id}`;
    const firstRow = firstRowFor.get(key);
    if (firstRow !== undefined) {
      fail(r, `Duplicate of row ${firstRow}`);
      continue;
    }
    firstRowFor.set(key, r.row);
    if (shift.assignments.some((a) => a.userId === user.id)) {
      alreadyAssigned++;
      continue;
    }
    pending.push({ row: r, shift, userId: user.id });
  }

  // Capacity and double-booking against current state plus the rest of the file.
  const addedPerShift = new Map<string, number>();
  const accepted: typeof pending = [];
  for (const item of pending) {
    const { shift, row, userId } = item;
    const added = (addedPerShift.get(shift.id) ?? 0) + 1;
    if (shift.assignments.length + added > shift.requiredStaffCount) {
      fail(row, `${shift.tag.name} on ${row.date} is full (${shift.requiredStaffCount} required)`);
      continue;
    }
    const clashInFile = accepted.find(
      (other) =>
        other.userId === userId &&
        overlaps(other.shift.startTime, other.shift.endTime, shift.startTime, shift.endTime),
    )?.shift;
    const clash =
      clashInFile ??
      (
        await prisma.shiftAssignment.findFirst({
          where: {
            userId,
            shift: { startTime: { lt: shift.endTime }, endTime: { gt: shift.startTime } },
          },
          include: { shift: { include: { tag: true } } },
        })
      )?.shift;
    if (clash) {
      fail(
        row,
        `Already works ${clash.tag.name} (${formatShiftWindow(clash.startTime, clash.endTime)}), which overlaps`,
      );
      continue;
    }
    addedPerShift.set(shift.id, added);
    accepted.push(item);
  }

  const result: AssignmentImportResult = {
    dryRun,
    totalRows: raw.length,
    assigned: accepted.length,
    alreadyAssigned,
    createdShifts: new Set(accepted.filter((a) => isPlanned(a.shift)).map((a) => a.shift.id)).size,
    missingShifts: [...missingSlots.values()].sort(
      (a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime),
    ),
    errors: errors.sort((a, b) => a.row - b.row),
  };
  if (result.errors.length > 0) {
    throw new AppError(422, 'IMPORT_INVALID', 'The file has errors; nothing was imported', result);
  }
  if (!dryRun && accepted.length > 0) {
    // Create the missing shifts first and swap their placeholder ids for the real ones.
    const realId = new Map<string, string>();
    const usedPlanned = new Map(
      accepted.filter((a) => isPlanned(a.shift)).map((a) => [a.shift.id, a.shift]),
    );
    for (const [placeholder, shift] of usedPlanned) {
      const created = await prisma.shift.create({
        data: {
          tagId: shift.tagId,
          startTime: shift.startTime,
          endTime: shift.endTime,
          requiredStaffCount: shift.requiredStaffCount,
        },
      });
      realId.set(placeholder, created.id);
    }
    try {
      await batchAssignments({
        assign: accepted.map(({ shift, userId }) => ({
          shiftId: realId.get(shift.id) ?? shift.id,
          userId,
        })),
        unassign: [],
        notify,
      });
    } catch (error) {
      // Do not leave empty shifts behind when the assignment step fails.
      if (realId.size > 0) {
        await prisma.shift.deleteMany({ where: { id: { in: [...realId.values()] } } });
      }
      throw error;
    }
  }
  return result;
}
