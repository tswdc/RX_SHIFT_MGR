import { beforeEach, describe, expect, it } from 'vitest';
import { testOutbox } from '../../emails/mailer';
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
let alice: TestUser;
let bob: TestUser;
let morning: Awaited<ReturnType<typeof createTag>>;
let evening: Awaited<ReturnType<typeof createTag>>;

beforeEach(async () => {
  await resetDatabase();
  testOutbox.length = 0;
  admin = await createUser('ADMIN');
  alice = await createUser('PHARMACY', { fullName: 'Alice' });
  bob = await createUser('PHARMACY', { fullName: 'Bob' });
  morning = await createTag('Morning Shift', '08:00', '16:00', 2);
  evening = await createTag('Evening Shift', '16:00', '00:00', 1);
});

describe('shift tags', () => {
  it('lists for everyone, edits for admins only', async () => {
    const list = await api().get('/api/shift-tags').set('Authorization', alice.auth);
    expect(list.body.map((t: { name: string }) => t.name)).toEqual([
      'Morning Shift',
      'Evening Shift',
    ]);
    const denied = await api().post('/api/shift-tags').set('Authorization', alice.auth).send({});
    expect(denied.status).toBe(403);
    const bad = await api().post('/api/shift-tags').set('Authorization', admin.auth).send({
      name: 'Night',
      colorCode: 'blue',
      defaultStartTime: '25:00',
      defaultEndTime: '08:00',
    });
    expect(bad.status).toBe(400);
  });

  it('refuses to delete a tag that is in use', async () => {
    await createShift(morning.id, 48);
    const res = await api()
      .delete(`/api/shift-tags/${morning.id}`)
      .set('Authorization', admin.auth);
    expect(res.status).toBe(409);
  });
});

describe('creating shifts', () => {
  it('uses the tag defaults in the pharmacy timezone', async () => {
    const res = await api()
      .post('/api/shifts')
      .set('Authorization', admin.auth)
      .send({ tagId: morning.id, date: '2030-03-04' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      startTime: '2030-03-04T01:00:00.000Z', // 08:00 in Asia/Bangkok
      endTime: '2030-03-04T09:00:00.000Z',
      requiredStaffCount: 2,
      assignedCount: 0,
      staffingStatus: 'UNDERSTAFFED',
    });
  });

  it('rolls an end time past midnight into the next day and accepts a custom headcount', async () => {
    const res = await api()
      .post('/api/shifts')
      .set('Authorization', admin.auth)
      .send({ tagId: evening.id, date: '2030-03-04', requiredStaffCount: 3 });
    expect(res.body).toMatchObject({
      startTime: '2030-03-04T09:00:00.000Z',
      endTime: '2030-03-04T17:00:00.000Z',
      requiredStaffCount: 3,
    });
  });

  it('clones a recurring series on the chosen weekdays', async () => {
    const res = await api()
      .post('/api/shifts/recurring')
      .set('Authorization', admin.auth)
      .send({
        tagId: morning.id,
        startDate: '2030-03-01',
        endDate: '2030-03-31',
        daysOfWeek: [1, 3, 5],
        requiredStaffCount: 3,
      });
    expect(res.status).toBe(201);
    expect(res.body.created).toBe(13); // Mon/Wed/Fri in March 2030
    expect(
      new Set(res.body.shifts.map((s: { requiredStaffCount: number }) => s.requiredStaffCount)),
    ).toEqual(new Set([3]));
    expect(
      new Set(res.body.shifts.map((s: { recurrenceGroupId: string }) => s.recurrenceGroupId)).size,
    ).toBe(1);
  });

  it('is admin-only', async () => {
    const res = await api()
      .post('/api/shifts')
      .set('Authorization', alice.auth)
      .send({ tagId: morning.id, date: '2030-03-04' });
    expect(res.status).toBe(403);
  });
});

describe('listing shifts', () => {
  it('filters by mine, understaffed, tag and pharmacist with capacity info', async () => {
    const full = await createShift(morning.id, 30, { required: 1 });
    const open = await createShift(evening.id, 40, { required: 2 });
    await assign(full.id, alice.id);
    await assign(open.id, bob.id);
    const from = todayLocal();
    const to = addLocalDays(from, 5);
    const get = (query: Record<string, string>) =>
      api()
        .get('/api/shifts')
        .query({ from, to, ...query })
        .set('Authorization', alice.auth);

    const all = await get({});
    expect(all.body).toHaveLength(2);
    expect(all.body[0]).toMatchObject({ assignedCount: 1, staffingStatus: 'FULLY_STAFFED' });
    expect(all.body[0].assignments[0]).toMatchObject({
      fullName: 'Alice',
      isSwapped: false,
      hasPendingSwap: false,
    });
    expect((await get({ mine: 'true' })).body.map((s: { id: string }) => s.id)).toEqual([full.id]);
    expect((await get({ understaffed: 'true' })).body.map((s: { id: string }) => s.id)).toEqual([
      open.id,
    ]);
    expect((await get({ userId: bob.id })).body.map((s: { id: string }) => s.id)).toEqual([
      open.id,
    ]);
    expect((await get({ tagId: morning.id })).body.map((s: { id: string }) => s.id)).toEqual([
      full.id,
    ]);
  });

  it('requires a bounded date range', async () => {
    const res = await api()
      .get('/api/shifts')
      .query({ from: '2030-01-01', to: '2030-06-01' })
      .set('Authorization', alice.auth);
    expect(res.status).toBe(400);
  });
});

describe('manual assignment', () => {
  it('assigns, emails the pharmacist and enforces capacity, duplicates and overlaps', async () => {
    const shift = await createShift(morning.id, 48, { required: 1 });
    const ok = await api()
      .post(`/api/shifts/${shift.id}/assignments`)
      .set('Authorization', admin.auth)
      .send({ userId: alice.id });
    expect(ok.status).toBe(201);
    expect(ok.body.staffingStatus).toBe('FULLY_STAFFED');
    expect(testOutbox.map((m) => m.to)).toEqual([alice.email]);

    const dup = await api()
      .post(`/api/shifts/${shift.id}/assignments`)
      .set('Authorization', admin.auth)
      .send({ userId: alice.id });
    expect(dup.status).toBe(409);
    const full = await api()
      .post(`/api/shifts/${shift.id}/assignments`)
      .set('Authorization', admin.auth)
      .send({ userId: bob.id });
    expect(full.status).toBe(409);
    expect(full.body.error.message).toMatch(/fully staffed/);

    const overlapping = await createShift(evening.id, 52, { required: 2 });
    const clash = await api()
      .post(`/api/shifts/${overlapping.id}/assignments`)
      .set('Authorization', admin.auth)
      .send({ userId: alice.id });
    expect(clash.status).toBe(409);
    expect(clash.body.error.message).toMatch(/overlaps/);
  });

  it('unassigns', async () => {
    const shift = await createShift(morning.id, 48);
    const a = await assign(shift.id, alice.id);
    const res = await api()
      .delete(`/api/shifts/${shift.id}/assignments/${a.id}`)
      .set('Authorization', admin.auth);
    expect(res.status).toBe(204);
    expect(await prisma.shiftAssignment.count()).toBe(0);
  });

  describe('batch assignments', () => {
    it('executes batch assign and unassign atomically in one operation', async () => {
      const shift1 = await createShift(morning.id, 48, { required: 1 });
      const shift2 = await createShift(morning.id, 72, { required: 2 });
      await assign(shift1.id, alice.id);
      testOutbox.length = 0;

      // Swapping Alice from shift1 to shift2, and putting Bob on shift1 (which had capacity 1)
      const res = await api()
        .post('/api/shifts/batch-assignments')
        .set('Authorization', admin.auth)
        .send({
          unassign: [{ shiftId: shift1.id, userId: alice.id }],
          assign: [
            { shiftId: shift1.id, userId: bob.id },
            { shiftId: shift2.id, userId: alice.id },
          ],
          notify: true,
        });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ assignedCount: 2, unassignedCount: 1 });

      const a1 = await prisma.shiftAssignment.findMany({ where: { shiftId: shift1.id } });
      expect(a1.map((a) => a.userId)).toEqual([bob.id]);

      const a2 = await prisma.shiftAssignment.findMany({ where: { shiftId: shift2.id } });
      expect(a2.map((a) => a.userId)).toEqual([alice.id]);

      // Both pharmacists were notified
      expect(testOutbox.map((m) => m.to).sort()).toEqual([alice.email, bob.email].sort());
    });

    it('refuses to unassign a swapped assignment in batch', async () => {
      const shift = await createShift(morning.id, 48);
      const a = await assign(shift.id, alice.id);
      await prisma.shiftAssignment.update({
        where: { id: a.id },
        data: { isSwapped: true, userId: bob.id, swappedFromUserId: alice.id },
      });

      const res = await api()
        .post('/api/shifts/batch-assignments')
        .set('Authorization', admin.auth)
        .send({
          unassign: [{ shiftId: shift.id, userId: bob.id }],
        });

      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/cannot be unassigned/);
    });

    it('enforces capacity during batch assign', async () => {
      const shift = await createShift(morning.id, 48, { required: 1 });
      await assign(shift.id, alice.id);

      const res = await api()
        .post('/api/shifts/batch-assignments')
        .set('Authorization', admin.auth)
        .send({
          assign: [{ shiftId: shift.id, userId: bob.id }],
        });

      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/already fully staffed/);
    });
  });
});

describe('editing shifts', () => {
  it('will not lower the headcount below the people assigned', async () => {
    const shift = await createShift(morning.id, 48, { required: 2 });
    await assign(shift.id, alice.id);
    await assign(shift.id, bob.id);
    const res = await api()
      .patch(`/api/shifts/${shift.id}`)
      .set('Authorization', admin.auth)
      .send({ requiredStaffCount: 1 });
    expect(res.status).toBe(409);
  });

  it('moving a shift cancels pending swaps on it and re-arms reminders', async () => {
    const a = await createShift(morning.id, 72);
    const b = await createShift(morning.id, 120);
    const aliceA = await assign(a.id, alice.id);
    const bobB = await assign(b.id, bob.id);
    await prisma.shiftAssignment.update({ where: { id: aliceA.id }, data: { reminderSent: true } });
    const swap = await api().post('/api/swaps').set('Authorization', alice.auth).send({
      requesterAssignmentId: aliceA.id,
      targetAssignmentId: bobB.id,
    });
    expect(swap.status).toBe(201);
    testOutbox.length = 0;

    const res = await api()
      .patch(`/api/shifts/${a.id}`)
      .set('Authorization', admin.auth)
      .send({ startTime: '06:00', endTime: '12:00' });
    expect(res.status).toBe(200);
    const request = await prisma.shiftSwapRequest.findUniqueOrThrow({
      where: { id: swap.body.id },
    });
    expect(request.status).toBe('CANCELLED');
    expect(testOutbox.map((m) => m.to).sort()).toEqual([alice.email, bob.email].sort());
    expect(
      (await prisma.shiftAssignment.findUniqueOrThrow({ where: { id: aliceA.id } })).reminderSent,
    ).toBe(false);
  });

  it('edits and deletes the upcoming part of a series', async () => {
    const created = await api()
      .post('/api/shifts/recurring')
      .set('Authorization', admin.auth)
      .send({ tagId: morning.id, startDate: '2030-03-01', endDate: '2030-03-10' });
    const groupId = created.body.recurrenceGroupId as string;

    const patch = await api()
      .patch(`/api/shifts/series/${groupId}`)
      .set('Authorization', admin.auth)
      .send({ fromDate: '2030-03-06', requiredStaffCount: 4, notes: 'Flu season' });
    expect(patch.body).toEqual({ updated: 5 });
    expect(
      await prisma.shift.count({ where: { recurrenceGroupId: groupId, requiredStaffCount: 4 } }),
    ).toBe(5);

    const del = await api()
      .delete(`/api/shifts/series/${groupId}`)
      .query({ fromDate: '2030-03-09' })
      .set('Authorization', admin.auth);
    expect(del.body).toEqual({ deleted: 2 });
    expect(await prisma.shift.count({ where: { recurrenceGroupId: groupId } })).toBe(8);
  });
});
