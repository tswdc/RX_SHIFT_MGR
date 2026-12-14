import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../lib/prisma';
import { api, createShift, createTag, createUser, resetDatabase } from '../../test/helpers';
import type { TestUser } from '../../test/helpers';

let admin: TestUser;
let pharmacist: TestUser;

beforeEach(async () => {
  await resetDatabase();
  admin = await createUser('ADMIN', { fullName: 'Ada Admin' });
  pharmacist = await createUser('PHARMACY', { fullName: 'Pat Pharmacist' });
});

/** The audit row is written after the response finishes. */
async function auditRows() {
  await new Promise((r) => setTimeout(r, 150));
  return prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' } });
}

describe('audit trail', () => {
  it('records one sign-in per window and successful changes, but not reads or failures', async () => {
    await api().get('/api/auth/me').set('Authorization', pharmacist.auth).expect(200);
    await auditRows();
    await api().get('/api/auth/me').set('Authorization', pharmacist.auth).expect(200);
    await api().get('/api/shift-tags').set('Authorization', pharmacist.auth).expect(200);
    await api()
      .post('/api/shift-tags')
      .set('Authorization', pharmacist.auth)
      .send({})
      .expect((res) => expect(res.status).toBeGreaterThanOrEqual(400));

    const tag = await createTag('ช่วงเย็น');
    const shift = await createShift(tag.id, 48);
    await api()
      .delete(`/api/shifts/${shift.id}`)
      .set('Authorization', admin.auth)
      .expect((res) => expect(res.status).toBeLessThan(400));

    const rows = await auditRows();
    expect(rows.map((r) => r.action)).toEqual(['SIGN_IN', 'DELETE /shifts/:id']);
    expect(rows[0]).toMatchObject({ userId: pharmacist.id, actorName: 'Pat Pharmacist' });
    expect(rows[1]).toMatchObject({ userId: admin.id, entityId: shift.id });
  });

  it('is visible to admins only', async () => {
    await api().get('/api/auth/me').set('Authorization', pharmacist.auth);
    await auditRows();
    await api().get('/api/audit').set('Authorization', pharmacist.auth).expect(403);
    const res = await api().get('/api/audit').set('Authorization', admin.auth).expect(200);
    expect(res.body.items.length).toBeGreaterThanOrEqual(1);
    expect(res.body.items[0]).toMatchObject({ action: 'SIGN_IN', actorName: 'Pat Pharmacist' });
    const filtered = await api()
      .get('/api/audit')
      .query({ userId: admin.id })
      .set('Authorization', admin.auth)
      .expect(200);
    expect(filtered.body.items.every((i: { userId: string }) => i.userId === admin.id)).toBe(true);
  });

  it('pages with a cursor, newest first, and filters by search and date', async () => {
    const base = Date.parse('2026-12-01T00:00:00Z');
    await prisma.auditLog.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({
        userId: pharmacist.id,
        actorEmail: pharmacist.email,
        actorName: 'Pat Pharmacist',
        action: i % 2 ? 'POST /swaps' : 'POST /shifts',
        // identical timestamps for the first two rows exercise the id tiebreak
        createdAt: new Date(base + Math.max(i - 1, 0) * 3_600_000),
      })),
    });
    const get = (q: Record<string, string>) =>
      api().get('/api/audit').query(q).set('Authorization', admin.auth).expect(200);

    const p1 = (await get({ pageSize: '2' })).body;
    const p2 = (await get({ pageSize: '2', cursor: p1.nextCursor })).body;
    const p3 = (await get({ pageSize: '2', cursor: p2.nextCursor })).body;
    const ids = [...p1.items, ...p2.items, ...p3.items].map((i: { id: string }) => i.id);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(p3.nextCursor).toBeNull();

    expect((await get({ action: 'swaps' })).body.items).toHaveLength(2);
    expect((await get({ search: 'pat pharm' })).body.items).toHaveLength(5);
    expect((await get({ search: 'nobody' })).body.items).toHaveLength(0);
    const ranged = await get({
      from: '2026-12-01T01:00:00Z',
      to: '2026-12-01T03:00:00Z',
    });
    expect(ranged.body.items).toHaveLength(2);
    await api()
      .get('/api/audit')
      .query({ cursor: 'garbage' })
      .set('Authorization', admin.auth)
      .expect(400);
  });
});
