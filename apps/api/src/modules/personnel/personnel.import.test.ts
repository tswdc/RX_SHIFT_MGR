import * as XLSX from 'xlsx';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../lib/prisma';
import { api, createUser, resetDatabase, type TestUser } from '../../test/helpers';

let admin: TestUser;

beforeEach(async () => {
  await resetDatabase();
  admin = await createUser('ADMIN', { email: 'boss@pharmacy.test' });
});

const upload = (content: Buffer | string, filename: string, dryRun = false) =>
  api()
    .post('/api/personnel/import')
    .query(dryRun ? { dryRun: 'true' } : {})
    .set('Authorization', admin.auth)
    .attach('file', Buffer.isBuffer(content) ? content : Buffer.from(content), filename);

describe('personnel import', () => {
  it('creates, updates and skips unchanged rows from CSV', async () => {
    await prisma.user.create({ data: { email: 'existing@pharmacy.test', fullName: 'Old Name' } });
    await prisma.user.create({ data: { email: 'same@pharmacy.test', fullName: 'Same' } });
    const csv = [
      '﻿Email,Full Name,Role',
      'NEW@pharmacy.test,New Person,pharmacy',
      'existing@pharmacy.test,New Name,ADMIN',
      'same@pharmacy.test,Same,PHARMACY',
      ',,',
      'blank.role@pharmacy.test,Blank Role,',
    ].join('\r\n');

    const res = await upload(csv, 'staff.csv');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      dryRun: false,
      totalRows: 4,
      created: 2,
      updated: 1,
      unchanged: 1,
      errors: [],
    });
    expect(res.body.rows.map((r: { action: string }) => r.action)).toEqual([
      'create',
      'update',
      'unchanged',
      'create',
    ]);

    const existing = await prisma.user.findUniqueOrThrow({
      where: { email: 'existing@pharmacy.test' },
    });
    expect(existing).toMatchObject({ fullName: 'New Name', role: 'ADMIN' });
    const created = await prisma.user.findUniqueOrThrow({
      where: { email: 'blank.role@pharmacy.test' },
    });
    expect(created.role).toBe('PHARMACY');
  });

  it('accepts semicolon-separated CSV', async () => {
    const res = await upload(
      'email;fullName;role\nsemi@pharmacy.test;Semi Colon;PHARMACY\n',
      'staff.csv',
    );
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(1);
  });

  it('imports an Excel workbook', async () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['email', 'fullName', 'role'],
      ['xl.one@pharmacy.test', 'Excel One', 'PHARMACY'],
      ['xl.two@pharmacy.test', 'Excel Two', 'ADMIN'],
    ]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Staff');
    const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const res = await upload(buffer, 'staff.xlsx');
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(2);
    expect(await prisma.user.count({ where: { role: 'ADMIN' } })).toBe(2);
  });

  it('rejects the whole file and reports every bad row', async () => {
    const csv = [
      'email,fullName,role',
      'good@pharmacy.test,Good,PHARMACY',
      'bad-email,Bad Email,PHARMACY',
      'nobody@pharmacy.test,,PHARMACY',
      'role@pharmacy.test,Bad Role,MANAGER',
      'GOOD@pharmacy.test,Dup,PHARMACY',
    ].join('\n');

    const res = await upload(csv, 'staff.csv');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IMPORT_INVALID');
    expect(res.body.error.details.errors.map((e: { row: number }) => e.row)).toEqual([3, 4, 5, 6]);
    expect(res.body.error.details.errors[2].messages).toEqual(['Role must be ADMIN or PHARMACY']);
    expect(res.body.error.details.errors[3].messages).toEqual(['Duplicate of row 2']);
    expect(await prisma.user.count()).toBe(1);
  });

  it('validates without writing on a dry run', async () => {
    const res = await upload('email,fullName\ndry@pharmacy.test,Dry Run\n', 'staff.csv', true);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ dryRun: true, created: 1 });
    expect(await prisma.user.count()).toBe(1);
  });

  it('will not let the import demote the admin running it', async () => {
    const res = await upload(
      'email,fullName,role\nboss@pharmacy.test,Boss,PHARMACY\n',
      'staff.csv',
    );
    expect(res.status).toBe(422);
    expect(res.body.error.details.errors[0].messages[0]).toMatch(/your own administrator role/);
  });

  it('requires the email and fullName columns', async () => {
    const res = await upload('mail address,role\nx@pharmacy.test,PHARMACY\n', 'staff.csv');
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/fullName/);
  });

  it('rejects unsupported file types and missing files', async () => {
    expect((await upload('hello', 'staff.txt')).status).toBe(400);
    const res = await api().post('/api/personnel/import').set('Authorization', admin.auth);
    expect(res.status).toBe(400);
  });

  it('serves a CSV template', async () => {
    const res = await api().get('/api/personnel/import/template').set('Authorization', admin.auth);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text.split('\n')[0]).toBe('email,fullName,role,worksShifts');
  });
});

describe('personnel import: worksShifts', () => {
  it('reads the optional worksShifts column (no marks a pharmacist unavailable)', async () => {
    const res = await upload(
      [
        'email,fullName,role,worksShifts',
        'both@pharmacy.test,Both,ADMIN,yes',
        'only@pharmacy.test,Only Admin,ADMIN,',
        'pharm@pharmacy.test,Pharm,PHARMACY,no',
      ].join('\n'),
      'staff.csv',
    );
    expect(res.status).toBe(200);
    const rows = await prisma.user.findMany({ orderBy: { email: 'asc' } });
    const flag = (email: string) => rows.find((u) => u.email === email)?.worksShifts;
    expect(flag('both@pharmacy.test')).toBe(true);
    expect(flag('only@pharmacy.test')).toBe(false);
    expect(flag('pharm@pharmacy.test')).toBe(false);
  });

  it('rejects an unreadable worksShifts value', async () => {
    const res = await upload(
      'email,fullName,role,worksShifts\nx@pharmacy.test,X,ADMIN,maybe\n',
      'staff.csv',
    );
    expect(res.status).toBe(422);
  });
});
