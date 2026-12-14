import { Router } from 'express';
import * as XLSX from 'xlsx';
import { analyticsQuerySchema, type AnalyticsSummary, type TagSummary } from '@rx/shared';
import { prisma } from '../../lib/prisma';
import { formatInstant, localRange } from '../../lib/time';
import { parseInput } from '../../lib/validation';
import { currentUser } from '../../middleware/requireRole';
import { listSwapHistory } from '../swaps/swaps.service';

export const analyticsRouter = Router();

const round = (hours: number) => Math.round(hours * 100) / 100;

/**
 * Staffing summary for a local date range: totals, open vs filled seats, a
 * per-tag breakdown, the caller's own counts and (admins) every active
 * pharmacist's ช่วงเช้า/ช่วงเย็น/total counts to verify even distribution.
 * Hours are shift length × assigned pharmacists. Tag-keyed maps use the tag name.
 */
async function buildSummary(
  from: string,
  to: string,
  user: { id: string; role: string },
): Promise<AnalyticsSummary> {
  const { start, end } = localRange(from, to);

  const shifts = await prisma.shift.findMany({
    where: { startTime: { gte: start, lt: end } },
    select: {
      requiredStaffCount: true,
      startTime: true,
      endTime: true,
      tag: { select: { id: true, name: true, colorCode: true } },
      assignments: { select: { userId: true } },
    },
  });

  const byTag = new Map<string, TagSummary>();
  const perUser = new Map<string, Map<string, number>>();
  const hoursByUser = new Map<string, number>();
  let seatsRequired = 0;
  let seatsFilled = 0;
  let understaffedShifts = 0;
  let totalHours = 0;

  for (const shift of shifts) {
    const length = (shift.endTime.getTime() - shift.startTime.getTime()) / 3_600_000;
    const filled = Math.min(shift.assignments.length, shift.requiredStaffCount);
    seatsRequired += shift.requiredStaffCount;
    seatsFilled += filled;
    if (shift.assignments.length < shift.requiredStaffCount) understaffedShifts += 1;

    const tag = byTag.get(shift.tag.id) ?? {
      tagId: shift.tag.id,
      name: shift.tag.name,
      colorCode: shift.tag.colorCode,
      shifts: 0,
      seatsRequired: 0,
      seatsFilled: 0,
      hours: 0,
    };
    tag.shifts += 1;
    tag.seatsRequired += shift.requiredStaffCount;
    tag.seatsFilled += filled;
    tag.hours += length * shift.assignments.length;
    totalHours += length * shift.assignments.length;
    byTag.set(shift.tag.id, tag);

    for (const { userId } of shift.assignments) {
      const counts = perUser.get(userId) ?? new Map<string, number>();
      counts.set(shift.tag.name, (counts.get(shift.tag.name) ?? 0) + 1);
      perUser.set(userId, counts);
      hoursByUser.set(userId, (hoursByUser.get(userId) ?? 0) + length);
    }
  }

  const countsFor = (userId: string) => {
    const counts = perUser.get(userId) ?? new Map<string, number>();
    return {
      byTag: Object.fromEntries(counts),
      total: [...counts.values()].reduce((a, b) => a + b, 0),
      hours: round(hoursByUser.get(userId) ?? 0),
    };
  };

  const summary: AnalyticsSummary = {
    from,
    to,
    totals: {
      shifts: shifts.length,
      seatsRequired,
      seatsFilled,
      seatsOpen: seatsRequired - seatsFilled,
      understaffedShifts,
      hours: round(totalHours),
    },
    byTag: [...byTag.values()]
      .map((t) => ({ ...t, hours: round(t.hours) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    mine: countsFor(user.id),
  };

  if (user.role === 'ADMIN') {
    const pharmacists = await prisma.user.findMany({
      where: { OR: [{ isActive: true, worksShifts: true }, { id: { in: [...perUser.keys()] } }] },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    });
    summary.perPharmacist = pharmacists.map((p) => ({
      userId: p.id,
      fullName: p.fullName,
      ...countsFor(p.id),
    }));
  }

  return summary;
}

analyticsRouter.get('/summary', async (req, res) => {
  const { from, to } = parseInput(analyticsQuerySchema, req.query);
  res.json(await buildSummary(from, to, currentUser(req)));
});

/** Swap requests created in the range: all of them for admins, otherwise the caller's own. */
analyticsRouter.get('/swaps', async (req, res) => {
  const { from, to } = parseInput(analyticsQuerySchema, req.query);
  const user = currentUser(req);
  const { start, end } = localRange(from, to);
  res.json(await listSwapHistory({ id: user.id, isAdmin: user.role === 'ADMIN' }, start, end));
});

/** The same summary as an Excel workbook: totals, by tag, per pharmacist (own row for non-admins) and swap history (same visibility as the page). */
analyticsRouter.get('/summary/export', async (req, res) => {
  const { from, to } = parseInput(analyticsQuerySchema, req.query);
  const user = currentUser(req);
  const s = await buildSummary(from, to, user);
  const tagNames = s.byTag.map((t) => t.name);

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ['Period', `${from} to ${to}`],
      ['Shifts', s.totals.shifts],
      ['Seats filled', s.totals.seatsFilled],
      ['Seats open', s.totals.seatsOpen],
      ['Understaffed shifts', s.totals.understaffedShifts],
      ['Working hours', s.totals.hours],
    ]),
    'Summary',
  );
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(
      s.byTag.map((t) => ({
        Tag: t.name,
        Shifts: t.shifts,
        'Seats required': t.seatsRequired,
        'Seats filled': t.seatsFilled,
        'Working hours': t.hours,
      })),
    ),
    'By tag',
  );
  const rows = s.perPharmacist ?? [{ fullName: 'You', ...s.mine }];
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(
      rows.map((p) => ({
        Pharmacist: p.fullName,
        ...Object.fromEntries(tagNames.map((name) => [name, p.byTag[name] ?? 0])),
        'Total shifts': p.total,
        'Working hours': p.hours,
      })),
    ),
    'Per pharmacist',
  );

  const { start, end } = localRange(from, to);
  const swaps = await listSwapHistory({ id: user.id, isAdmin: user.role === 'ADMIN' }, start, end);
  const when = (d: string | null) => (d ? formatInstant(new Date(d)) : '');
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(
      swaps.map((w) => ({
        Status: w.status,
        Requested: when(w.createdAt),
        Requester: w.requester.fullName,
        'Requester shift': `${w.requester.tagName} ${when(w.requester.startTime)}`,
        'Swapped with': w.target.fullName,
        'Their shift': `${w.target.tagName} ${when(w.target.startTime)}`,
        Responded: when(w.respondedAt),
        Cancelled: when(w.cancelledAt),
      })),
    ),
    'Swap history',
  );

  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  res
    .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .set('Content-Disposition', `attachment; filename="summary-${from}-to-${to}.xlsx"`)
    .send(buffer);
});
