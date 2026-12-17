import * as XLSX from 'xlsx';
import { SWAP_CANCELLED_MESSAGE, swapLimitMessage } from '@rx/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { env } from '../../config/env';
import { testOutbox } from '../../emails/mailer';
import { prisma } from '../../lib/prisma';
import {
  api,
  assign,
  createShift,
  createTag,
  createShiftFor,
  createUser,
  linkFrom,
  resetDatabase,
  type TestUser,
} from '../../test/helpers';
import { expireOverdueSwapRequests } from './swaps.service';

let alice: TestUser;
let bob: TestUser;
let carol: TestUser;
let tagId: string;

beforeEach(async () => {
  await resetDatabase();
  testOutbox.length = 0;
  alice = await createUser('PHARMACY', { fullName: 'Alice' });
  bob = await createUser('PHARMACY', { fullName: 'Bob' });
  carol = await createUser('PHARMACY', { fullName: 'Carol' });
  tagId = (await createTag('ช่วงเช้า')).id;
});

/** Alice on a shift in `aliceIn` hours, Bob on another in `bobIn` hours. */
async function setup(aliceIn = 72, bobIn = 120) {
  const a = await createShift(tagId, aliceIn);
  const b = await createShift(tagId, bobIn);
  return {
    mine: await assign(a.id, alice.id),
    theirs: await assign(b.id, bob.id),
    shiftA: a,
    shiftB: b,
  };
}

const request = (who: TestUser, requesterAssignmentId: string, targetAssignmentId: string) =>
  api()
    .post('/api/swaps')
    .set('Authorization', who.auth)
    .send({ requesterAssignmentId, targetAssignmentId });

describe('creating a swap request', () => {
  it('creates a PENDING request, stores only a token hash and emails the colleague', async () => {
    const { mine, theirs } = await setup();
    const res = await request(alice, mine.id, theirs.id);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'PENDING',
      requester: { fullName: 'Alice' },
      target: { fullName: 'Bob' },
    });

    expect(testOutbox).toHaveLength(1);
    expect(testOutbox[0]?.to).toBe(bob.email);
    const { token } = linkFrom(testOutbox[0]?.text ?? '');
    const stored = await prisma.shiftSwapRequest.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(stored.actionToken).toHaveLength(64);
    expect(stored.actionToken).not.toContain(token);
    // Deadline = 24h before the earlier shift.
    const shiftA = await prisma.shiftAssignment.findUniqueOrThrow({
      where: { id: mine.id },
      include: { shift: true },
    });
    expect(stored.expiresAt.getTime()).toBe(shiftA.shift.startTime.getTime() - 24 * 3_600_000);
  });

  it('only lets you offer your own shift', async () => {
    const { mine, theirs } = await setup();
    expect((await request(carol, mine.id, theirs.id)).status).toBe(403);
  });

  it('allows swapping an assignment that was swapped before', async () => {
    const { mine, theirs } = await setup();
    // Simulate an earlier accepted swap: Carol handed this shift to Bob.
    await prisma.shiftAssignment.update({ where: { id: theirs.id }, data: { userId: carol.id } });
    await prisma.shiftAssignment.update({
      where: { id: theirs.id },
      data: { userId: bob.id, isSwapped: true, swappedFromUserId: carol.id },
    });
    expect((await request(alice, mine.id, theirs.id)).status).toBe(201);
  });

  it('allows only one pending request per assignment, on either side', async () => {
    const { mine, theirs } = await setup();
    const c = await assign((await createShift(tagId, 200)).id, carol.id);
    expect((await request(alice, mine.id, theirs.id)).status).toBe(201);
    expect((await request(alice, mine.id, c.id)).status).toBe(409);
    expect((await request(carol, c.id, theirs.id)).status).toBe(409);
  });

  it('enforces the 24-hour rule on the earlier shift', async () => {
    const { mine, theirs } = await setup(20, 120);
    const res = await request(alice, mine.id, theirs.id);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/24 hours/);
  });

  it('rejects a target who already works on the offered shift', async () => {
    const { mine, theirs, shiftA } = await setup();
    await assign(shiftA.id, bob.id);
    const res = await request(alice, mine.id, theirs.id);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/Bob already works/);
  });

  it('rejects a swap that would give someone overlapping shifts', async () => {
    const { mine, theirs } = await setup(72, 120);
    // Alice already works at the time of Bob's shift.
    const busy = await createShift(tagId, 118, { lengthHours: 4 });
    await assign(busy.id, alice.id);
    const res = await request(alice, mine.id, theirs.id);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/overlaps/);
  });
});

describe('cancelling', () => {
  it('lets the requester cancel, emails the colleague and the link then explains it', async () => {
    const { mine, theirs } = await setup();
    const created = await request(alice, mine.id, theirs.id);
    const link = linkFrom(testOutbox[0]?.text ?? '');

    expect(
      (await api().post(`/api/swaps/${created.body.id}/cancel`).set('Authorization', bob.auth))
        .status,
    ).toBe(403);
    const res = await api()
      .post(`/api/swaps/${created.body.id}/cancel`)
      .set('Authorization', alice.auth);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CANCELLED');
    expect(res.body.cancelledAt).not.toBeNull();
    expect(testOutbox[1]?.to).toBe(bob.email);
    expect(
      (await prisma.shiftSwapRequest.findUniqueOrThrow({ where: { id: created.body.id } }))
        .actionToken,
    ).toBeNull();

    const view = await api().get('/api/public/swaps/link').query(link);
    expect(view.body).toEqual({
      status: 'CANCELLED',
      message: SWAP_CANCELLED_MESSAGE,
      request: null,
    });
    const respond = await api()
      .post('/api/public/swaps/respond')
      .send({ ...link, decision: 'ACCEPT' });
    expect(respond.status).toBe(409);
    expect(respond.body.error.message).toBe(SWAP_CANCELLED_MESSAGE);

    const again = await api()
      .post(`/api/swaps/${created.body.id}/cancel`)
      .set('Authorization', alice.auth);
    expect(again.status).toBe(409);
  });
});

describe('accepting', () => {
  it('swaps the assignees atomically, locks both assignments and emails both', async () => {
    const { mine, theirs } = await setup();
    await prisma.shiftAssignment.updateMany({ data: { reminderSent: true } });
    const created = await request(alice, mine.id, theirs.id);
    const link = linkFrom(testOutbox[0]?.text ?? '');

    const view = await api().get('/api/public/swaps/link').query(link);
    expect(view.body.request.id).toBe(created.body.id);

    const res = await api()
      .post('/api/public/swaps/respond')
      .send({ ...link, decision: 'ACCEPT' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ACCEPTED');

    const a = await prisma.shiftAssignment.findUniqueOrThrow({ where: { id: mine.id } });
    const b = await prisma.shiftAssignment.findUniqueOrThrow({ where: { id: theirs.id } });
    expect(a).toMatchObject({
      userId: bob.id,
      isSwapped: true,
      swappedFromUserId: alice.id,
      reminderSent: false,
    });
    expect(b).toMatchObject({
      userId: alice.id,
      isSwapped: true,
      swappedFromUserId: bob.id,
      reminderSent: false,
    });
    expect(
      testOutbox
        .slice(1)
        .map((m) => m.to)
        .sort(),
    ).toEqual([alice.email, bob.email].sort());

    // The link is now dead, but a swapped shift can be swapped again.
    expect(
      (
        await api()
          .post('/api/public/swaps/respond')
          .send({ ...link, decision: 'ACCEPT' })
      ).status,
    ).toBe(409);
    const c = await assign((await createShift(tagId, 200)).id, carol.id);
    expect((await request(alice, theirs.id, c.id)).status).toBe(201);

    const mineList = await api().get('/api/assignments/me').set('Authorization', bob.auth);
    const swapped = mineList.body.find((x: { id: string }) => x.id === mine.id);
    expect(swapped).toMatchObject({ isSwapped: true, canSwap: true, swapBlockedReason: null });
  });

  it('lets the signed-in target accept, but nobody else', async () => {
    const { mine, theirs } = await setup();
    const created = await request(alice, mine.id, theirs.id);
    expect(
      (await api().post(`/api/swaps/${created.body.id}/accept`).set('Authorization', carol.auth))
        .status,
    ).toBe(403);
    expect(
      (await api().post(`/api/swaps/${created.body.id}/accept`).set('Authorization', alice.auth))
        .status,
    ).toBe(403);
    expect(
      (await api().post(`/api/swaps/${created.body.id}/accept`).set('Authorization', bob.auth))
        .status,
    ).toBe(200);
  });

  it('rejects a wrong token', async () => {
    const { mine, theirs } = await setup();
    const created = await request(alice, mine.id, theirs.id);
    const res = await api()
      .post('/api/public/swaps/respond')
      .send({ requestId: created.body.id, token: 'x'.repeat(43), decision: 'ACCEPT' });
    expect(res.status).toBe(403);
  });

  it('re-checks overlaps at acceptance time', async () => {
    const { mine, theirs } = await setup(72, 120);
    const created = await request(alice, mine.id, theirs.id);
    const busy = await createShift(tagId, 70, { lengthHours: 4 });
    await assign(busy.id, bob.id); // Bob is now busy when Alice's shift starts
    const res = await api()
      .post(`/api/swaps/${created.body.id}/accept`)
      .set('Authorization', bob.auth);
    expect(res.status).toBe(400);
    expect(
      (await prisma.shiftSwapRequest.findUniqueOrThrow({ where: { id: created.body.id } })).status,
    ).toBe('PENDING');
  });

  it('expires a request answered after the 24-hour cutoff', async () => {
    const { mine, theirs } = await setup();
    const created = await request(alice, mine.id, theirs.id);
    await prisma.shiftSwapRequest.update({
      where: { id: created.body.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await api()
      .post(`/api/swaps/${created.body.id}/accept`)
      .set('Authorization', bob.auth);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SWAP_EXPIRED');
    expect(
      (await prisma.shiftSwapRequest.findUniqueOrThrow({ where: { id: created.body.id } })).status,
    ).toBe('EXPIRED');
    expect(
      (await prisma.shiftAssignment.findUniqueOrThrow({ where: { id: mine.id } })).userId,
    ).toBe(alice.id);
  });
});

describe('declining', () => {
  it('declines, notifies the requester and leaves the shift swappable', async () => {
    const { mine, theirs } = await setup();
    const created = await request(alice, mine.id, theirs.id);
    const link = linkFrom(testOutbox[0]?.text ?? '');
    const res = await api()
      .post('/api/public/swaps/respond')
      .send({ ...link, decision: 'DECLINE' });
    expect(res.body.status).toBe('DECLINED');
    expect(testOutbox[1]?.to).toBe(alice.email);
    expect(
      (await prisma.shiftAssignment.findUniqueOrThrow({ where: { id: mine.id } })).isSwapped,
    ).toBe(false);

    const c = await assign((await createShift(tagId, 200)).id, carol.id);
    expect((await request(alice, mine.id, c.id)).status).toBe(201);
    expect(created.status).toBe(201);
  });
});

describe('swap options and expiry job', () => {
  it('lists only colleagues and shifts that pass every rule', async () => {
    const { mine, theirs, shiftA } = await setup();
    const tooSoon = await assign((await createShift(tagId, 10)).id, carol.id);
    const coworkerShift = await createShift(tagId, 150);
    await assign(coworkerShift.id, carol.id);
    await assign(shiftA.id, carol.id); // Carol already works Alice's shift
    const res = await api()
      .get('/api/swaps/options')
      .query({ assignmentId: mine.id })
      .set('Authorization', alice.auth);
    expect(res.status).toBe(200);
    expect(res.body.blockedReason).toBeNull();
    expect(res.body.options.map((o: { assignmentId: string }) => o.assignmentId)).toEqual([
      theirs.id,
    ]);
    expect(res.body.options).not.toContainEqual(
      expect.objectContaining({ assignmentId: tooSoon.id }),
    );
  });

  it('expires overdue pending requests and tells the requester', async () => {
    const { mine, theirs } = await setup();
    const created = await request(alice, mine.id, theirs.id);
    await prisma.shiftSwapRequest.update({
      where: { id: created.body.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    testOutbox.length = 0;
    expect(await expireOverdueSwapRequests()).toBe(1);
    expect(
      (await prisma.shiftSwapRequest.findUniqueOrThrow({ where: { id: created.body.id } })).status,
    ).toBe('EXPIRED');
    expect(testOutbox.map((m) => m.to)).toEqual([alice.email]);
  });

  it('lists sent and received requests', async () => {
    const { mine, theirs } = await setup();
    await request(alice, mine.id, theirs.id);
    const sent = await api()
      .get('/api/swaps')
      .query({ direction: 'sent' })
      .set('Authorization', alice.auth);
    const received = await api()
      .get('/api/swaps')
      .query({ direction: 'received' })
      .set('Authorization', bob.auth);
    expect(sent.body).toHaveLength(1);
    expect(received.body).toHaveLength(1);
    expect(
      (
        await api()
          .get('/api/swaps')
          .query({ direction: 'received' })
          .set('Authorization', alice.auth)
      ).body,
    ).toHaveLength(0);
  });
});

describe('swaps with admins', () => {
  it('lets an admin who works shifts be a swap partner, but not one who does not', async () => {
    const working = await createUser('ADMIN', { worksShifts: true });
    const idle = await createUser('ADMIN');
    const mine = await createShiftFor(alice.id, 100);
    const withWorking = await createShiftFor(working.id, 120);
    const withIdle = await createShiftFor(idle.id, 140);
    expect((await request(alice, mine, withIdle)).status).toBe(400);
    expect((await request(alice, mine, withWorking)).status).toBe(201);
  });
});

describe('admin-arranged swaps', () => {
  it('swaps two pharmacists immediately, records it and emails both', async () => {
    const admin = await createUser('ADMIN');
    const { mine, theirs } = await setup();
    const res = await api()
      .post('/api/swaps/admin')
      .set('Authorization', admin.auth)
      .send({ assignmentAId: mine.id, assignmentBId: theirs.id });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('ACCEPTED');
    const [a, b] = await Promise.all([
      prisma.shiftAssignment.findUnique({ where: { id: mine.id } }),
      prisma.shiftAssignment.findUnique({ where: { id: theirs.id } }),
    ]);
    expect(a).toMatchObject({ userId: bob.id, isSwapped: true });
    expect(b).toMatchObject({ userId: alice.id, isSwapped: true });
    expect(testOutbox).toHaveLength(2);
  });

  it('still enforces the swap rules and is admin-only', async () => {
    const admin = await createUser('ADMIN');
    const { mine, theirs } = await setup(10, 120);
    const body = { assignmentAId: mine.id, assignmentBId: theirs.id };
    const tooLate = await api()
      .post('/api/swaps/admin')
      .set('Authorization', admin.auth)
      .send(body);
    expect(tooLate.status).toBe(400);
    const notAdmin = await api()
      .post('/api/swaps/admin')
      .set('Authorization', alice.auth)
      .send(body);
    expect(notAdmin.status).toBe(403);
  });

  it('lets an admin list swap options for a pharmacist’s assignment', async () => {
    const admin = await createUser('ADMIN');
    const { mine, theirs } = await setup();
    const res = await api()
      .get('/api/swaps/options')
      .query({ assignmentId: mine.id })
      .set('Authorization', admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.options.map((o: { assignmentId: string }) => o.assignmentId)).toEqual([
      theirs.id,
    ]);
    const other = await api()
      .get('/api/swaps/options')
      .query({ assignmentId: mine.id })
      .set('Authorization', carol.auth);
    expect(other.status).toBe(404);
  });
});

describe('monthly swap limit', () => {
  /** Alice and Bob exchange two fresh shifts and the target accepts. */
  async function completeSwap(index: number) {
    const a = await assign((await createShift(tagId, 100 + index * 200)).id, alice.id);
    const b = await assign((await createShift(tagId, 200 + index * 200)).id, bob.id);
    const created = await request(alice, a.id, b.id);
    expect(created.status).toBe(201);
    const accepted = await api()
      .post(`/api/swaps/${created.body.id}/accept`)
      .set('Authorization', bob.auth);
    expect(accepted.status).toBe(200);
  }

  async function reachLimit() {
    for (let i = 0; i < env.SWAP_MAX_PER_PERSON; i += 1) await completeSwap(i);
  }

  it('blocks new requests once either person has used the limit', async () => {
    await reachLimit();
    const c = await assign((await createShift(tagId, 2000)).id, carol.id);
    const mine = await assign((await createShift(tagId, 2200)).id, alice.id);
    const bobs = await assign((await createShift(tagId, 2400)).id, bob.id);

    const fromAlice = await request(alice, mine.id, c.id);
    expect(fromAlice.status).toBe(400);
    expect(fromAlice.body.error.message).toBe(swapLimitMessage(env.SWAP_MAX_PER_PERSON, 'Alice'));

    // Carol is under the limit, but the person she asks is not.
    const towardsBob = await request(carol, c.id, bobs.id);
    expect(towardsBob.status).toBe(400);
    expect(towardsBob.body.error.message).toBe(swapLimitMessage(env.SWAP_MAX_PER_PERSON, 'Bob'));
  });

  it('shows the limit in my assignments and removes capped people from the options', async () => {
    await reachLimit();
    const c = await assign((await createShift(tagId, 2000)).id, carol.id);
    const mine = await assign((await createShift(tagId, 2200)).id, alice.id);

    const list = await api().get('/api/assignments/me').set('Authorization', alice.auth);
    const row = list.body.find((x: { id: string }) => x.id === mine.id);
    expect(row).toMatchObject({
      canSwap: false,
      swapBlockedReason: swapLimitMessage(env.SWAP_MAX_PER_PERSON),
    });
    const options = await api()
      .get('/api/swaps/options')
      .query({ assignmentId: mine.id })
      .set('Authorization', alice.auth);
    expect(options.body.blockedReason).toBe(swapLimitMessage(env.SWAP_MAX_PER_PERSON));

    // Carol's own options leave out Bob, who is at the limit.
    const carolOptions = await api()
      .get('/api/swaps/options')
      .query({ assignmentId: c.id })
      .set('Authorization', carol.auth);
    const owners = carolOptions.body.options.map((o: { fullName: string }) => o.fullName);
    expect(owners).not.toContain('Bob');
    expect(owners).not.toContain('Alice');
  });

  it('only counts swaps accepted this month', async () => {
    await reachLimit();
    await prisma.shiftSwapRequest.updateMany({
      where: { status: 'ACCEPTED' },
      data: { respondedAt: new Date(Date.now() - 40 * 86_400_000) },
    });
    const c = await assign((await createShift(tagId, 2000)).id, carol.id);
    const mine = await assign((await createShift(tagId, 2200)).id, alice.id);
    expect((await request(alice, mine.id, c.id)).status).toBe(201);
  });

  it('re-checks the limit when the target accepts', async () => {
    const mine = await assign((await createShift(tagId, 2200)).id, alice.id);
    const c = await assign((await createShift(tagId, 2400)).id, carol.id);
    const pending = await request(alice, mine.id, c.id);
    expect(pending.status).toBe(201);
    await reachLimit(); // Alice and Bob now swap up to the limit while this is pending
    const res = await api()
      .post(`/api/swaps/${pending.body.id}/accept`)
      .set('Authorization', carol.auth);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe(swapLimitMessage(env.SWAP_MAX_PER_PERSON, 'Alice'));
  });
});

/** A date range around now; the analytics API rejects ranges over 366 days. */
function swapRange() {
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  return { from: day(-2), to: day(2) };
}

describe('swap history on the summary page', () => {
  it('shows pharmacists only their own swaps and admins all of them', async () => {
    const admin = await createUser('ADMIN');
    const { mine, theirs } = await setup();
    expect((await request(alice, mine.id, theirs.id)).status).toBe(201);

    const range = swapRange();
    const history = (who: TestUser) =>
      api().get('/api/analytics/swaps').set('Authorization', who.auth).query(range);

    for (const who of [alice, bob, admin]) {
      const res = await history(who);
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({ status: 'PENDING', requester: { fullName: 'Alice' } });
    }
    expect((await history(carol)).body).toEqual([]);
  });

  it('puts the same swaps in the Excel export', async () => {
    const admin = await createUser('ADMIN');
    const { mine, theirs } = await setup();
    expect((await request(alice, mine.id, theirs.id)).status).toBe(201);

    const rows = async (who: TestUser) => {
      const res = await api()
        .get('/api/analytics/summary/export')
        .set('Authorization', who.auth)
        .query(swapRange())
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      const book = XLSX.read(res.body, { type: 'buffer' });
      return XLSX.utils.sheet_to_json<{ Requester: string }>(
        book.Sheets['Swap history'] as XLSX.WorkSheet,
      );
    };

    expect(await rows(admin)).toHaveLength(1);
    expect(await rows(bob)).toHaveLength(1);
    expect(await rows(carol)).toHaveLength(0);
  });
});
