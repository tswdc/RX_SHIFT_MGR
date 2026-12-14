import {
  SWAP_CANCELLED_MESSAGE,
  SWAP_MIN_LEAD_TIME_MS,
  swapLimitMessage,
  type MyAssignmentDto,
  type SwapLinkViewDto,
  type SwapOptionDto,
  type SwapRequestDto,
  type SwapSideDto,
  type SwapStatus,
} from '@rx/shared';
import { idempotencyKey } from '../../emails/EmailService';
import { sendEmails, type EmailMessage } from '../../emails/mailer';
import {
  swapAcceptedEmail,
  swapCancelledEmail,
  swapDeclinedEmail,
  swapExpiredEmail,
  swapRequestEmail,
  type ShiftInfo,
} from '../../emails/templates';
import { env } from '../../config/env';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import {
  addLocalDays,
  formatShiftWindow,
  overlaps,
  todayLocal,
  zonedInstant,
} from '../../lib/time';
import { generateActionToken, tokenMatches } from '../../lib/tokens';
import type { Prisma } from '../../generated/prisma/client';
import {
  findOverlappingAssignment,
  pendingSwapAssignmentIds,
  type Db,
} from '../shifts/shift.queries';

type Tx = Prisma.TransactionClient;

const assignmentInclude = {
  shift: { include: { tag: true } },
  user: true,
} satisfies Prisma.ShiftAssignmentInclude;
type LoadedAssignment = Prisma.ShiftAssignmentGetPayload<{ include: typeof assignmentInclude }>;

const swapInclude = {
  requesterAssignment: { include: { shift: { include: { tag: true } } } },
  targetAssignment: { include: { shift: { include: { tag: true } } } },
  requester: true,
  targetUser: true,
} satisfies Prisma.ShiftSwapRequestInclude;
type LoadedSwap = Prisma.ShiftSwapRequestGetPayload<{ include: typeof swapInclude }>;

const shiftInfo = (shift: {
  tag: { name: string };
  startTime: Date;
  endTime: Date;
}): ShiftInfo => ({
  tagName: shift.tag.name,
  startTime: shift.startTime,
  endTime: shift.endTime,
});

/**
 * Attach routing metadata: `senderUserId` makes it peer-to-peer mail (sent from
 * that pharmacist's mailbox when connected); the key, built from the request,
 * the event and the recipient, stops the same notice going out twice.
 */
function routed(
  email: EmailMessage,
  requestId: string,
  event: string,
  recipientId: string,
  senderUserId: string | null = null,
): EmailMessage {
  return {
    ...email,
    senderUserId,
    idempotencyKey: idempotencyKey(requestId, email.type, event, recipientId),
  };
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

function side(
  assignment: LoadedSwap['requesterAssignment'],
  user: { id: string; fullName: string },
): SwapSideDto {
  return {
    assignmentId: assignment.id,
    userId: user.id,
    fullName: user.fullName,
    shiftId: assignment.shiftId,
    tagName: assignment.shift.tag.name,
    colorCode: assignment.shift.tag.colorCode,
    startTime: assignment.shift.startTime.toISOString(),
    endTime: assignment.shift.endTime.toISOString(),
  };
}

function toSwapDto(request: LoadedSwap): SwapRequestDto {
  return {
    id: request.id,
    status: request.status,
    requester: side(request.requesterAssignment, request.requester),
    target: side(request.targetAssignment, request.targetUser),
    expiresAt: request.expiresAt.toISOString(),
    createdAt: request.createdAt.toISOString(),
    respondedAt: request.respondedAt?.toISOString() ?? null,
    cancelledAt: request.cancelledAt?.toISOString() ?? null,
  };
}

function statusMessage(status: SwapStatus): string | null {
  switch (status) {
    case 'PENDING':
      return null;
    case 'CANCELLED':
      return SWAP_CANCELLED_MESSAGE;
    case 'ACCEPTED':
      return 'This swap has already been accepted.';
    case 'DECLINED':
      return 'This swap request was declined.';
    case 'EXPIRED':
      return 'This swap request expired because it was not answered at least 24 hours before the shift.';
  }
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/** The last moment a swap of these two shifts may be created or accepted. */
const swapDeadline = (a: { startTime: Date }, b: { startTime: Date }): Date =>
  new Date(Math.min(a.startTime.getTime(), b.startTime.getTime()) - SWAP_MIN_LEAD_TIME_MS);

/** The current calendar month in the pharmacy time zone, as [start, end) instants. */
function swapMonth(): { start: Date; end: Date } {
  const monthStart = `${todayLocal().slice(0, 7)}-01`;
  const nextMonth = `${addLocalDays(monthStart, 32).slice(0, 7)}-01`;
  return { start: zonedInstant(monthStart, '00:00'), end: zonedInstant(nextMonth, '00:00') };
}

/**
 * Completed swaps per person this month. A swap counts for both people in it
 * (requester and target), whoever accepted it, and admin swaps count too.
 */
async function swapsUsedThisMonth(db: Db, userIds: string[]): Promise<Map<string, number>> {
  const { start, end } = swapMonth();
  const swaps = await db.shiftSwapRequest.findMany({
    where: {
      status: 'ACCEPTED',
      respondedAt: { gte: start, lt: end },
      OR: [{ requesterId: { in: userIds } }, { targetUserId: { in: userIds } }],
    },
    select: { requesterId: true, targetUserId: true },
  });
  const used = new Map<string, number>(userIds.map((id) => [id, 0]));
  for (const { requesterId, targetUserId } of swaps) {
    for (const id of [requesterId, targetUserId]) {
      if (used.has(id)) used.set(id, (used.get(id) ?? 0) + 1);
    }
  }
  return used;
}

/** Why an assignment cannot be offered for a swap right now, or null if it can. */
function swapBlockedReason(
  assignment: { shift: { startTime: Date } },
  hasPendingSwap: boolean,
  now: Date,
  limitReached = false,
): string | null {
  if (limitReached) return swapLimitMessage(env.SWAP_MAX_PER_PERSON);
  if (hasPendingSwap) return 'This shift already has a pending swap request';
  if (assignment.shift.startTime.getTime() - SWAP_MIN_LEAD_TIME_MS < now.getTime()) {
    return 'Swaps must be arranged at least 24 hours before the shift starts';
  }
  return null;
}

/**
 * Every rule a swap must satisfy, checked at creation and again inside the
 * acceptance transaction. Throws the first violation as a 400/409.
 */
async function assertSwapAllowed(
  db: Db,
  mine: LoadedAssignment,
  theirs: LoadedAssignment,
  now: Date,
  options: { ignoreRequestId?: string } = {},
): Promise<void> {
  if (mine.shiftId === theirs.shiftId) throw badRequest('A swap must involve two different shifts');
  if (mine.userId === theirs.userId) throw badRequest('You cannot swap a shift with yourself');

  if (!mine.user.isActive || !theirs.user.isActive)
    throw badRequest('Both pharmacists must be active');
  if (!theirs.user.worksShifts) throw badRequest('Shifts can only be swapped with pharmacists');

  // Monthly limit, for both people.
  const used = await swapsUsedThisMonth(db, [mine.userId, theirs.userId]);
  if ((used.get(mine.userId) ?? 0) >= env.SWAP_MAX_PER_PERSON) {
    throw badRequest(swapLimitMessage(env.SWAP_MAX_PER_PERSON, mine.user.fullName));
  }
  if ((used.get(theirs.userId) ?? 0) >= env.SWAP_MAX_PER_PERSON) {
    throw badRequest(swapLimitMessage(env.SWAP_MAX_PER_PERSON, theirs.user.fullName));
  }

  // 24-hour rule, measured from the earlier of the two shifts.
  if (now > swapDeadline(mine.shift, theirs.shift)) {
    throw badRequest(
      'Swaps must be requested and accepted at least 24 hours before the earlier shift starts',
    );
  }

  // Single active request per assignment, on either side.
  const pending = await db.shiftSwapRequest.findFirst({
    where: {
      status: 'PENDING',
      ...(options.ignoreRequestId && { id: { not: options.ignoreRequestId } }),
      OR: [
        { requesterAssignmentId: { in: [mine.id, theirs.id] } },
        { targetAssignmentId: { in: [mine.id, theirs.id] } },
      ],
    },
    select: { id: true },
  });
  if (pending) throw conflict('One of these shifts already has a pending swap request');

  // Co-worker check: neither may already be on the shift they would receive.
  const coworker = await db.shiftAssignment.findFirst({
    where: {
      OR: [
        { shiftId: mine.shiftId, userId: theirs.userId },
        { shiftId: theirs.shiftId, userId: mine.userId },
      ],
    },
    select: { userId: true },
  });
  if (coworker) {
    const who = coworker.userId === theirs.userId ? theirs.user.fullName : 'You';
    throw badRequest(`${who} already work${who === 'You' ? '' : 's'} on the shift being offered`);
  }

  // Neither may end up with two overlapping shifts.
  const mineClash = await findOverlappingAssignment(
    db,
    mine.userId,
    theirs.shift.startTime,
    theirs.shift.endTime,
    {
      excludeAssignmentIds: [mine.id],
    },
  );
  if (mineClash) {
    throw badRequest(
      `${mine.user.fullName} already works ${mineClash.shift.tag.name} (${formatShiftWindow(mineClash.shift.startTime, mineClash.shift.endTime)}), which overlaps the shift they would take`,
    );
  }
  const theirsClash = await findOverlappingAssignment(
    db,
    theirs.userId,
    mine.shift.startTime,
    mine.shift.endTime,
    {
      excludeAssignmentIds: [theirs.id],
    },
  );
  if (theirsClash) {
    throw badRequest(
      `${theirs.user.fullName} already works ${theirsClash.shift.tag.name} (${formatShiftWindow(theirsClash.shift.startTime, theirsClash.shift.endTime)}), which overlaps the shift they would take`,
    );
  }
}

/** Row-lock assignments in id order (deadlock-free) and load them. */
async function lockAssignments(tx: Tx, ids: string[]): Promise<Map<string, LoadedAssignment>> {
  const sorted = [...new Set(ids)].sort();
  await tx.$queryRaw`SELECT "id" FROM "ShiftAssignment" WHERE "id" = ANY(${sorted}::uuid[]) ORDER BY "id" FOR UPDATE`;
  const rows = await tx.shiftAssignment.findMany({
    where: { id: { in: sorted } },
    include: assignmentInclude,
  });
  return new Map(rows.map((row) => [row.id, row]));
}

async function lockSwap(tx: Tx, id: string): Promise<LoadedSwap> {
  await tx.$queryRaw`SELECT "id" FROM "ShiftSwapRequest" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const request = await tx.shiftSwapRequest.findUnique({ where: { id }, include: swapInclude });
  if (!request) throw notFound('Swap request not found');
  return request;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export async function createSwapRequest(
  requesterId: string,
  input: { requesterAssignmentId: string; targetAssignmentId: string },
): Promise<SwapRequestDto> {
  const now = new Date();
  const { request, token } = await prisma.$transaction(async (tx) => {
    const locked = await lockAssignments(tx, [
      input.requesterAssignmentId,
      input.targetAssignmentId,
    ]);
    const mine = locked.get(input.requesterAssignmentId);
    const theirs = locked.get(input.targetAssignmentId);
    if (!mine || !theirs) throw notFound('Shift assignment not found');
    if (mine.userId !== requesterId)
      throw forbidden('You can only offer your own shifts for a swap');

    await assertSwapAllowed(tx, mine, theirs, now);

    const { token, hash } = generateActionToken();
    const request = await tx.shiftSwapRequest.create({
      data: {
        requesterAssignmentId: mine.id,
        targetAssignmentId: theirs.id,
        requesterId: mine.userId,
        targetUserId: theirs.userId,
        actionToken: hash,
        expiresAt: swapDeadline(mine.shift, theirs.shift),
      },
      include: swapInclude,
    });
    return { request, token };
  });

  await sendEmails([
    routed(
      swapRequestEmail({
        requester: request.requester,
        target: request.targetUser,
        requesterShift: shiftInfo(request.requesterAssignment.shift),
        targetShift: shiftInfo(request.targetAssignment.shift),
        requestId: request.id,
        token,
        expiresAt: request.expiresAt,
      }),
      request.id,
      'REQUESTED',
      request.targetUserId,
      request.requesterId,
    ),
  ]);
  return toSwapDto(request);
}

/**
 * An admin swaps two pharmacists' shifts directly. Every swap rule still
 * applies; the request is recorded as ACCEPTED (for the history) and both
 * pharmacists are told, without the accept/decline step.
 */
export async function adminSwapAssignments(input: {
  assignmentAId: string;
  assignmentBId: string;
}): Promise<SwapRequestDto> {
  const now = new Date();
  const request = await prisma.$transaction(async (tx) => {
    const locked = await lockAssignments(tx, [input.assignmentAId, input.assignmentBId]);
    const a = locked.get(input.assignmentAId);
    const b = locked.get(input.assignmentBId);
    if (!a || !b) throw notFound('Shift assignment not found');
    await assertSwapAllowed(tx, a, b, now);

    // Recorded before the exchange: the table's integrity trigger checks the
    // owners and the unswapped state as they are right now.
    const request = await tx.shiftSwapRequest.create({
      data: {
        requesterAssignmentId: a.id,
        targetAssignmentId: b.id,
        requesterId: a.userId,
        targetUserId: b.userId,
        status: 'ACCEPTED',
        expiresAt: swapDeadline(a.shift, b.shift),
        respondedAt: now,
      },
      include: swapInclude,
    });
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      await tx.shiftAssignment.update({
        where: { id: from.id },
        data: {
          userId: to.userId,
          isSwapped: true,
          swappedFromUserId: from.userId,
          reminderSent: false,
        },
      });
    }
    return request;
  });

  const aShift = shiftInfo(request.requesterAssignment.shift);
  const bShift = shiftInfo(request.targetAssignment.shift);
  await sendEmails([
    routed(
      swapAcceptedEmail({
        recipient: request.requester,
        other: request.targetUser,
        newShift: bShift,
        oldShift: aShift,
      }),
      request.id,
      'ACCEPTED',
      request.requesterId,
    ),
    routed(
      swapAcceptedEmail({
        recipient: request.targetUser,
        other: request.requester,
        newShift: aShift,
        oldShift: bShift,
      }),
      request.id,
      'ACCEPTED',
      request.targetUserId,
    ),
  ]);
  return toSwapDto(request);
}

/** The requester withdraws a PENDING request. */
export async function cancelSwapRequest(
  userId: string,
  requestId: string,
): Promise<SwapRequestDto> {
  const request = await prisma.$transaction(async (tx) => {
    const request = await lockSwap(tx, requestId);
    if (request.requesterId !== userId)
      throw forbidden('Only the person who asked for the swap can cancel it');
    if (request.status !== 'PENDING') {
      throw conflict(
        `Only pending requests can be cancelled; this one is ${request.status.toLowerCase()}`,
      );
    }
    return tx.shiftSwapRequest.update({
      where: { id: requestId },
      data: { status: 'CANCELLED', cancelledAt: new Date(), actionToken: null },
      include: swapInclude,
    });
  });

  await sendEmails([
    routed(
      swapCancelledEmail({
        recipient: request.targetUser,
        requester: request.requester,
        target: request.targetUser,
        requesterShift: shiftInfo(request.requesterAssignment.shift),
        targetShift: shiftInfo(request.targetAssignment.shift),
      }),
      request.id,
      'CANCELLED',
      request.targetUserId,
      request.requesterId,
    ),
  ]);
  return toSwapDto(request);
}

export type SwapResponder = { userId: string } | { token: string };
type Outcome =
  | { kind: 'done'; request: LoadedSwap; emails: EmailMessage[] }
  | { kind: 'expired'; emails: EmailMessage[] };

/**
 * The target accepts or declines, either signed in or through the email link.
 * Acceptance re-checks every rule and exchanges the two assignees atomically,
 * locking both assignments so neither can ever be swapped again.
 */
export async function respondToSwapRequest(
  requestId: string,
  decision: 'ACCEPT' | 'DECLINE',
  responder: SwapResponder,
): Promise<SwapRequestDto> {
  const now = new Date();
  const outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
    const request = await lockSwap(tx, requestId);

    if ('userId' in responder && responder.userId !== request.targetUserId) {
      throw forbidden('Only the colleague who was asked can respond to this swap request');
    }
    if (request.status !== 'PENDING') {
      throw new AppError(
        409,
        `SWAP_${request.status}`,
        statusMessage(request.status) ?? 'Swap request is closed',
      );
    }
    if ('token' in responder && !tokenMatches(responder.token, request.actionToken)) {
      throw forbidden('This link is not valid. Open RX Shift Manager to respond.');
    }

    if (now > request.expiresAt) {
      await tx.shiftSwapRequest.update({
        where: { id: requestId },
        data: { status: 'EXPIRED', actionToken: null },
      });
      return {
        kind: 'expired',
        emails: [
          routed(
            swapExpiredEmail({
              requester: request.requester,
              target: request.targetUser,
              requesterShift: shiftInfo(request.requesterAssignment.shift),
            }),
            request.id,
            'EXPIRED',
            request.requesterId,
          ),
        ],
      };
    }

    if (decision === 'DECLINE') {
      const updated = await tx.shiftSwapRequest.update({
        where: { id: requestId },
        data: { status: 'DECLINED', respondedAt: now, actionToken: null },
        include: swapInclude,
      });
      return {
        kind: 'done',
        request: updated,
        emails: [
          routed(
            swapDeclinedEmail({
              requester: request.requester,
              target: request.targetUser,
              requesterShift: shiftInfo(request.requesterAssignment.shift),
              targetShift: shiftInfo(request.targetAssignment.shift),
            }),
            request.id,
            'DECLINED',
            request.requesterId,
            request.targetUserId,
          ),
        ],
      };
    }

    const locked = await lockAssignments(tx, [
      request.requesterAssignmentId,
      request.targetAssignmentId,
    ]);
    const mine = locked.get(request.requesterAssignmentId);
    const theirs = locked.get(request.targetAssignmentId);
    if (!mine || !theirs) throw notFound('One of the shifts no longer exists');
    if (mine.userId !== request.requesterId || theirs.userId !== request.targetUserId) {
      throw conflict(
        'These shifts were reassigned after the request was made, so the swap can no longer happen',
      );
    }
    await assertSwapAllowed(tx, mine, theirs, now, { ignoreRequestId: request.id });

    await tx.shiftAssignment.update({
      where: { id: mine.id },
      data: {
        userId: theirs.userId,
        isSwapped: true,
        swappedFromUserId: mine.userId,
        reminderSent: false,
      },
    });
    await tx.shiftAssignment.update({
      where: { id: theirs.id },
      data: {
        userId: mine.userId,
        isSwapped: true,
        swappedFromUserId: theirs.userId,
        reminderSent: false,
      },
    });
    const updated = await tx.shiftSwapRequest.update({
      where: { id: requestId },
      data: { status: 'ACCEPTED', respondedAt: now, actionToken: null },
      include: swapInclude,
    });

    return {
      kind: 'done',
      request: updated,
      emails: [
        // The answer goes to the requester from the colleague who accepted;
        // the colleague's own confirmation is a system notice.
        routed(
          swapAcceptedEmail({
            recipient: request.requester,
            other: request.targetUser,
            newShift: shiftInfo(theirs.shift),
            oldShift: shiftInfo(mine.shift),
          }),
          request.id,
          'ACCEPTED',
          request.requesterId,
          request.targetUserId,
        ),
        routed(
          swapAcceptedEmail({
            recipient: request.targetUser,
            other: request.requester,
            newShift: shiftInfo(mine.shift),
            oldShift: shiftInfo(theirs.shift),
          }),
          request.id,
          'ACCEPTED',
          request.targetUserId,
        ),
      ],
    };
  });

  await sendEmails(outcome.emails);
  if (outcome.kind === 'expired') {
    throw new AppError(409, 'SWAP_EXPIRED', statusMessage('EXPIRED') ?? 'Swap request expired');
  }
  return toSwapDto(outcome.request);
}

/**
 * Cancel PENDING requests touching these assignments (their shift moved or
 * was removed). Returns emails to send after the surrounding transaction commits.
 */
export async function cancelPendingSwapsForAssignments(
  tx: Tx,
  assignmentIds: string[],
  reason: string,
): Promise<EmailMessage[]> {
  if (assignmentIds.length === 0) return [];
  const pending = await tx.shiftSwapRequest.findMany({
    where: {
      status: 'PENDING',
      OR: [
        { requesterAssignmentId: { in: assignmentIds } },
        { targetAssignmentId: { in: assignmentIds } },
      ],
    },
    include: swapInclude,
  });
  if (pending.length === 0) return [];
  await tx.shiftSwapRequest.updateMany({
    where: { id: { in: pending.map((p) => p.id) }, status: 'PENDING' },
    data: { status: 'CANCELLED', cancelledAt: new Date(), actionToken: null },
  });
  return pending.flatMap((request) => {
    const args = {
      requester: request.requester,
      target: request.targetUser,
      requesterShift: shiftInfo(request.requesterAssignment.shift),
      targetShift: shiftInfo(request.targetAssignment.shift),
      reason,
    };
    return [
      routed(
        swapCancelledEmail({ ...args, recipient: request.requester }),
        request.id,
        'CANCELLED',
        request.requesterId,
      ),
      routed(
        swapCancelledEmail({ ...args, recipient: request.targetUser }),
        request.id,
        'CANCELLED',
        request.targetUserId,
      ),
    ];
  });
}

/** Mark PENDING requests past their 24-hour deadline as EXPIRED and tell the requester. */
export async function expireOverdueSwapRequests(now = new Date()): Promise<number> {
  const overdue = await prisma.shiftSwapRequest.findMany({
    where: { status: 'PENDING', expiresAt: { lt: now } },
    include: swapInclude,
  });
  if (overdue.length === 0) return 0;
  const { count } = await prisma.shiftSwapRequest.updateMany({
    where: { id: { in: overdue.map((r) => r.id) }, status: 'PENDING' },
    data: { status: 'EXPIRED', actionToken: null },
  });
  await sendEmails(
    overdue.map((request) =>
      routed(
        swapExpiredEmail({
          requester: request.requester,
          target: request.targetUser,
          requesterShift: shiftInfo(request.requesterAssignment.shift),
        }),
        request.id,
        'EXPIRED',
        request.requesterId,
      ),
    ),
  );
  return count;
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export async function listSwapRequests(
  userId: string,
  direction: 'sent' | 'received' | 'all',
  status?: SwapStatus,
): Promise<SwapRequestDto[]> {
  const who =
    direction === 'sent'
      ? { requesterId: userId }
      : direction === 'received'
        ? { targetUserId: userId }
        : { OR: [{ requesterId: userId }, { targetUserId: userId }] };
  const requests = await prisma.shiftSwapRequest.findMany({
    where: { ...who, ...(status && { status }) },
    include: swapInclude,
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return requests.map(toSwapDto);
}

/**
 * Swap history for the summary page: every request created in [start, end).
 * Admins see all of them, everyone else only the ones they sent or received.
 */
export async function listSwapHistory(
  user: { id: string; isAdmin: boolean },
  start: Date,
  end: Date,
): Promise<SwapRequestDto[]> {
  const requests = await prisma.shiftSwapRequest.findMany({
    where: {
      createdAt: { gte: start, lt: end },
      ...(!user.isAdmin && { OR: [{ requesterId: user.id }, { targetUserId: user.id }] }),
    },
    include: swapInclude,
    orderBy: { createdAt: 'desc' },
    take: 500,
  });
  return requests.map(toSwapDto);
}

export async function getSwapRequest(
  userId: string,
  isAdmin: boolean,
  id: string,
): Promise<SwapRequestDto> {
  const request = await prisma.shiftSwapRequest.findUnique({ where: { id }, include: swapInclude });
  if (!request) throw notFound('Swap request not found');
  if (!isAdmin && request.requesterId !== userId && request.targetUserId !== userId) {
    throw notFound('Swap request not found');
  }
  return toSwapDto(request);
}

/** What an email link shows. Closed requests only reveal their status. */
export async function viewSwapWithToken(
  requestId: string,
  token: string,
): Promise<SwapLinkViewDto> {
  const request = await prisma.shiftSwapRequest.findUnique({
    where: { id: requestId },
    include: swapInclude,
  });
  if (!request) throw notFound('Swap request not found');
  if (request.status !== 'PENDING') {
    return { status: request.status, message: statusMessage(request.status), request: null };
  }
  if (!tokenMatches(token, request.actionToken)) {
    throw forbidden('This link is not valid. Open RX Shift Manager to respond.');
  }
  return { status: request.status, message: null, request: toSwapDto(request) };
}

const OPTIONS_HORIZON_DAYS = 90;

/** Colleagues' assignments that the given assignment could be swapped with right now. */
export async function listSwapOptions(
  caller: { id: string; isAdmin: boolean },
  assignmentId: string,
): Promise<{ blockedReason: string | null; options: SwapOptionDto[] }> {
  const now = new Date();
  const mine = await prisma.shiftAssignment.findUnique({
    where: { id: assignmentId },
    include: assignmentInclude,
  });
  // Admins may arrange a swap for any pharmacist, so the assignment's owner is
  // the one swapping, not the caller.
  if (!mine || (mine.userId !== caller.id && !caller.isAdmin)) {
    throw notFound('Shift assignment not found');
  }
  const userId = mine.userId;

  const pendingMine = await pendingSwapAssignmentIds(prisma, [mine.id]);
  const myUsed = (await swapsUsedThisMonth(prisma, [userId])).get(userId) ?? 0;
  const blockedReason = swapBlockedReason(
    mine,
    pendingMine.has(mine.id),
    now,
    myUsed >= env.SWAP_MAX_PER_PERSON,
  );
  if (blockedReason) return { blockedReason, options: [] };

  const earliestStart = new Date(now.getTime() + SWAP_MIN_LEAD_TIME_MS);
  const horizon = new Date(now.getTime() + OPTIONS_HORIZON_DAYS * 86_400_000);
  const candidates = await prisma.shiftAssignment.findMany({
    where: {
      userId: { not: userId },
      shiftId: { not: mine.shiftId },
      user: { isActive: true, worksShifts: true },
      shift: { startTime: { gte: earliestStart, lte: horizon } },
    },
    include: {
      shift: { include: { tag: true, assignments: { select: { userId: true } } } },
      user: true,
    },
    orderBy: { shift: { startTime: 'asc' } },
  });
  if (candidates.length === 0) return { blockedReason: null, options: [] };

  // People who have used up their swaps this month can't take part either.
  const candidateUsed = await swapsUsedThisMonth(prisma, [
    ...new Set(candidates.map((c) => c.userId)),
  ]);
  const withCapacity = candidates.filter(
    (c) => (candidateUsed.get(c.userId) ?? 0) < env.SWAP_MAX_PER_PERSON,
  );
  if (withCapacity.length === 0) return { blockedReason: null, options: [] };

  const pending = await pendingSwapAssignmentIds(
    prisma,
    withCapacity.map((c) => c.id),
  );
  const myShiftUsers = new Set(
    (
      await prisma.shiftAssignment.findMany({
        where: { shiftId: mine.shiftId },
        select: { userId: true },
      })
    ).map((a) => a.userId),
  );

  // Every assignment of me and the candidates near the relevant window, for overlap checks.
  const userIds = [userId, ...new Set(withCapacity.map((c) => c.userId))];
  const windowStart = new Date(
    Math.min(mine.shift.startTime.getTime(), earliestStart.getTime()) - 86_400_000,
  );
  const windowEnd = new Date(
    Math.max(mine.shift.endTime.getTime(), horizon.getTime()) + 86_400_000,
  );
  const nearby = await prisma.shiftAssignment.findMany({
    where: {
      userId: { in: userIds },
      shift: { startTime: { lt: windowEnd }, endTime: { gt: windowStart } },
    },
    select: { id: true, userId: true, shift: { select: { startTime: true, endTime: true } } },
  });
  const byUser = new Map<string, typeof nearby>();
  for (const a of nearby) byUser.set(a.userId, [...(byUser.get(a.userId) ?? []), a]);
  const clashes = (uid: string, excludeId: string, start: Date, end: Date) =>
    (byUser.get(uid) ?? []).some(
      (a) => a.id !== excludeId && overlaps(a.shift.startTime, a.shift.endTime, start, end),
    );

  const options = withCapacity
    .filter(
      (c) =>
        !pending.has(c.id) &&
        !myShiftUsers.has(c.userId) &&
        !c.shift.assignments.some((a) => a.userId === userId) &&
        !clashes(userId, mine.id, c.shift.startTime, c.shift.endTime) &&
        !clashes(c.userId, c.id, mine.shift.startTime, mine.shift.endTime),
    )
    .map((c): SwapOptionDto => ({
      assignmentId: c.id,
      userId: c.userId,
      fullName: c.user.fullName,
      shiftId: c.shiftId,
      tagName: c.shift.tag.name,
      colorCode: c.shift.tag.colorCode,
      startTime: c.shift.startTime.toISOString(),
      endTime: c.shift.endTime.toISOString(),
    }));
  return { blockedReason: null, options };
}

/** The caller's assignments with swap eligibility, for "My Shifts". */
export async function listMyAssignments(
  userId: string,
  from: Date,
  to?: Date,
): Promise<MyAssignmentDto[]> {
  const now = new Date();
  const assignments = await prisma.shiftAssignment.findMany({
    where: { userId, shift: { startTime: { gte: from, ...(to && { lt: to }) } } },
    include: {
      shift: {
        include: {
          tag: { select: { id: true, name: true, colorCode: true } },
          assignments: { include: { user: { select: { fullName: true } } } },
        },
      },
    },
    orderBy: { shift: { startTime: 'asc' } },
  });
  const pending = await prisma.shiftSwapRequest.findMany({
    where: {
      status: 'PENDING',
      OR: [
        { requesterAssignmentId: { in: assignments.map((a) => a.id) } },
        { targetAssignmentId: { in: assignments.map((a) => a.id) } },
      ],
    },
    select: { id: true, requesterAssignmentId: true, targetAssignmentId: true },
  });
  const pendingByAssignment = new Map<string, string>();
  for (const p of pending) {
    pendingByAssignment.set(p.requesterAssignmentId, p.id);
    pendingByAssignment.set(p.targetAssignmentId, p.id);
  }

  const limitReached =
    ((await swapsUsedThisMonth(prisma, [userId])).get(userId) ?? 0) >= env.SWAP_MAX_PER_PERSON;

  return assignments.map((a) => {
    const pendingSwapRequestId = pendingByAssignment.get(a.id) ?? null;
    const reason = swapBlockedReason(a, pendingSwapRequestId !== null, now, limitReached);
    const { assignments: shiftAssignments, ...shift } = a.shift;
    return {
      id: a.id,
      isSwapped: a.isSwapped,
      swappedFromUserId: a.swappedFromUserId,
      canSwap: reason === null,
      swapBlockedReason: reason,
      pendingSwapRequestId,
      shift: {
        id: shift.id,
        tag: shift.tag,
        startTime: shift.startTime.toISOString(),
        endTime: shift.endTime.toISOString(),
        requiredStaffCount: shift.requiredStaffCount,
        assignedCount: shiftAssignments.length,
        staffingStatus:
          shiftAssignments.length >= shift.requiredStaffCount ? 'FULLY_STAFFED' : 'UNDERSTAFFED',
        recurrenceGroupId: shift.recurrenceGroupId,
        notes: shift.notes,
        coworkers: shiftAssignments
          .filter((s) => s.userId !== userId)
          .map((s) => ({ userId: s.userId, fullName: s.user.fullName })),
      },
    };
  });
}
