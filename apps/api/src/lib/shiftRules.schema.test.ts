import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createUser, resetDatabase, type TestUser } from '../test/helpers';
import { isMysql } from './db';
import { prisma } from './prisma';

// Database-level rules (CHECKs, triggers, partial-unique emulation) that must hold
// on PostgreSQL and MySQL alike, even if the API is bypassed.

let alice: TestUser;
let bob: TestUser;
let tagId: string;

beforeEach(async () => {
  await resetDatabase();
  alice = await createUser('PHARMACY');
  bob = await createUser('PHARMACY');
  tagId = (
    await prisma.shiftTag.create({
      data: {
        name: 'Day',
        colorCode: '#F59E0B',
        defaultStartTime: '08:00',
        defaultEndTime: '16:00',
      },
    })
  ).id;
});

const hour = 3_600_000;
const makeShift = (startInHours: number, requiredStaffCount = 1) =>
  prisma.shift.create({
    data: {
      tagId,
      startTime: new Date(Date.now() + startInHours * hour),
      endTime: new Date(Date.now() + (startInHours + 8) * hour),
      requiredStaffCount,
    },
  });
const assign = (shiftId: string, userId: string) =>
  prisma.shiftAssignment.create({ data: { shiftId, userId } });

describe('ShiftTag / Shift checks', () => {
  it('rejects a malformed colour and an empty time range', async () => {
    await expect(
      prisma.shiftTag.create({
        data: { name: 'Bad', colorCode: 'red', defaultStartTime: '08:00', defaultEndTime: '16:00' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.shift.create({
        data: {
          tagId,
          startTime: new Date(Date.now() + hour),
          endTime: new Date(Date.now()),
          requiredStaffCount: 1,
        },
      }),
    ).rejects.toThrow();
  });
});

describe('ShiftAssignment', () => {
  it('refuses a seat beyond the shift headcount', async () => {
    const shift = await makeShift(24, 1);
    await assign(shift.id, alice.id);
    await expect(assign(shift.id, bob.id)).rejects.toThrow(/fully staffed/);
  });

  it('refuses lowering the headcount below the people already assigned', async () => {
    const shift = await makeShift(24, 2);
    await assign(shift.id, alice.id);
    await assign(shift.id, bob.id);
    await expect(
      prisma.shift.update({ where: { id: shift.id }, data: { requiredStaffCount: 1 } }),
    ).rejects.toThrow();
  });

  it('refuses clearing the swapped marker or marking it without a new assignee', async () => {
    const shift = await makeShift(24, 1);
    const row = await assign(shift.id, alice.id);
    await expect(
      prisma.shiftAssignment.update({ where: { id: row.id }, data: { isSwapped: true } }),
    ).rejects.toThrow();
    const swapped = await prisma.shiftAssignment.update({
      where: { id: row.id },
      data: { isSwapped: true, userId: bob.id, swappedFromUserId: alice.id },
    });
    expect(swapped.isSwapped).toBe(true);
    await expect(
      prisma.shiftAssignment.update({ where: { id: row.id }, data: { isSwapped: false } }),
    ).rejects.toThrow();
  });

  it.skipIf(isMysql)(
    'refuses overlapping assignments for one person (PostgreSQL only)',
    async () => {
      const a = await makeShift(24);
      const b = await makeShift(28);
      await assign(a.id, alice.id);
      await expect(assign(b.id, alice.id)).rejects.toThrow();
    },
  );
});

describe('ShiftSwapRequest', () => {
  async function pair() {
    const a = await makeShift(24);
    const b = await makeShift(72);
    return { mine: await assign(a.id, alice.id), theirs: await assign(b.id, bob.id) };
  }
  const swapData = (p: Awaited<ReturnType<typeof pair>>, over: Record<string, unknown> = {}) => ({
    requesterAssignmentId: p.mine.id,
    targetAssignmentId: p.theirs.id,
    requesterId: alice.id,
    targetUserId: bob.id,
    actionToken: randomUUID().replaceAll('-', '').repeat(2),
    expiresAt: new Date(Date.now() + hour),
    ...over,
  });

  it('allows one PENDING request per assignment but any number of finished ones', async () => {
    const p = await pair();
    const first = await prisma.shiftSwapRequest.create({ data: swapData(p) });
    await expect(prisma.shiftSwapRequest.create({ data: swapData(p) })).rejects.toThrow();
    await prisma.shiftSwapRequest.update({
      where: { id: first.id },
      data: { status: 'DECLINED', actionToken: null, respondedAt: new Date() },
    });
    await expect(prisma.shiftSwapRequest.create({ data: swapData(p) })).resolves.toBeTruthy();
  });

  it('requires the token to exist exactly while PENDING', async () => {
    const p = await pair();
    await expect(
      prisma.shiftSwapRequest.create({ data: swapData(p, { actionToken: null }) }),
    ).rejects.toThrow();
  });

  it('rejects requests whose users do not own the assignments, or that pair a person with themselves', async () => {
    const p = await pair();
    await expect(
      prisma.shiftSwapRequest.create({ data: swapData(p, { requesterId: bob.id }) }),
    ).rejects.toThrow();
    await expect(
      prisma.shiftSwapRequest.create({ data: swapData(p, { targetUserId: alice.id }) }),
    ).rejects.toThrow();
    await expect(
      prisma.shiftSwapRequest.create({ data: swapData(p, { targetAssignmentId: p.mine.id }) }),
    ).rejects.toThrow();
  });
});
