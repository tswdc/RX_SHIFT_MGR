import { Readable } from 'node:stream';
import csvParser from 'csv-parser';
import * as XLSX from 'xlsx';
import {
  personnelImportRowSchema,
  type PersonnelImportResult,
  type PersonnelImportRow,
  type PersonnelImportRowError,
} from '@rx/shared';
import { AppError, badRequest, unprocessable } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { assertActiveAdminRemains, releaseUserCommitments } from './personnel.service';

export const MAX_IMPORT_ROWS = 2000;
export const IMPORT_TEMPLATE_CSV =
  'email,fullName,role,worksShifts\njane.doe@example.com,Jane Doe,PHARMACY,yes\n';

type ImportFormat = 'csv' | 'xlsx';

interface RawRow {
  /** 1-based row number in the file, header = row 1. */
  row: number;
  values: Record<string, string>;
}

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
  const key = header
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  return HEADER_ALIASES[key] ?? key;
}

export function detectFormat(filename: string): ImportFormat {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return 'xlsx';
  throw badRequest('Upload a .csv, .xlsx or .xls file');
}

async function readCsv(buffer: Buffer): Promise<RawRow[]> {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  // Spreadsheet apps in many locales export CSV with semicolons.
  const separator = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';

  const rows: RawRow[] = [];
  await new Promise<void>((resolve, reject) => {
    let row = 1;
    Readable.from([text])
      .pipe(csvParser({ separator, mapHeaders: ({ header }) => normalizeHeader(header) }))
      .on('data', (record: Record<string, string>) => {
        row += 1;
        rows.push({ row, values: record });
      })
      .on('end', resolve)
      .on('error', reject);
  });
  return rows;
}

function readWorkbook(buffer: Buffer): RawRow[] {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', dense: true });
  } catch {
    throw badRequest('The spreadsheet could not be read');
  }
  const sheetName = workbook.SheetNames[0];
  const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
  if (!sheet) return [];

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
    blankrows: true,
  });
  const [headerRow, ...dataRows] = matrix;
  const headers = (headerRow ?? []).map((cell) => normalizeHeader(String(cell)));
  return dataRows.map((cells, index) => ({
    row: index + 2,
    values: Object.fromEntries(
      headers.map((header, column) => [header, String(cells[column] ?? '')]),
    ),
  }));
}

function isBlank(row: RawRow): boolean {
  return Object.values(row.values).every((value) => value.trim() === '');
}

/** Read the file and validate every row; no database access. */
export async function parsePersonnelFile(
  buffer: Buffer,
  filename: string,
): Promise<{
  rows: (PersonnelImportRow & { row: number })[];
  errors: PersonnelImportRowError[];
  totalRows: number;
}> {
  const format = detectFormat(filename);
  const raw = (format === 'csv' ? await readCsv(buffer) : readWorkbook(buffer)).filter(
    (row) => !isBlank(row),
  );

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
      // Pharmacy staff always work shifts; for admins a blank cell leaves the current value (new: no).
      const worksShiftsFor = (row: PersonnelImportRow, current?: boolean) =>
        row.role === 'PHARMACY' ? true : (row.worksShifts ?? current ?? false);
      const toUpdate = rows.filter((row) => {
        const user = byEmail.get(row.email);
        return (
          user &&
          (user.fullName !== row.fullName ||
            user.role !== row.role ||
            user.worksShifts !== worksShiftsFor(row, user.worksShifts))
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

      const result: PersonnelImportResult = {
        dryRun,
        totalRows,
        created: toCreate.length,
        updated: toUpdate.length,
        unchanged: rows.length - toCreate.length - toUpdate.length,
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
        const worksShifts = worksShiftsFor(row, user?.worksShifts);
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
