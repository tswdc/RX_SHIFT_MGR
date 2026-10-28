import {
  personnelImportRowSchema,
  type PersonnelImportPreviewRow,
  type PersonnelImportResult,
  type PersonnelImportRow,
  type PersonnelImportRowError,
} from '@rx/shared';
import { AppError, unprocessable } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { headerKey, readSpreadsheet } from '../../lib/spreadsheet';
import { assertActiveAdminRemains, releaseUserCommitments } from './personnel.service';

const MAX_IMPORT_ROWS = 2000;
export const IMPORT_TEMPLATE_CSV =
  'email,fullName,role,worksShifts\njane.doe@example.com,Jane Doe,PHARMACY,yes\n';

/** Map header spellings people actually use in spreadsheets onto our columns. */
const HEADER_ALIASES: Record<string, 'email' | 'fullName' | 'role' | 'worksShifts'> = {
  email: 'email',
  emailaddress: 'email',
  mail: 'email',
  fullname: 'fullName',
  name: 'fullName',
  displayname: 'fullName',
  role: 'role',
  worksshifts: 'worksShifts',
  pharmacist: 'worksShifts',
};

function normalizeHeader(header: string): string {
  const key = headerKey(header);
  return HEADER_ALIASES[key] ?? key;
}

/** Read the file and validate every row; no database access. */
async function parsePersonnelFile(
  buffer: Buffer,
  filename: string,
): Promise<{
  rows: (PersonnelImportRow & { row: number })[];
  errors: PersonnelImportRowError[];
  totalRows: number;
}> {
  const raw = await readSpreadsheet(buffer, filename, normalizeHeader);

  if (raw.length === 0) throw unprocessable('The file has no personnel rows');
  if (raw.length > MAX_IMPORT_ROWS) {
    throw unprocessable(`The file has ${raw.length} rows; the maximum is ${MAX_IMPORT_ROWS}`);
  }
  const columns = new Set(Object.keys(raw[0]?.values ?? {}));
  const missing = ['email', 'fullName'].filter((column) => !columns.has(column));
  if (missing.length > 0) {
    throw unprocessable(
      `Missing required column(s): ${missing.join(', ')}. Expected: email, fullName, role (optional: worksShifts)`,
    );
  }

  const rows: (PersonnelImportRow & { row: number })[] = [];
  const errors: PersonnelImportRowError[] = [];
  const firstRowByEmail = new Map<string, number>();

  for (const { row, values } of raw) {
    const parsed = personnelImportRowSchema.safeParse({
      email: values.email,
      fullName: values.fullName,
      role: values.role,
      worksShifts: values.worksShifts,
    });
    if (!parsed.success) {
      errors.push({
        row,
        ...(values.email && { email: values.email.trim() }),
        messages: parsed.error.issues.map((issue) =>
          issue.path[0] === 'role' ? 'Role must be ADMIN or PHARMACY' : issue.message,
        ),
      });
      continue;
    }
    const duplicateOf = firstRowByEmail.get(parsed.data.email);
    if (duplicateOf !== undefined) {
      errors.push({ row, email: parsed.data.email, messages: [`Duplicate of row ${duplicateOf}`] });
      continue;
    }
    firstRowByEmail.set(parsed.data.email, row);
    rows.push({ ...parsed.data, row });
  }

  return { rows, errors, totalRows: raw.length };
}

/**
 * Batch-upsert personnel by email. All-or-nothing: if any row is invalid the
 * response lists every problem and nothing is written. Existing people keep
 * their active/inactive status; only fullName and role are updated.
 */
export async function importPersonnel(
  actorId: string,
  buffer: Buffer,
  filename: string,
  dryRun: boolean,
): Promise<PersonnelImportResult> {
  const { rows, errors, totalRows } = await parsePersonnelFile(buffer, filename);

  return prisma.$transaction(
    async (tx) => {
      const existing = await tx.user.findMany({
        where: { email: { in: rows.map((row) => row.email) } },
      });
      const byEmail = new Map(existing.map((user) => [user.email, user]));

      const toCreate = rows.filter((row) => !byEmail.has(row.email));
      // A blank cell leaves the current value. New pharmacists default to available (an explicit
      // "no" marks them unavailable, e.g. on leave); new admins default to not working shifts.
      const worksShiftsFor = (
        row: PersonnelImportRow,
        current?: { role: string; worksShifts: boolean },
      ) => {
        if (row.worksShifts !== undefined) return row.worksShifts;
        if (row.role === 'PHARMACY' && current?.role !== 'PHARMACY') return true;
        return current?.worksShifts ?? false;
      };
      const toUpdate = rows.filter((row) => {
        const user = byEmail.get(row.email);
        return (
          user &&
          (user.fullName !== row.fullName ||
            user.role !== row.role ||
            user.worksShifts !== worksShiftsFor(row, user))
        );
      });

      const demoted = toUpdate.flatMap((row) => {
        const user = byEmail.get(row.email);
        return user?.role === 'ADMIN' && row.role !== 'ADMIN' ? [{ row, user }] : [];
      });
      for (const { row, user } of demoted) {
        if (user.id === actorId) {
          errors.push({
            row: row.row,
            email: row.email,
            messages: ['You cannot remove your own administrator role'],
          });
        }
      }

      const preview: PersonnelImportPreviewRow[] = rows.map((row) => {
        const user = byEmail.get(row.email);
        const base = {
          row: row.row,
          email: row.email,
          fullName: row.fullName,
          role: row.role,
          worksShifts: worksShiftsFor(row, user),
        };
        if (!user) return { ...base, action: 'create' };
        const changes: string[] = [];
        if (user.fullName !== row.fullName)
          changes.push(`name: ${user.fullName} → ${row.fullName}`);
        if (user.role !== row.role) changes.push(`role: ${user.role} → ${row.role}`);
        if (user.worksShifts !== base.worksShifts)
          changes.push(
            `works shifts: ${user.worksShifts ? 'yes' : 'no'} → ${base.worksShifts ? 'yes' : 'no'}`,
          );
        return changes.length > 0
          ? { ...base, action: 'update', changes }
          : { ...base, action: 'unchanged' };
      });

      const result: PersonnelImportResult = {
        dryRun,
        totalRows,
        created: toCreate.length,
        updated: toUpdate.length,
        unchanged: rows.length - toCreate.length - toUpdate.length,
        rows: preview,
        errors: errors.sort((a, b) => a.row - b.row),
      };

      if (result.errors.length > 0) {
        throw new AppError(
          422,
          'IMPORT_INVALID',
          'The file has errors; nothing was imported',
          result,
        );
      }
      const activeDemotedIds = demoted
        .filter(({ user }) => user.isActive)
        .map(({ user }) => user.id);
      if (activeDemotedIds.length > 0) await assertActiveAdminRemains(tx, activeDemotedIds);
      if (dryRun) return result;

      if (toCreate.length > 0) {
        await tx.user.createMany({
          data: toCreate.map((row) => ({
            email: row.email,
            fullName: row.fullName,
            role: row.role,
            worksShifts: worksShiftsFor(row),
          })),
        });
      }
      for (const row of toUpdate) {
        const user = byEmail.get(row.email);
        const worksShifts = worksShiftsFor(row, user);
        await tx.user.update({
          where: { email: row.email },
          data: { fullName: row.fullName, role: row.role, worksShifts },
        });
        if (user?.worksShifts && !worksShifts)
          await releaseUserCommitments(tx, user.id, new Date());
      }
      return result;
    },
    { timeout: 30_000 },
  );
}
