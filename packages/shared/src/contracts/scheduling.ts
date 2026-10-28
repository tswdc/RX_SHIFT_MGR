import { z } from 'zod';
import { dateRangeSchema } from './common';

export const autoAssignSchema = dateRangeSchema(62).and(
  z.object({
    /** Preview the result without saving anything. */
    dryRun: z.boolean().default(false),
    /** Email each pharmacist the shifts they were given. */
    notify: z.boolean().default(true),
    /** Minimum hours between two shifts of the same pharmacist (0 = only prevent overlaps). */
    minRestHours: z.number().min(0).max(24).default(0),
  }),
);

export interface AutoAssignmentDto {
  shiftId: string;
  userId: string;
  fullName: string;
  tagName: string;
  startTime: string;
}

export interface AutoAssignResult {
  dryRun: boolean;
  seatsConsidered: number;
  assignments: AutoAssignmentDto[];
  /** Seats that no eligible pharmacist could take. */
  unfilled: {
    shiftId: string;
    startTime: string;
    tagName: string;
    openSeats: number;
    reason: string;
  }[];
  /** Per-pharmacist tag counts in the period after the run. */
  tallies: { userId: string; fullName: string; byTag: Record<string, number>; total: number }[];
}

export const analyticsQuerySchema = dateRangeSchema(366);

export interface TagSummary {
  tagId: string;
  name: string;
  colorCode: string;
  shifts: number;
  seatsRequired: number;
  seatsFilled: number;
  /** Assigned working hours (shift length × assigned pharmacists). */
  hours: number;
}

export interface AnalyticsSummary {
  from: string;
  to: string;
  totals: {
    shifts: number;
    seatsRequired: number;
    seatsFilled: number;
    seatsOpen: number;
    understaffedShifts: number;
    hours: number;
  };
  byTag: TagSummary[];
  /** The caller's own counts per tag. */
  mine: { byTag: Record<string, number>; total: number; hours: number };
  /** ADMIN only: every active pharmacist's counts, to check even distribution. */
  perPharmacist?: {
    userId: string;
    fullName: string;
    byTag: Record<string, number>;
    total: number;
    hours: number;
  }[];
}
