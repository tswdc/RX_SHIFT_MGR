import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../lib/prisma';
import { api, createShiftFor, createUser, resetDatabase, type TestUser } from '../../test/helpers';

let admin: TestUser;

beforeEach(async () => {
  await resetDatabase();
  admin = await createUser('ADMIN', { fullName: 'Ada Admin' });
});

describe('personnel CRUD', () => {
  it('creates a person with a normalized email and PHARMACY default role', async () => {
    const res = await api()
      .post('/api/personnel')
      .set('Authorization', admin.auth)
      .send({ email: '  Jane.Doe@Pharmacy.TEST ', fullName: ' Jane Doe ' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      email: 'jane.doe@pharmacy.test',
      fullName: 'Jane Doe',
      role: 'PHARMACY',
      isActive: true,
      isLinked: false,
    });
  });

  it('rejects invalid input with field details', async () => {
    const res = await api()
      .post('/api/personnel')
      .set('Authorization', admin.auth)
      .send({ email: 'not-an-email', fullName: '', role: 'OWNER' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      'email',
      'fullName',
      'role',
    ]);
  });

  it('rejects a duplicate email regardless of case', async () => {
    await api()
      .post('/api/personnel')
      .set('Authorization', admin.auth)
      .send({ email: 'a@pharmacy.test', fullName: 'A' });
    const res = await api()
      .post('/api/personnel')
      .set('Authorization', admin.auth)
      .send({ email: 'A@PHARMACY.test', fullName: 'A2' });
    expect(res.status).toBe(409);
  });

  it('lists with search, filters and pagination', async () => {
    await createUser('PHARMACY', { fullName: 'Bob Builder' });
    await createUser('PHARMACY', { fullName: 'Bea Inactive', isActive: false });
    const res = await api()
      .get('/api/personnel')
      .query({ search: 'b', role: 'PHARMACY', isActive: 'true', pageSize: 10 })
      .set('Authorization', admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].fullName).toBe('Bob Builder');
  });

  it('gets and updates a person', async () => {
    const person = await createUser('PHARMACY');
    const res = await api()
      .patch(`/api/personnel/${person.id}`)
      .set('Authorization', admin.auth)
      .send({ fullName: 'Renamed', role: 'ADMIN' });
    expect(res.status).toBe(200);
    expect(res.body.person).toMatchObject({ fullName: 'Renamed', role: 'ADMIN' });

    const get = await api().get(`/api/personnel/${person.id}`).set('Authorization', admin.auth);
    expect(get.body.role).toBe('ADMIN');
  });

  it('returns 404 for unknown ids and 400 for malformed ids', async () => {
    const missing = await api()
      .get('/api/personnel/00000000-0000-4000-8000-000000000000')
      .set('Authorization', admin.auth);
    expect(missing.status).toBe(404);
    const malformed = await api().get('/api/personnel/abc').set('Authorization', admin.auth);
    expect(malformed.status).toBe(400);
  });
});

describe('admin safety guards', () => {
  it('stops admins from demoting or deactivating themselves', async () => {
    for (const body of [{ role: 'PHARMACY' }, { isActive: false }]) {
      const res = await api()
        .patch(`/api/personnel/${admin.id}`)
        .set('Authorization', admin.auth)
        .send(body);
      expect(res.status).toBe(409);
    }
    const del = await api().delete(`/api/personnel/${admin.id}`).set('Authorization', admin.auth);
    expect(del.status).toBe(409);
  });

  it('allows demoting another admin while one active admin remains', async () => {
    const second = await createUser('ADMIN');
    const res = await api()
      .patch(`/api/personnel/${second.id}`)
      .set('Authorization', admin.auth)
      .send({ role: 'PHARMACY' });
    expect(res.status).toBe(200);
  });
});

describe('deactivation', () => {
  it('releases future seats, keeps history and cancels pending swaps', async () => {
    const leaving = await createUser('PHARMACY');
    const colleague = await createUser('PHARMACY');
    const past = await createShiftFor(leaving.id, -48);
    const future = await createShiftFor(leaving.id, 72);
    const colleagueFuture = await createShiftFor(colleague.id, 120);
    const swap = await prisma.shiftSwapRequest.create({
      data: {
        requesterAssignmentId: future,
        targetAssignmentId: colleagueFuture,
        requesterId: leaving.id,
        targetUserId: colleague.id,
        actionToken: 'a'.repeat(64),
        expiresAt: new Date(Date.now() + 48 * 3_600_000),
      },
    });

    const res = await api()
      .patch(`/api/personnel/${leaving.id}`)
      .set('Authorization', admin.auth)
      .send({ isActive: false });
    expect(res.status).toBe(200);
    expect(res.body.effects).toEqual({
      cancelledSwapRequestIds: [swap.id],
      releasedAssignmentIds: [future],
    });

    expect(await prisma.shiftAssignment.findUnique({ where: { id: past } })).not.toBeNull();
    expect(await prisma.shiftAssignment.findUnique({ where: { id: future } })).toBeNull();
    // The cancelled request is removed with the released assignment it referenced.
    expect(await prisma.shiftSwapRequest.findUnique({ where: { id: swap.id } })).toBeNull();

    const signIn = await api().get('/api/auth/me').set('Authorization', leaving.auth);
    expect(signIn.status).toBe(403);
  });
});

describe('deletion', () => {
  it('deletes someone with no shift history', async () => {
    const person = await createUser('PHARMACY');
    await createShiftFor(person.id, 72);
    const res = await api().delete(`/api/personnel/${person.id}`).set('Authorization', admin.auth);
    expect(res.status).toBe(200);
    expect(await prisma.user.findUnique({ where: { id: person.id } })).toBeNull();
  });

  it('refuses to delete someone who has worked shifts', async () => {
    const person = await createUser('PHARMACY');
    await createShiftFor(person.id, -24);
    const res = await api().delete(`/api/personnel/${person.id}`).set('Authorization', admin.auth);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Deactivate/);
  });
});
