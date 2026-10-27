import type { ShiftAssignmentDto, ShiftDto } from '@rx/shared';
import { prisma } from '../../lib/prisma';
import type { Prisma } from '../../generated/prisma/client';

export type Db = Prisma.TransactionClient | typeof prisma;

export const shiftInclude = {
  tag: { select: { id: true, name: true, colorCode: true } },
  assignments: {
    include: { user: { select: { fullName: true } } },
    orderBy: { assignedAt: 'asc' },
  },
} satisfies Prisma.ShiftInclude;

export type ShiftWithRelations = Prisma.ShiftGetPayload<{ include: typeof shiftInclude }>;

/** Assignment ids that are on either side of a PENDING swap request. */
export async function pendingSwapAssignmentIds(
  db: Db,
  assignmentIds: string[],
): Promise<Set<string>> {
  if (assignmentIds.length === 0) return new Set();
  const pending = await db.shiftSwapRequest.findMany({
    where: {
      status: 'PENDING',
      OR: [
        { requesterAssignmentId: { in: assignmentIds } },
        { targetAssignmentId: { in: assignmentIds } },
      ],
    },
    select: { requesterAssignmentId: true, targetAssignmentId: true },
  });
  return new Set(pending.flatMap((p) => [p.requesterAssignmentId, p.targetAssignmentId]));
}

export function toShiftDto(shift: ShiftWithRelations, pending: Set<string>): ShiftDto {
  const assignments: ShiftAssignmentDto[] = shift.assignments.map((a) => ({
    id: a.id,
    userId: a.userId,
    fullName: a.user.fullName,
    isSwapped: a.isSwapped,
    swappedFromUserId: a.swappedFromUserId,
    hasPendingSwap: pending.has(a.id),
    assignedAt: a.assignedAt.toISOString(),
  }));
  return {
    id: shift.id,
    tag: shift.tag,
    startTime: shift.startTime.toISOString(),
    endTime: shift.endTime.toISOString(),
    requiredStaffCount: shift.requiredStaffCount,
    assignedCount: assignments.length,
    staffingStatus:
      assignments.length >= shift.requiredStaffCount ? 'FULLY_STAFFED' : 'UNDERSTAFFED',
    recurrenceGroupId: shift.recurrenceGroupId,
    notes: shift.notes,
    assignments,
  };
}

export async function toShiftDtos(db: Db, shifts: ShiftWithRelations[]): Promise<ShiftDto[]> {
  const pending = await pendingSwapAssignmentIds(
    db,
    shifts.flatMap((s) => s.assignments.map((a) => a.id)),
  );
  return shifts.map((shift) => toShiftDto(shift, pending));
}

/**
 * The user's first assignment whose shift overlaps [start, end), widened by
 * `gapMs` on both sides, ignoring the given assignments.
 */
export async function findOverlappingAssignment(
  db: Db,
  userId: string,
  start: Date,
  end: Date,
  options: { excludeAssignmentIds?: string[]; gapMs?: number } = {},
) {
  const gap = options.gapMs ?? 0;
  return db.shiftAssignment.findFirst({
    where: {
      userId,
      ...(options.excludeAssignmentIds?.length && { id: { notIn: options.excludeAssignmentIds } }),
      shift: {
        startTime: { lt: new Date(end.getTime() + gap) },
        endTime: { gt: new Date(start.getTime() - gap) },
      },
    },
    include: { shift: { include: { tag: { select: { name: true } } } } },
  });
}
