import { z } from 'zod';
import type { SwapStatus } from '../domain';

/** Shown when someone has used all their swaps for the month. `who` is a name, or null for the viewer. */
export const swapLimitMessage = (limit: number, who: string | null = null): string =>
  `${who ?? 'คุณ'}แลกเวรครบ ${limit} ครั้งในเดือนนี้แล้ว`;
export const SWAP_CANCELLED_MESSAGE = 'ผู้ขอได้ยกเลิกคำขอแลกเวรนี้แล้ว';

export const createSwapSchema = z.object({
  requesterAssignmentId: z.uuid(),
  targetAssignmentId: z.uuid(),
});

/** An admin swaps two pharmacists' assignments directly. */
export const adminSwapSchema = z.object({
  assignmentAId: z.uuid(),
  assignmentBId: z.uuid(),
});

export const swapOptionsQuerySchema = z.object({ assignmentId: z.uuid() });

export const listSwapsQuerySchema = z.object({
  direction: z.enum(['sent', 'received', 'all']).default('all'),
  status: z.enum(['PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED']).optional(),
});

/** Body of the public email-link endpoint. */
export const respondWithTokenSchema = z.object({
  requestId: z.uuid(),
  token: z.string().min(16).max(200),
  decision: z.enum(['ACCEPT', 'DECLINE']),
});

export const viewWithTokenQuerySchema = z.object({
  requestId: z.uuid(),
  token: z.string().min(16).max(200),
});

export interface SwapSideDto {
  assignmentId: string;
  userId: string;
  fullName: string;
  shiftId: string;
  tagName: string;
  colorCode: string;
  startTime: string;
  endTime: string;
}

export interface SwapRequestDto {
  id: string;
  status: SwapStatus;
  /** The requester gives away this shift... */
  requester: SwapSideDto;
  /** ...and takes this one. */
  target: SwapSideDto;
  expiresAt: string;
  createdAt: string;
  respondedAt: string | null;
  cancelledAt: string | null;
}

export interface SwapOptionDto {
  assignmentId: string;
  userId: string;
  fullName: string;
  shiftId: string;
  tagName: string;
  colorCode: string;
  startTime: string;
  endTime: string;
}

/** What the email-link landing page shows. */
export interface SwapLinkViewDto {
  status: SwapStatus;
  /** Human-readable explanation for non-PENDING requests. */
  message: string | null;
  request: SwapRequestDto | null;
}
