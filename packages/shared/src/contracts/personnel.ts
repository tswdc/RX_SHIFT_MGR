import { z } from 'zod';
import { ROLES } from '../domain';

/** Emails are compared case-insensitively and stored lower-cased. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'Must be a valid email address' }).max(320));

export const fullNameSchema = z
  .string()
  .trim()
  .min(1, 'Full name is required')
  .max(200, 'Full name must be at most 200 characters');

export const roleSchema = z.enum(ROLES);

export const createPersonnelSchema = z.object({
  email: emailSchema,
  fullName: fullNameSchema,
  role: roleSchema.default('PHARMACY'),
  /** Whether the person works shifts. Defaults to true for pharmacists, false for admins; false marks a pharmacist unavailable (e.g. on leave). */
  worksShifts: z.boolean().optional(),
  isActive: z.boolean().default(true),
});
export type CreatePersonnelInput = z.input<typeof createPersonnelSchema>;

export const updatePersonnelSchema = z
  .object({
    email: emailSchema,
    fullName: fullNameSchema,
    role: roleSchema,
    worksShifts: z.boolean(),
    isActive: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update');
export type UpdatePersonnelInput = z.input<typeof updatePersonnelSchema>;

const booleanQuery = z.enum(['true', 'false']).transform((value) => value === 'true');

export const listPersonnelQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  role: roleSchema.optional(),
  isActive: booleanQuery.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListPersonnelQuery = z.input<typeof listPersonnelQuerySchema>;

export const importPersonnelQuerySchema = z.object({
  dryRun: booleanQuery.default(false),
});

/** One row of a personnel import file (columns: email, fullName, role). */
export const personnelImportRowSchema = z.object({
  email: emailSchema,
  fullName: fullNameSchema,
  role: z
    .string()
    .trim()
    .toUpperCase()
    .default('PHARMACY')
    .transform((value) => (value === '' ? 'PHARMACY' : value))
    .pipe(roleSchema),
  /** Blank = default (new pharmacists yes, new admins no, existing people unchanged). */
  worksShifts: z
    .string()
    .trim()
    .toLowerCase()
    .transform((value, ctx) => {
      if (value === '') return undefined;
      if (['yes', 'y', 'true', '1'].includes(value)) return true;
      if (['no', 'n', 'false', '0'].includes(value)) return false;
      ctx.addIssue({ code: 'custom', message: 'worksShifts must be yes or no' });
      return z.NEVER;
    })
    .optional(),
});
export type PersonnelImportRow = z.output<typeof personnelImportRowSchema>;

export interface PersonnelDto {
  id: string;
  email: string;
  fullName: string;
  role: z.output<typeof roleSchema>;
  /** Whether this person works pharmacy shifts (always true for PHARMACY). */
  worksShifts: boolean;
  isActive: boolean;
  /** True once the person has signed in and is linked to their Entra ID account. */
  isLinked: boolean;
  createdAt: string;
  updatedAt: string;
}

/** What any signed-in user may see about a co-worker. */
export interface CoworkerDto {
  id: string;
  fullName: string;
  email: string;
  role: z.output<typeof roleSchema>;
  worksShifts: boolean;
}

export interface PersonnelImportRowError {
  /** 1-based row number in the file, counting the header row as row 1. */
  row: number;
  email?: string;
  messages: string[];
}

/** A valid row from the file and what the import does with it. */
export interface PersonnelImportPreviewRow {
  row: number;
  email: string;
  fullName: string;
  role: z.output<typeof roleSchema>;
  worksShifts: boolean;
  action: 'create' | 'update' | 'unchanged';
  /** For updates: human-readable list of what changes, e.g. "role: PHARMACY → ADMIN". */
  changes?: string[];
}

export interface PersonnelImportResult {
  dryRun: boolean;
  totalRows: number;
  created: number;
  updated: number;
  unchanged: number;
  /** Every valid row with the action that is (or would be) taken. */
  rows: PersonnelImportPreviewRow[];
  errors: PersonnelImportRowError[];
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}
