import { Readable } from 'node:stream';
import csvParser from 'csv-parser';
import * as XLSX from 'xlsx';
import { badRequest } from './errors';

export interface RawRow {
  /** 1-based row number in the file, header = row 1. */
  row: number;
  values: Record<string, string>;
}

type ImportFormat = 'csv' | 'xlsx';

function detectFormat(filename: string): ImportFormat {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return 'xlsx';
  throw badRequest('Upload a .csv, .xlsx or .xls file');
}

async function readCsv(buffer: Buffer, normalizeHeader: (header: string) => string) {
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

function readWorkbook(buffer: Buffer, normalizeHeader: (header: string) => string): RawRow[] {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', dense: true, cellDates: true });
  } catch {
    throw badRequest('The spreadsheet could not be read');
  }
  const sheetName = workbook.SheetNames[0];
  const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
  if (!sheet) return [];

  // Excel date/time cells carry locale formats like m/d/yy; render them as ISO text instead.
  for (const cell of (sheet['!data'] ?? []).flat()) {
    if (cell?.t !== 'd') continue;
    cell.z = /[dy]/i.test(String(cell.z ?? 'd')) ? 'yyyy-mm-dd' : 'hh:mm';
    delete cell.w;
  }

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

/** Read the first sheet of a .csv/.xlsx/.xls upload as header-keyed rows, dropping blank rows. */
export async function readSpreadsheet(
  buffer: Buffer,
  filename: string,
  normalizeHeader: (header: string) => string,
): Promise<RawRow[]> {
  const rows =
    detectFormat(filename) === 'csv'
      ? await readCsv(buffer, normalizeHeader)
      : readWorkbook(buffer, normalizeHeader);
  return rows.filter((row) => !Object.values(row.values).every((value) => value.trim() === ''));
}

/** Lower-case a header and strip spaces/underscores/dashes: "Full Name" → "fullname". */
export function headerKey(header: string): string {
  return header
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}
