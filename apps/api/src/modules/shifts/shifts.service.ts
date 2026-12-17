import { randomUUID } from 'node:crypto';
import type {
  BatchAssignmentsInput,
  BatchAssignmentsResultDto,
  createRecurringShiftsSchema,
  createShiftSchema,
  listShiftsQuerySchema,
  ShiftDto,
  updateSeriesSchema,
  updateShiftSchema,
} from '@rx/shared';
import type { z } from 'zod';
import { sendEmails, type EmailMessage } from '../../emails/mailer';
import { assignmentsEmail } from '../../emails/templates';
import { conflict, notFound } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import {
  addLocalDays,
  formatShiftWindow,
  localRange,
  localWeekday,
  shiftWindow,
  toLocalParts,
  todayLocal,
  zonedInstant,
} from '../../lib/time';
import { lockRowsById } from '../../lib/db';
import type { Prisma } from '../../generated/prisma/client';
import { cancelPendingSwapsForAssignments } from '../swaps/swaps.service';
import {
  findOverlappingAssignment,
  shiftInclude,
  toShiftDtos,
  type ShiftWithRelations,
} from './shift.queries';

type Tx = Prisma.TransactionClient;

async function getTag(db: Tx | typeof prisma, tagId: string) {
  const tag = await db.shiftTag.findUnique({ where: { id: tagId } });
  if (!tag) throw notFound('Shift tag not found');
  return tag;
}

async function lockShift(tx: Tx, id: string): Promise<ShiftWithRelations> {
  await lockRowsById(tx, 'Shift', [id]);
  const shift = await tx.shift.findUnique({ where: { id }, include: shiftInclude });
  if (!shift) throw notFound('Shift not found');
  return shift;
}

export async function listShifts(
  query: z.output<typeof listShiftsQuerySchema>,
  currentUserId: string,
): Promise<ShiftDto[]> {
  const { start, end } = localRange(query.from, query.to);
  const userFilter = query.mine ? currentUserId : query.userId;
  const shifts = await prisma.shift.findMany({
    where: {
      startTime: { gte: start, lt: end },
      ...(query.tagId && { tagId: query.tagId }),
      ...(userFilter && { assignments: { some: { userId: userFilter } } }),
    },
    include: shiftInclude,
    orderBy: { startTime: 'asc' },
  });
  const dtos = await toShiftDtos(prisma, shifts);
  return query.understaffed ? dtos.filter((s) => s.staffingStatus === 'UNDERSTAFFED') : dtos;
}

export async function getShift(id: string): Promise<ShiftDto> {
  const shift = await prisma.shift.findUnique({ where: { id }, include: shiftInclude });
  if (!shift) throw notFound('Shift not found');
  const [dto] = await toShiftDtos(prisma, [shift]);
  return dto as ShiftDto;
}

export async function createShift(input: z.output<typeof createShiftSchema>): Promise<ShiftDto> {
  const tag = await getTag(prisma, input.tagId);
  const { start, end } = shiftWindow(
    input.date,
    input.startTime ?? tag.defaultStartTime,
    input.endTime ?? tag.defaultEndTime,
  );
  const shift = await prisma.shift.create({
    data: {
      tagId: tag.id,
      startTime: start,
      endTime: end,
      requiredStaffCount: input.requiredStaffCount ?? tag.defaultRequiredStaff,
      notes: input.notes || null,
    },
    include: shiftInclude,
  });
  return (await toShiftDtos(prisma, [shift]))[0] as ShiftDto;
}

/** Clone the slot (times + headcount) onto every selected weekday; one recurrence group. */
export async function createRecurringShifts(
  input: z.output<typeof createRecurringShiftsSchema>,
): Promise<{ recurrenceGroupId: string; created: number; shifts: ShiftDto[] }> {
  const tag = await getTag(prisma, input.tagId);
  const startTime = input.startTime ?? tag.defaultStartTime;
  const endTime = input.endTime ?? tag.defaultEndTime;
  const requiredStaffCount = input.requiredStaffCount ?? tag.defaultRequiredStaff;
  const weekdays = new Set(input.daysOfWeek);
  const recurrenceGroupId = randomUUID();

  const data: Prisma.ShiftCreateManyInput[] = [];
  for (let date = input.startDate; date <= input.endDate; date = addLocalDays(date, 1)) {
    if (!weekdays.has(localWeekday(date))) continue;
    const { start, end } = shiftWindow(date, startTime, endTime);
    data.push({
      tagId: tag.id,
      startTime: start,
      endTime: end,
      requiredStaffCount,
      recurrenceGroupId,
      notes: input.notes || null,
    });
  }
  if (data.length === 0) throw conflict('No dates in the range fall on the selected weekdays');

  await prisma.shift.createMany({ data });
  const shifts = await prisma.shift.findMany({
    where: { recurrenceGroupId },
    include: shiftInclude,
    orderBy: { startTime: 'asc' },
  });
  return { recurrenceGroupId, created: shifts.length, shifts: await toShiftDtos(prisma, shifts) };
}

type ShiftChanges = {
  tagId?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  requiredStaffCount?: number;
  notes?: string | null;
};

/**
 * Apply edits to one locked shift. Moving a shift re-checks every assignee for
 * overlaps, cancels pending swaps on it (their 24-hour deadline was based on
 * the old time) and re-arms the reminder. Returns emails to send after commit.
 */
async function applyShiftChanges(
  tx: Tx,
  shift: ShiftWithRelations,
  changes: ShiftChanges,
): Promise<EmailMessage[]> {
  const data: Prisma.ShiftUncheckedUpdateInput = {};
  const emails: EmailMessage[] = [];

  if (changes.tagId && changes.tagId !== shift.tagId) {
    await getTag(tx, changes.tagId);
    data.tagId = changes.tagId;
  }
  if (changes.notes !== undefined) data.notes = changes.notes || null;

  if (changes.requiredStaffCount !== undefined) {
    if (changes.requiredStaffCount < shift.assignments.length) {
      throw conflict(
        `${shift.assignments.length} pharmacists are already assigned; unassign someone before lowering the headcount to ${changes.requiredStaffCount}`,
      );
    }
    data.requiredStaffCount = changes.requiredStaffCount;
  }

  if (
    changes.date !== undefined ||
    changes.startTime !== undefined ||
    changes.endTime !== undefined
  ) {
    const current = toLocalParts(shift.startTime);
    const { start, end } = shiftWindow(
      changes.date ?? current.date,
      changes.startTime ?? current.time,
      changes.endTime ?? toLocalParts(shift.endTime).time,
    );
    if (
      start.getTime() !== shift.startTime.getTime() ||
      end.getTime() !== shift.endTime.getTime()
    ) {
      for (const assignment of shift.assignments) {
        const clash = await findOverlappingAssignment(tx, assignment.userId, start, end, {
          excludeAssignmentIds: [assignment.id],
        });
        if (clash) {
          throw conflict(
            `${assignment.user.fullName} also works ${clash.shift.tag.name} (${formatShiftWindow(clash.shift.startTime, clash.shift.endTime)}), which would overlap the new time`,
          );
        }
      }
      const assignmentIds = shift.assignments.map((a) => a.id);
      emails.push(
        ...(await cancelPendingSwapsForAssignments(
          tx,
          assignmentIds,
          'The shift time was changed by an administrator, so the pending swap request was cancelled.',
        )),
      );
      await tx.shiftAssignment.updateMany({
        where: { id: { in: assignmentIds } },
        data: { reminderSent: false },
      });
      data.startTime = start;
      data.endTime = end;
    }
  }

  if (Object.keys(data).length > 0) await tx.shift.update({ where: { id: shift.id }, data });
  return emails;
}

export async function updateShift(
  id: string,
  changes: z.output<typeof updateShiftSchema>,
): Promise<ShiftDto> {
  const emails = await prisma.$transaction(async (tx) =>
    applyShiftChanges(tx, await lockShift(tx, id), changes),
  );
  await sendEmails(emails);
  return getShift(id);
}

function seriesStart(fromDate: string | undefined): Date {
  return zonedInstant(fromDate ?? todayLocal(), '00:00');
}

/** Edit every shift in a series starting on/after fromDate (default today); each keeps its own date. */
export async function updateSeries(
  recurrenceGroupId: string,
  input: z.output<typeof updateSeriesSchema>,
): Promise<{ updated: number }> {
  const { fromDate, ...changes } = input;
  const { emails, updated } = await prisma.$transaction(
    async (tx) => {
      const ids = await tx.shift.findMany({
        where: { recurrenceGroupId, startTime: { gte: seriesStart(fromDate) } },
        select: { id: true },
        orderBy: { startTime: 'asc' },
      });
      if (ids.length === 0) throw notFound('No upcoming shifts in this series');
      const emails: EmailMessage[] = [];
      for (const { id } of ids)
        emails.push(...(await applyShiftChanges(tx, await lockShift(tx, id), changes)));
      return { emails, updated: ids.length };
    },
    { timeout: 60_000 },
  );
  await sendEmails(emails);
  return { updated };
}

async function deleteShiftsInTx(tx: Tx, shiftIds: string[]): Promise<EmailMessage[]> {
  const assignments = await tx.shiftAssignment.findMany({
    where: { shiftId: { in: shiftIds } },
    select: { id: true },
  });
  const emails = await cancelPendingSwapsForAssignments(
    tx,
    assignments.map((a) => a.id),
    'The shift was removed from the schedule, so the pending swap request was cancelled.',
  );
  await tx.shift.deleteMany({ where: { id: { in: shiftIds } } });
  return emails;
}

export async function deleteShift(id: string): Promise<void> {
  const emails = await prisma.$transaction(async (tx) => {
    await lockShift(tx, id);
    return deleteShiftsInTx(tx, [id]);
  });
  await sendEmails(emails);
}

export async function deleteSeries(
  recurrenceGroupId: string,
  fromDate?: string,
): Promise<{ deleted: number }> {
  const { emails, deleted } = await prisma.$transaction(async (tx) => {
    const ids = (
      await tx.shift.findMany({
        where: { recurrenceGroupId, startTime: { gte: seriesStart(fromDate) } },
        select: { id: true },
      })
    ).map((s) => s.id);
    if (ids.length === 0) throw notFound('No upcoming shifts in this series');
    return { emails: await deleteShiftsInTx(tx, ids), deleted: ids.length };
  });
  await sendEmails(emails);
  return { deleted };
}

// ---------------------------------------------------------------------------
// Manual assignment
// ---------------------------------------------------------------------------

export async function assignUser(
  shiftId: string,
  userId: string,
  notify: boolean,
): Promise<ShiftDto> {
  const { shift, user } = await prisma.$transaction(async (tx) => {
    const shift = await lockShift(tx, shiftId);
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive || !user.worksShifts) throw notFound('Active pharmacist not found');
    if (shift.assignments.some((a) => a.userId === userId)) {
      throw conflict(`${user.fullName} is already assigned to this shift`);
    }
    if (shift.assignments.length >= shift.requiredStaffCount) {
      throw conflict(
        `This shift is fully staffed (${shift.assignments.length}/${shift.requiredStaffCount})`,
      );
    }
    const clash = await findOverlappingAssignment(tx, userId, shift.startTime, shift.endTime);
    if (clash) {
      throw conflict(
        `${user.fullName} already works ${clash.shift.tag.name} (${formatShiftWindow(clash.shift.startTime, clash.shift.endTime)}), which overlaps this shift`,
      );
    }
    await tx.shiftAssignment.create({ data: { shiftId, userId } });
    return { shift, user };
  });

  if (notify) {
    await sendEmails([
      assignmentsEmail({
        recipient: user,
        shifts: [{ tagName: shift.tag.name, startTime: shift.startTime, endTime: shift.endTime }],
      }),
    ]);
  }
  return getShift(shiftId);
}

export async function unassign(shiftId: string, assignmentId: string): Promise<void> {
  const emails = await prisma.$transaction(async (tx) => {
    const assignment = await tx.shiftAssignment.findUnique({ where: { id: assignmentId } });
    if (!assignment || assignment.shiftId !== shiftId) throw notFound('Assignment not found');
    await lockShift(tx, assignment.shiftId);
    const emails = await cancelPendingSwapsForAssignments(
      tx,
      [assignmentId],
      'An administrator changed the staffing of this shift, so the pending swap request was cancelled.',
    );
    await tx.shiftAssignment.delete({ where: { id: assignmentId } });
    return emails;
  });
  await sendEmails(emails);
}

export async function batchAssignments(
  input: BatchAssignmentsInput,
): Promise<BatchAssignmentsResultDto> {
  const { assign = [], unassign = [], notify = true } = input;
  if (assign.length === 0 && unassign.length === 0) {
    return { assignedCount: 0, unassignedCount: 0 };
  }

  // Deduplicate and filter out redundant operations
  const uniqueUnassign = Array.from(
    new Map(unassign.map((u) => [`${u.shiftId}:${u.userId}`, u])).values(),
  );
  const uniqueAssign = Array.from(
    new Map(assign.map((a) => [`${a.shiftId}:${a.userId}`, a])).values(),
  );

  const unassignKeys = new Set(uniqueUnassign.map((u) => `${u.shiftId}:${u.userId}`));
  const assignKeys = new Set(uniqueAssign.map((a) => `${a.shiftId}:${a.userId}`));

  // If someone unassigned and assigned the exact same pair in one batch, cancel both out
  const finalUnassign = uniqueUnassign.filter((u) => !assignKeys.has(`${u.shiftId}:${u.userId}`));
  const finalAssign = uniqueAssign.filter((a) => !unassignKeys.has(`${a.shiftId}:${a.userId}`));

  const { cancelEmails, assignedUserEmails, assignedCount, unassignedCount } =
    await prisma.$transaction(async (tx) => {
      let unassignedCount = 0;
      let assignedCount = 0;
      const cancelEmails: EmailMessage[] = [];

      // 1. Process unassignments first so freed seats become available for new assignments
      for (const item of finalUnassign) {
        const assignment = await tx.shiftAssignment.findUnique({
          where: { shiftId_userId: { shiftId: item.shiftId, userId: item.userId } },
          include: { shift: { include: { tag: true } }, user: true },
        });
        if (!assignment) continue;

        if (assignment.isSwapped) {
          throw conflict(
            `The shift on ${formatShiftWindow(assignment.shift.startTime, assignment.shift.endTime)} for ${assignment.user.fullName} has been swapped and cannot be unassigned`,
          );
        }

        await lockShift(tx, item.shiftId);
        const emails = await cancelPendingSwapsForAssignments(
          tx,
          [assignment.id],
          'An administrator changed the staffing of this shift, so the pending swap request was cancelled.',
        );
        cancelEmails.push(...emails);

        await tx.shiftAssignment.delete({ where: { id: assignment.id } });
        unassignedCount++;
      }

      // 2. Process assignments
      const newlyAssignedPerUser = new Map<
        string,
        {
          user: { id: string; fullName: string; email: string };
          shifts: { tagName: string; startTime: Date; endTime: Date }[];
        }
      >();

      for (const item of finalAssign) {
        const existing = await tx.shiftAssignment.findUnique({
          where: { shiftId_userId: { shiftId: item.shiftId, userId: item.userId } },
        });
        if (existing) continue;

        const user = await tx.user.findUnique({ where: { id: item.userId } });
        if (!user || !user.isActive || !user.worksShifts) {
          throw notFound('Active pharmacist not found');
        }

        const shift = await lockShift(tx, item.shiftId);
        const currentCount = await tx.shiftAssignment.count({ where: { shiftId: item.shiftId } });
        if (currentCount >= shift.requiredStaffCount) {
          throw conflict(
            `Shift ${shift.tag.name} (${formatShiftWindow(shift.startTime, shift.endTime)}) is already fully staffed (${currentCount}/${shift.requiredStaffCount})`,
          );
        }

        const clash = await findOverlappingAssignment(
          tx,
          item.userId,
          shift.startTime,
          shift.endTime,
        );
        if (clash) {
          throw conflict(
            `${user.fullName} already works ${clash.shift.tag.name} (${formatShiftWindow(clash.shift.startTime, clash.shift.endTime)}), which overlaps this shift`,
          );
        }

        await tx.shiftAssignment.create({
          data: { shiftId: item.shiftId, userId: item.userId },
        });
        assignedCount++;

        if (notify) {
          const entry = newlyAssignedPerUser.get(item.userId) ?? {
            user: { id: user.id, fullName: user.fullName, email: user.email },
            shifts: [],
          };
          entry.shifts.push({
            tagName: shift.tag.name,
            startTime: shift.startTime,
            endTime: shift.endTime,
          });
          newlyAssignedPerUser.set(item.userId, entry);
        }
      }

      const assignedUserEmails: EmailMessage[] = [];
      if (notify) {
        for (const entry of newlyAssignedPerUser.values()) {
          assignedUserEmails.push(
            assignmentsEmail({
              recipient: entry.user,
              shifts: entry.shifts,
            }),
          );
        }
      }

      return {
        cancelEmails,
        assignedUserEmails,
        assignedCount,
        unassignedCount,
      };
    });

  if (cancelEmails.length > 0) {
    await sendEmails(cancelEmails);
  }
  if (assignedUserEmails.length > 0) {
    await sendEmails(assignedUserEmails);
  }

  return { assignedCount, unassignedCount };
}
