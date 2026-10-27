import { beforeEach, describe, expect, it } from 'vitest';
import { testOutbox } from '../../emails/mailer';
import { sendShiftReminders } from '../../jobs/reminders';
import { prisma } from '../../lib/prisma';
import { addLocalDays, todayLocal } from '../../lib/time';
import {
  api,
  assign,
  createShift,
  createTag,
  createUser,
  resetDatabase,
  type TestUser,
} from '../../test/helpers';

let admin: TestUser;
let pharmacists: TestUser[];
const p = (index: number) => pharmacists[index] as TestUser;

beforeEach(async () => {
  await resetDatabase();
  testOutbox.length = 0;
  admin = await createUser('ADMIN');
  pharmacists = [];
  for (const name of ['Ann', 'Ben', 'Cai', 'Dee'])
    pharmacists.push(await createUser('PHARMACY', { fullName: name }));
});

async function createWeek() {
  const from = addLocalDays(todayLocal(), 2);
  const to = addLocalDays(from, 5);
  const morning = await createTag('Morning Shift', '08:00', '16:00', 2);
  const evening = await createTag('Evening Shift', '16:00', '00:00', 2);
  for (const tag of [morning, evening]) {
    await api()
      .post('/api/shifts/recurring')
      .set('Authorization', admin.auth)
      .send({ tagId: tag.id, startDate: from, endDate: to, requiredStaffCount: 2 });
  }
  return { from, to };
}

const run = (body: Record<string, unknown>) =>
  api().post('/api/scheduler/auto-assign').set('Authorization', admin.auth).send(body);

describe('auto-assign', () => {
  it('fills every seat evenly by tag and total, then emails each pharmacist once', async () => {
    const { from, to } = await createWeek();
    const res = await run({ from, to });
    expect(res.status).toBe(200);
    expect(res.body.seatsConsidered).toBe(24);
    expect(res.body.assignments).toHaveLength(24);
    expect(res.body.unfilled).toEqual([]);
    for (const tally of res.body.tallies) {
      expect(tally).toMatchObject({ byTag: { 'Morning Shift': 3, 'Evening Shift': 3 }, total: 6 });
    }
    expect(await prisma.shiftAssignment.count()).toBe(24);
    expect(testOutbox.map((m) => m.to).sort()).toEqual(pharmacists.map((p) => p.email).sort());

    const summary = await api()
      .get('/api/analytics/summary')
      .query({ from, to })
      .set('Authorization', admin.auth);
    expect(summary.body.totals).toEqual({
      shifts: 12,
      seatsRequired: 24,
      seatsFilled: 24,
      seatsOpen: 0,
      understaffedShifts: 0,
    });
    expect(summary.body.perPharmacist).toHaveLength(4);
    expect(summary.body.perPharmacist[0]).toMatchObject({
      byTag: { 'Morning Shift': 3, 'Evening Shift': 3 },
      total: 6,
    });
  });

  it('previews on a dry run and is a no-op once everything is filled', async () => {
    const { from, to } = await createWeek();
    const dry = await run({ from, to, dryRun: true });
    expect(dry.body.assignments).toHaveLength(24);
    expect(await prisma.shiftAssignment.count()).toBe(0);
    expect(testOutbox).toHaveLength(0);

    await run({ from, to, notify: false });
    const again = await run({ from, to });
    expect(again.body.assignments).toHaveLength(0);
    expect(again.body.seatsConsidered).toBe(0);
  });

  it('counts existing assignments toward fairness and reports seats it cannot fill', async () => {
    const tag = await createTag('Morning Shift', '08:00', '16:00', 6);
    const shift = await createShift(tag.id, 50, { required: 6 });
    await assign(shift.id, p(0).id);
    const from = todayLocal();
    const res = await run({ from, to: addLocalDays(from, 4) });
    expect(res.body.assignments).toHaveLength(3);
    expect(res.body.unfilled).toEqual([
      expect.objectContaining({ shiftId: shift.id, openSeats: 2 }),
    ]);
  });

  it('is admin-only and validates the range', async () => {
    const denied = await api()
      .post('/api/scheduler/auto-assign')
      .set('Authorization', p(0).auth)
      .send({ from: '2030-01-01', to: '2030-01-07' });
    expect(denied.status).toBe(403);
    expect((await run({ from: '2030-01-07', to: '2030-01-01' })).status).toBe(400);
  });
});

describe('analytics', () => {
  it('shows a pharmacist their own counts but not everyone else’s', async () => {
    const tag = await createTag('Evening Shift', '16:00', '00:00', 2);
    const shift = await createShift(tag.id, 30, { required: 3 });
    await assign(shift.id, p(1).id);
    const from = todayLocal();
    const res = await api()
      .get('/api/analytics/summary')
      .query({ from, to: addLocalDays(from, 3) })
      .set('Authorization', p(1).auth);
    expect(res.body.totals).toMatchObject({
      shifts: 1,
      seatsRequired: 3,
      seatsFilled: 1,
      seatsOpen: 2,
      understaffedShifts: 1,
    });
    expect(res.body.byTag[0]).toMatchObject({ name: 'Evening Shift', shifts: 1 });
    expect(res.body.mine).toEqual({ byTag: { 'Evening Shift': 1 }, total: 1 });
    expect(res.body.perPharmacist).toBeUndefined();
  });
});

describe('reminder worker', () => {
  it('reminds pharmacists whose shift starts in ~24 hours exactly once', async () => {
    const tag = await createTag('Morning Shift');
    const due = await createShift(tag.id, 24);
    const later = await createShift(tag.id, 30);
    const a = await assign(due.id, p(0).id);
    await assign(due.id, p(1).id);
    await assign(later.id, p(2).id);

    expect(await sendShiftReminders()).toEqual({ sent: 2, failed: 0 });
    expect(testOutbox.map((m) => m.to).sort()).toEqual([p(0).email, p(1).email].sort());
    expect(testOutbox[0]?.subject).toMatch(/Upcoming shift tomorrow/);
    expect(testOutbox.find((m) => m.to === p(0).email)?.text).toMatch(/Ben/);
    expect(
      (await prisma.shiftAssignment.findUniqueOrThrow({ where: { id: a.id } })).reminderSent,
    ).toBe(true);

    expect(await sendShiftReminders()).toEqual({ sent: 0, failed: 0 });
  });
});

describe('admins who also work shifts', () => {
  it('only schedules admins who work shifts', async () => {
    const working = await createUser('ADMIN', { worksShifts: true });
    const { from, to } = await createWeek();
    const res = await run({ from, to, dryRun: true });
    const ids = new Set<string>(res.body.assignments.map((a: { userId: string }) => a.userId));
    expect(ids.has(working.id)).toBe(true);
    expect(ids.has(admin.id)).toBe(false);
  });
});
