import * as XLSX from 'xlsx';
import { beforeEach, describe, expect, it } from 'vitest';
import { testOutbox } from '../../emails/mailer';
import { prisma } from '../../lib/prisma';
import { zonedInstant } from '../../lib/time';
import {
  api,
  assign,
  createTag,
  createUser,
  resetDatabase,
  type TestUser,
} from '../../test/helpers';

let admin: TestUser;
let alice: TestUser;
let bob: TestUser;
let morning: Awaited<ReturnType<typeof createTag>>;

const DAY = '2030-03-04';
const at = zonedInstant;

async function makeShift(date: string, start: string, end: string, required = 2) {
  return prisma.shift.create({
    data: {
      tagId: morning.id,
      startTime: at(date, start),
      endTime: at(date, end),
      requiredStaffCount: required,
    },
  });
}

const upload = (content: Buffer | string, filename: string, query: Record<string, string> = {}) =>
  api()
    .post('/api/shifts/assignments/import')
    .query(query)
    .set('Authorization', admin.auth)
    .attach('file', Buffer.isBuffer(content) ? content : Buffer.from(content), filename);

beforeEach(async () => {
  await resetDatabase();
  testOutbox.length = 0;
  admin = await createUser('ADMIN');
  alice = await createUser('PHARMACY', { fullName: 'Alice' });
  bob = await createUser('PHARMACY', { fullName: 'Bob' });
  morning = await createTag('ช่วงเช้า', '08:00', '16:00', 2);
});

describe('assignment import', () => {
  it('assigns people from CSV, skipping ones already on the shift', async () => {
    const shift = await makeShift(DAY, '08:00', '16:00');
    await assign(shift.id, alice.id);
    const res = await upload(
      ['Date,Shift,Email', `${DAY},ช่วงเช้า,${alice.email}`, `${DAY},ช่วงเช้า,${bob.email}`].join(
        '\n',
      ),
      'plan.csv',
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ assigned: 1, alreadyAssigned: 1, errors: [] });
    expect(await prisma.shiftAssignment.count({ where: { shiftId: shift.id } })).toBe(2);
    expect(testOutbox.length).toBeGreaterThan(0);
  });

  it('reads Excel files with real date cells', async () => {
    const shift = await makeShift(DAY, '08:00', '16:00');
    const sheet = XLSX.utils.aoa_to_sheet([
      ['date', 'shift', 'email'],
      [new Date(`${DAY}T00:00:00Z`), 'ช่วงเช้า', bob.email],
    ]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Sheet1');
    const buffer = XLSX.write(book, {
      type: 'buffer',
      bookType: 'xlsx',
      cellDates: true,
    }) as Buffer;
    const res = await upload(buffer, 'plan.xlsx');
    expect(res.status).toBe(200);
    expect(await prisma.shiftAssignment.count({ where: { shiftId: shift.id } })).toBe(1);
  });

  it('dry run saves nothing; notify=false sends no email', async () => {
    const shift = await makeShift(DAY, '08:00', '16:00');
    const csv = `date,shift,email\n${DAY},ช่วงเช้า,${alice.email}\n`;
    const dry = await upload(csv, 'plan.csv', { dryRun: 'true' });
    expect(dry.body).toMatchObject({ dryRun: true, assigned: 1 });
    expect(await prisma.shiftAssignment.count({ where: { shiftId: shift.id } })).toBe(0);
    await upload(csv, 'plan.csv', { notify: 'false' });
    expect(await prisma.shiftAssignment.count({ where: { shiftId: shift.id } })).toBe(1);
    expect(testOutbox).toHaveLength(0);
  });

  it('is all-or-nothing and reports every bad row', async () => {
    const shift = await makeShift(DAY, '08:00', '16:00', 1);
    const res = await upload(
      [
        'date,shift,email',
        `${DAY},ช่วงเช้า,${alice.email}`,
        `${DAY},ช่วงเช้า,${bob.email}`,
        `${DAY},Night Shift,${bob.email}`,
        `2030-03-09,ช่วงเช้า,${bob.email}`,
        `${DAY},ช่วงเช้า,ghost@pharmacy.test`,
        `03/04/2030,ช่วงเช้า,${bob.email}`,
      ].join('\n'),
      'plan.csv',
    );
    expect(res.status).toBe(422);
    const rows = res.body.error.details.errors.map((e: { row: number }) => e.row);
    expect(rows).toEqual([3, 4, 5, 6, 7]);
    expect(await prisma.shiftAssignment.count({ where: { shiftId: shift.id } })).toBe(0);
  });

  it('needs startTime when a tag has two shifts that day, and refuses overlaps', async () => {
    const early = await makeShift(DAY, '08:00', '12:00');
    await makeShift(DAY, '13:00', '17:00');
    const ambiguous = await upload(`date,shift,email\n${DAY},ช่วงเช้า,${alice.email}\n`, 'a.csv');
    expect(ambiguous.status).toBe(422);

    const ok = await upload(
      `date,shift,email,startTime\n${DAY},ช่วงเช้า,${alice.email},8:00\n`,
      'a.csv',
    );
    expect(ok.status).toBe(200);
    expect(await prisma.shiftAssignment.count({ where: { shiftId: early.id } })).toBe(1);

    const other = await makeShift(DAY, '10:00', '14:00');
    const clash = await upload(
      `date,shift,email,startTime\n${DAY},ช่วงเช้า,${alice.email},10:00\n`,
      'a.csv',
    );
    expect(clash.status).toBe(422);
    expect(await prisma.shiftAssignment.count({ where: { shiftId: other.id } })).toBe(0);
  });

  it('lists missing shifts and creates them only when asked', async () => {
    const csv = `date,shift,email\n${DAY},ช่วงเช้า,${alice.email}\n${DAY},ช่วงเช้า,${bob.email}\n`;
    const refused = await upload(csv, 'plan.csv');
    expect(refused.status).toBe(422);
    expect(refused.body.error.details.missingShifts).toEqual([
      { date: DAY, shift: 'ช่วงเช้า', startTime: '08:00' },
    ]);
    expect(await prisma.shift.count()).toBe(0);

    const dry = await upload(csv, 'plan.csv', { createMissing: 'true', dryRun: 'true' });
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({ createdShifts: 1, assigned: 2, missingShifts: [] });
    expect(await prisma.shift.count()).toBe(0);

    const done = await upload(csv, 'plan.csv', { createMissing: 'true' });
    expect(done.status).toBe(200);
    const shifts = await prisma.shift.findMany({ include: { assignments: true } });
    expect(shifts).toHaveLength(1);
    expect(shifts[0]).toMatchObject({ tagId: morning.id, requiredStaffCount: 2 });
    expect(shifts[0]?.assignments).toHaveLength(2);

    // Unknown shift types cannot be created from an import.
    const unknown = await upload(`date,shift,email\n${DAY},Night,${alice.email}\n`, 'p.csv', {
      createMissing: 'true',
    });
    expect(unknown.status).toBe(422);
  });

  it('is admin only', async () => {
    const res = await api()
      .post('/api/shifts/assignments/import')
      .set('Authorization', alice.auth)
      .attach('file', Buffer.from('date,shift,email\n'), 'plan.csv');
    expect(res.status).toBe(403);
  });
});
