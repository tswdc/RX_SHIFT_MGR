import { z } from 'zod';
import {
  booleanQuerySchema,
  dateRangeSchema,
  headcountSchema,
  hexColorSchema,
  localDateSchema,
  timeOfDaySchema,
} from './common';

// ---------------------------------------------------------------------------
// Shift tags
// ---------------------------------------------------------------------------

export const shiftTagSchema = z.object({
  name: z.string().trim().min(1).max(100),
  colorCode: hexColorSchema,
  defaultStartTime: timeOfDaySchema,
  defaultEndTime: timeOfDaySchema,
  defaultRequiredStaff: headcountSchema.default(1),
});
export const createShiftTagSchema = shiftTagSchema.refine(
  (tag) => tag.defaultStartTime !== tag.defaultEndTime,
  { message: 'เวลาเริ่มและเวลาสิ้นสุดต้องไม่เท่ากัน', path: ['defaultEndTime'] },
);
export const updateShiftTagSchema = shiftTagSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'ระบุข้อมูลที่ต้องการอัปเดตอย่างน้อยหนึ่งช่อง');

export interface ShiftTagDto {
  id: string;
  name: string;
  colorCode: string;
  defaultStartTime: string;
  defaultEndTime: string;
  defaultRequiredStaff: number;
}

// ---------------------------------------------------------------------------
// Shifts
// ---------------------------------------------------------------------------

/**
 * Create one shift on a local date. Start/end default to the tag's times and
 * headcount to the tag's defaultRequiredStaff. An end time at or before the
 * start time means the shift ends on the next day.
 */
export const createShiftSchema = z.object({
  tagId: z.uuid(),
  date: localDateSchema,
  startTime: timeOfDaySchema.optional(),
  endTime: timeOfDaySchema.optional(),
  requiredStaffCount: headcountSchema.optional(),
  notes: z.string().trim().max(2000).optional(),
});

export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const; // 0 = Sunday

/** Clone a shift slot onto every selected weekday in a date range (one recurrence group). */
export const createRecurringShiftsSchema = z
  .object({
    tagId: z.uuid(),
    startDate: localDateSchema,
    endDate: localDateSchema,
    daysOfWeek: z
      .array(z.number().int().min(0).max(6))
      .min(1, 'เลือกวันในสัปดาห์อย่างน้อยหนึ่งวัน')
      .default([...WEEKDAYS]),
    startTime: timeOfDaySchema.optional(),
    endTime: timeOfDaySchema.optional(),
    requiredStaffCount: headcountSchema.optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .refine((v) => v.startDate <= v.endDate, {
    message: 'วันที่เริ่มต้นต้องไม่อยู่หลังวันที่สิ้นสุด',
    path: ['endDate'],
  })
  .refine((v) => (Date.parse(v.endDate) - Date.parse(v.startDate)) / 86_400_000 < 366, {
    message: 'เวรซ้ำจำกัดไม่เกินหนึ่งปี',
    path: ['endDate'],
  });

export const updateShiftSchema = z
  .object({
    tagId: z.uuid(),
    date: localDateSchema,
    startTime: timeOfDaySchema,
    endTime: timeOfDaySchema,
    requiredStaffCount: headcountSchema,
    notes: z.string().trim().max(2000).nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'ระบุข้อมูลที่ต้องการอัปเดตอย่างน้อยหนึ่งช่อง');

/** Edit every shift of a recurring series that starts on or after `fromDate` (default: today). */
export const updateSeriesSchema = z
  .object({
    fromDate: localDateSchema.optional(),
    tagId: z.uuid().optional(),
    startTime: timeOfDaySchema.optional(),
    endTime: timeOfDaySchema.optional(),
    requiredStaffCount: headcountSchema.optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .refine(
    ({ fromDate: _fromDate, ...changes }) =>
      Object.values(changes).some((value) => value !== undefined),
    'ระบุข้อมูลที่ต้องการอัปเดตอย่างน้อยหนึ่งช่อง',
  )
  .refine((v) => (v.startTime === undefined) === (v.endTime === undefined), {
    message: 'ต้องแก้ไขเวลาเริ่มและเวลาสิ้นสุดพร้อมกัน',
    path: ['endTime'],
  });

export const deleteSeriesQuerySchema = z.object({ fromDate: localDateSchema.optional() });

export const listShiftsQuerySchema = dateRangeSchema(366).and(
  z.object({
    tagId: z.uuid().optional(),
    userId: z.uuid().optional(),
    mine: booleanQuerySchema.optional(),
    understaffed: booleanQuerySchema.optional(),
  }),
);

export const assignUserSchema = z.object({ userId: z.uuid() });

export const batchAssignmentsSchema = z.object({
  assign: z.array(z.object({ shiftId: z.uuid(), userId: z.uuid() })).default([]),
  unassign: z.array(z.object({ shiftId: z.uuid(), userId: z.uuid() })).default([]),
  notify: z.boolean().default(true),
});
export type BatchAssignmentsInput = z.infer<typeof batchAssignmentsSchema>;

export interface BatchAssignmentsResultDto {
  assignedCount: number;
  unassignedCount: number;
}

export const importAssignmentsQuerySchema = z.object({
  dryRun: booleanQuerySchema.default(false),
  notify: booleanQuerySchema.default(true),
  /** Create shifts that do not exist yet (from the shift type's defaults) instead of failing the row. */
  createMissing: booleanQuerySchema.default(false),
});

/** A shift slot named in an import file that has not been created yet. */
export interface MissingShiftSlot {
  /** YYYY-MM-DD */
  date: string;
  /** Shift type name. */
  shift: string;
  /** HH:MM the shift would start at. */
  startTime: string;
}

export interface AssignmentImportRowError {
  /** 1-based row number in the file, counting the header row as row 1. */
  row: number;
  email?: string;
  messages: string[];
}

export interface AssignmentImportResult {
  dryRun: boolean;
  totalRows: number;
  /** New assignments created (or that would be, on a dry run). */
  assigned: number;
  /** Rows whose person already works that shift. */
  alreadyAssigned: number;
  /** Shifts created (or that would be, on a dry run) because `createMissing` was set. */
  createdShifts: number;
  /** Slots the file refers to that do not exist; set `createMissing` to create them. */
  missingShifts: MissingShiftSlot[];
  errors: AssignmentImportRowError[];
}

export type StaffingStatus = 'UNDERSTAFFED' | 'FULLY_STAFFED';

export interface ShiftAssignmentDto {
  id: string;
  userId: string;
  fullName: string;
  isSwapped: boolean;
  swappedFromUserId: string | null;
  /** True while a PENDING swap request involves this assignment. */
  hasPendingSwap: boolean;
  assignedAt: string;
}

export interface ShiftDto {
  id: string;
  tag: Pick<ShiftTagDto, 'id' | 'name' | 'colorCode'>;
  startTime: string;
  endTime: string;
  requiredStaffCount: number;
  assignedCount: number;
  staffingStatus: StaffingStatus;
  recurrenceGroupId: string | null;
  notes: string | null;
  assignments: ShiftAssignmentDto[];
}

export interface MyAssignmentDto {
  id: string;
  isSwapped: boolean;
  swappedFromUserId: string | null;
  /** Can this assignment be offered in a new swap right now? */
  canSwap: boolean;
  /** Why not, when canSwap is false. */
  swapBlockedReason: string | null;
  pendingSwapRequestId: string | null;
  shift: Omit<ShiftDto, 'assignments'> & { coworkers: { userId: string; fullName: string }[] };
}
