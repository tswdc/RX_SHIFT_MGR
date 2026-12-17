import { ident, insensitive, sql } from '../../lib/db';
import type {
  CoworkerDto,
  createPersonnelSchema,
  listPersonnelQuerySchema,
  Paginated,
  PersonnelDto,
  updatePersonnelSchema,
} from '@rx/shared';
import type { z } from 'zod';
import { conflict, notFound } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import type { Prisma, User } from '../../generated/prisma/client';

type Tx = Prisma.TransactionClient;
type CreateData = z.output<typeof createPersonnelSchema>;
type UpdateData = z.output<typeof updatePersonnelSchema>;
type ListQuery = z.output<typeof listPersonnelQuerySchema>;

function toPersonnelDto(user: User): PersonnelDto {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    worksShifts: user.worksShifts,
    isActive: user.isActive,
    isLinked: user.azureAdObjectId !== null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export async function listPersonnel(query: ListQuery): Promise<Paginated<PersonnelDto>> {
  const where: Prisma.UserWhereInput = {
    ...(query.role && { role: query.role }),
    ...(query.isActive !== undefined && { isActive: query.isActive }),
    ...(query.search && {
      OR: [
        { fullName: { contains: query.search, ...insensitive } },
        { email: { contains: query.search, ...insensitive } },
      ],
    }),
  };
  const { page, pageSize } = query;
  const [items, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.user.count({ where }),
  ]);
  return { items: items.map(toPersonnelDto), page, pageSize, total };
}

/** Active staff visible to every signed-in user (co-worker names, swap targets, filters). */
export async function listCoworkers(): Promise<CoworkerDto[]> {
  const users = await prisma.user.findMany({
    where: { isActive: true },
    select: { id: true, fullName: true, email: true, role: true, worksShifts: true },
    orderBy: { fullName: 'asc' },
  });
  return users;
}

export async function getPersonnel(id: string): Promise<PersonnelDto> {
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) throw notFound('Personnel record not found');
  return toPersonnelDto(user);
}

async function assertEmailAvailable(tx: Tx, email: string, exceptId?: string): Promise<void> {
  const existing = await tx.user.findFirst({
    where: {
      email: { equals: email, ...insensitive },
      ...(exceptId && { NOT: { id: exceptId } }),
    },
    select: { id: true },
  });
  if (existing) throw conflict(`A person with email ${email} already exists`);
}

export async function createPersonnel(data: CreateData): Promise<PersonnelDto> {
  return prisma.$transaction(async (tx) => {
    await assertEmailAvailable(tx, data.email);
    // Pharmacists work shifts unless marked unavailable (leave); an admin only when asked.
    const worksShifts = data.worksShifts ?? data.role === 'PHARMACY';
    const user = await tx.user.create({ data: { ...data, worksShifts } });
    return toPersonnelDto(user);
  });
}

/**
 * Refuse a change that would leave the organization without an active admin.
 * Locks the admin rows so two concurrent demotions cannot both pass the check.
 */
export async function assertActiveAdminRemains(tx: Tx, removingIds: string[]): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>(
    sql`SELECT ${ident('id')} FROM ${ident('User')} WHERE ${ident('role')} = 'ADMIN' AND ${ident('isActive')} = true FOR UPDATE`,
  );
  const remaining = rows.filter((row) => !removingIds.includes(row.id));
  if (remaining.length === 0) {
    throw conflict('At least one active administrator must remain');
  }
}

export interface DeactivationEffects {
  /** PENDING swap requests involving the user, now CANCELLED (Phase 3 notifies the other party). */
  cancelledSwapRequestIds: string[];
  /** Future shift assignments released so the seats can be refilled. */
  releasedAssignmentIds: string[];
}

/**
 * Side effects of taking someone off the roster: their open swap requests are
 * cancelled and their upcoming seats are released (past assignments stay as history).
 */
export async function releaseUserCommitments(
  tx: Tx,
  userId: string,
  now: Date,
): Promise<DeactivationEffects> {
  const pending = await tx.shiftSwapRequest.findMany({
    where: { status: 'PENDING', OR: [{ requesterId: userId }, { targetUserId: userId }] },
    select: { id: true },
  });
  const cancelledSwapRequestIds = pending.map((request) => request.id);
  if (cancelledSwapRequestIds.length > 0) {
    await tx.shiftSwapRequest.updateMany({
      where: { id: { in: cancelledSwapRequestIds } },
      data: { status: 'CANCELLED', cancelledAt: now, actionToken: null },
    });
  }

  const future = await tx.shiftAssignment.findMany({
    where: { userId, shift: { startTime: { gt: now } } },
    select: { id: true },
  });
  const releasedAssignmentIds = future.map((assignment) => assignment.id);
  if (releasedAssignmentIds.length > 0) {
    await tx.shiftAssignment.deleteMany({ where: { id: { in: releasedAssignmentIds } } });
  }

  return { cancelledSwapRequestIds, releasedAssignmentIds };
}

export async function updatePersonnel(
  actorId: string,
  id: string,
  changes: UpdateData,
): Promise<{ person: PersonnelDto; effects: DeactivationEffects | null }> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.user.findUnique({ where: { id } });
    if (!current) throw notFound('Personnel record not found');

    const losesAdmin =
      current.role === 'ADMIN' &&
      current.isActive &&
      (changes.role === 'PHARMACY' || changes.isActive === false);

    if (losesAdmin && actorId === id) {
      throw conflict('You cannot remove your own administrator access or deactivate yourself');
    }
    if (losesAdmin) await assertActiveAdminRemains(tx, [id]);
    if (changes.email && changes.email !== current.email) {
      await assertEmailAvailable(tx, changes.email, id);
    }

    const role = changes.role ?? current.role;
    // An admin becoming a pharmacist starts out available unless told otherwise.
    const becomingPharmacist = role === 'PHARMACY' && current.role !== 'PHARMACY';
    const worksShifts = changes.worksShifts ?? (becomingPharmacist ? true : current.worksShifts);

    const deactivating = current.isActive && changes.isActive === false;
    const leavingShifts = current.worksShifts && !worksShifts;
    const effects =
      deactivating || leavingShifts ? await releaseUserCommitments(tx, id, new Date()) : null;

    const updated = await tx.user.update({ where: { id }, data: { ...changes, worksShifts } });
    return { person: toPersonnelDto(updated), effects };
  });
}

/**
 * Permanently delete a person who has never worked a shift. Anyone with past
 * assignments must be deactivated instead so schedules and analytics keep
 * their history.
 */
export async function deletePersonnel(actorId: string, id: string): Promise<DeactivationEffects> {
  if (actorId === id) throw conflict('You cannot delete your own account');

  return prisma.$transaction(async (tx) => {
    const current = await tx.user.findUnique({ where: { id } });
    if (!current) throw notFound('Personnel record not found');
    if (current.role === 'ADMIN' && current.isActive) await assertActiveAdminRemains(tx, [id]);

    const now = new Date();
    const history = await tx.shiftAssignment.count({
      where: { userId: id, shift: { startTime: { lte: now } } },
    });
    if (history > 0) {
      throw conflict(
        `${current.fullName} has ${history} past shift assignment(s). Deactivate them instead to keep the schedule history.`,
      );
    }

    const effects = await releaseUserCommitments(tx, id, now);
    await tx.user.delete({ where: { id } });
    return effects;
  });
}
