import { Router } from 'express';
import { analyticsQuerySchema, type AnalyticsSummary, type TagSummary } from '@rx/shared';
import { prisma } from '../../lib/prisma';
import { localRange } from '../../lib/time';
import { parseInput } from '../../lib/validation';
import { currentUser } from '../../middleware/requireRole';

export const analyticsRouter = Router();

/**
 * Staffing summary for a local date range: totals, open vs filled seats, a
 * per-tag breakdown, the caller's own counts and (admins) every active
 * pharmacist's Morning/Evening/total counts to verify even distribution.
 * Tag-keyed maps use the tag name.
 */
analyticsRouter.get('/summary', async (req, res) => {
  const { from, to } = parseInput(analyticsQuerySchema, req.query);
  const user = currentUser(req);
  const { start, end } = localRange(from, to);

  const shifts = await prisma.shift.findMany({
    where: { startTime: { gte: start, lt: end } },
    select: {
      requiredStaffCount: true,
      tag: { select: { id: true, name: true, colorCode: true } },
      assignments: { select: { userId: true } },
    },
  });

  const byTag = new Map<string, TagSummary>();
  const perUser = new Map<string, Map<string, number>>();
  let seatsRequired = 0;
  let seatsFilled = 0;
  let understaffedShifts = 0;

  for (const shift of shifts) {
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
    };
    tag.shifts += 1;
    tag.seatsRequired += shift.requiredStaffCount;
    tag.seatsFilled += filled;
    byTag.set(shift.tag.id, tag);

    for (const { userId } of shift.assignments) {
      const counts = perUser.get(userId) ?? new Map<string, number>();
      counts.set(shift.tag.name, (counts.get(shift.tag.name) ?? 0) + 1);
      perUser.set(userId, counts);
    }
  }

  const countsFor = (userId: string) => {
    const counts = perUser.get(userId) ?? new Map<string, number>();
    return {
      byTag: Object.fromEntries(counts),
      total: [...counts.values()].reduce((a, b) => a + b, 0),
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
    },
    byTag: [...byTag.values()].sort((a, b) => a.name.localeCompare(b.name)),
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

  res.json(summary);
});
