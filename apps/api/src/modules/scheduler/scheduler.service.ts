import type { AutoAssignResult, autoAssignSchema } from '@rx/shared';
import type { z } from 'zod';
import { sendEmails } from '../../emails/mailer';
import { assignmentsEmail, type ShiftInfo } from '../../emails/templates';
import { acquireTxAdvisoryLock, ident, sql } from '../../lib/db';
import { prisma } from '../../lib/prisma';
import type { Prisma } from '../../generated/prisma/client';
import { hours, localRange } from '../../lib/time';
import { assignFairly } from './fairAssign';

const DAY_MS = 86_400_000;

/**
 * Fill every open seat of the not-yet-started shifts in the period, fairly, in
 * one transaction. The period's shifts are row-locked and a global advisory
 * lock stops two auto-assign runs from interleaving.
 */
export async function autoAssign(
  input: z.output<typeof autoAssignSchema>,
): Promise<AutoAssignResult> {
  const { start: periodStart, end: periodEnd } = localRange(input.from, input.to);
  const gapMs = hours(input.minRestHours);
  const now = new Date();

  const { result, notifications } = await prisma.$transaction(
    async (tx) => {
      const releaseAdvisoryLock = await acquireTxAdvisoryLock(tx, 'rx-shift-mgr:auto-assign');
      try {
        return await assignInTransaction(tx);
      } finally {
        await releaseAdvisoryLock();
      }
    },
    { timeout: 60_000 },
  );
  async function assignInTransaction(tx: Prisma.TransactionClient) {
    {
      await tx.$queryRaw(
        sql`SELECT ${ident('id')} FROM ${ident('Shift')} WHERE ${ident('startTime')} >= ${periodStart} AND ${ident('startTime')} < ${periodEnd} FOR UPDATE`,
      );

      // Sequential: a transaction runs on one connection, which can't run queries in parallel.
      const shifts = await tx.shift.findMany({
        where: { startTime: { gte: periodStart, lt: periodEnd } },
        include: { assignments: { select: { userId: true } } },
      });
      const candidates = await tx.user.findMany({
        where: { isActive: true, worksShifts: true },
        select: { id: true, fullName: true, email: true },
      });
      const tags = await tx.shiftTag.findMany({ select: { id: true, name: true } });
      const tagName = new Map(tags.map((t) => [t.id, t.name]));
      const shiftById = new Map(shifts.map((s) => [s.id, s]));

      const existing = await tx.shiftAssignment.findMany({
        where: {
          userId: { in: candidates.map((c) => c.id) },
          shift: {
            startTime: { lt: new Date(periodEnd.getTime() + DAY_MS + gapMs) },
            endTime: { gt: new Date(periodStart.getTime() - DAY_MS - gapMs) },
          },
        },
        select: {
          userId: true,
          shift: { select: { tagId: true, startTime: true, endTime: true } },
        },
      });

      const engine = assignFairly({
        // Seats of shifts that already started are left alone.
        shifts: shifts
          .filter((s) => s.startTime > now)
          .map((s) => ({
            id: s.id,
            tagId: s.tagId,
            start: s.startTime,
            end: s.endTime,
            requiredStaffCount: s.requiredStaffCount,
            assignedUserIds: s.assignments.map((a) => a.userId),
          })),
        candidates,
        existing: existing.map((a) => ({
          userId: a.userId,
          tagId: a.shift.tagId,
          start: a.shift.startTime,
          end: a.shift.endTime,
          inPeriod: a.shift.startTime >= periodStart && a.shift.startTime < periodEnd,
        })),
        minRestMs: gapMs,
      });

      if (!input.dryRun && engine.picks.length > 0) {
        await tx.shiftAssignment.createMany({ data: engine.picks });
      }

      const people = new Map(candidates.map((c) => [c.id, c]));
      const result: AutoAssignResult = {
        dryRun: input.dryRun,
        seatsConsidered: engine.seatsConsidered,
        assignments: engine.picks.map((p) => {
          const shift = shiftById.get(p.shiftId);
          return {
            shiftId: p.shiftId,
            userId: p.userId,
            fullName: people.get(p.userId)?.fullName ?? '',
            tagName: (shift && tagName.get(shift.tagId)) ?? '',
            startTime: shift?.startTime.toISOString() ?? '',
          };
        }),
        unfilled: engine.unfilled.map((u) => {
          const shift = shiftById.get(u.shiftId);
          return {
            shiftId: u.shiftId,
            startTime: shift?.startTime.toISOString() ?? '',
            tagName: (shift && tagName.get(shift.tagId)) ?? '',
            openSeats: u.openSeats,
            reason: u.reason,
          };
        }),
        tallies: candidates
          .map((c) => {
            const tally = engine.tallies.get(c.id);
            return {
              userId: c.id,
              fullName: c.fullName,
              byTag: Object.fromEntries(
                [...(tally?.byTag ?? new Map<string, number>())].map(([tagId, count]) => [
                  tagName.get(tagId) ?? tagId,
                  count,
                ]),
              ),
              total: tally?.total ?? 0,
            };
          })
          .sort((a, b) => a.fullName.localeCompare(b.fullName)),
      };

      const notifications = new Map<string, ShiftInfo[]>();
      for (const pick of engine.picks) {
        const shift = shiftById.get(pick.shiftId);
        if (!shift) continue;
        notifications.set(pick.userId, [
          ...(notifications.get(pick.userId) ?? []),
          {
            tagName: tagName.get(shift.tagId) ?? 'Shift',
            startTime: shift.startTime,
            endTime: shift.endTime,
          },
        ]);
      }
      const recipients = [...notifications].flatMap(([userId, list]) => {
        const person = people.get(userId);
        return person ? [{ person, shifts: list }] : [];
      });
      return { result, notifications: recipients };
    }
  }

  if (!input.dryRun && input.notify) {
    await sendEmails(
      notifications.map(({ person, shifts }) => assignmentsEmail({ recipient: person, shifts })),
    );
  }
  return result;
}
