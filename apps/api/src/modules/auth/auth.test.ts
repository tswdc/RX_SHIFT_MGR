import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../lib/prisma';
import { api, bearer, createUser, resetDatabase } from '../../test/helpers';

beforeEach(resetDatabase);

describe('authentication', () => {
  it('rejects requests without a bearer token', async () => {
    const res = await api().get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects an invalid token', async () => {
    const res = await api().get('/api/auth/me').set('Authorization', 'Bearer garbage');
    expect(res.status).toBe(401);
  });

  it('keeps /api/health public', async () => {
    const res = await api().get('/api/health');
    expect(res.status).toBe(200);
  });

  it('returns the signed-in user', async () => {
    const admin = await createUser('ADMIN');
    const res = await api().get('/api/auth/me').set('Authorization', admin.auth);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: admin.id, role: 'ADMIN', email: admin.email });
  });

  it('links a pre-registered person by email on first sign-in', async () => {
    const person = await prisma.user.create({
      data: { email: 'new.hire@pharmacy.test', fullName: 'New Hire' },
    });
    const oid = randomUUID();
    const res = await api()
      .get('/api/auth/me')
      .set('Authorization', bearer(oid, 'New.Hire@Pharmacy.test'));
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(person.id);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: person.id } });
    expect(stored.azureAdObjectId).toBe(oid);
  });

  it('refuses an email already linked to another Microsoft account', async () => {
    const existing = await createUser('PHARMACY');
    const res = await api()
      .get('/api/auth/me')
      .set('Authorization', bearer(randomUUID(), existing.email));
    expect(res.status).toBe(403);
  });

  it('refuses people who are not on the roster when auto-provisioning is off', async () => {
    const res = await api()
      .get('/api/auth/me')
      .set('Authorization', bearer(randomUUID(), 'stranger@pharmacy.test'));
    expect(res.status).toBe(403);
    expect(await prisma.user.count()).toBe(0);
  });

  it('refuses deactivated users', async () => {
    const inactive = await createUser('PHARMACY', { isActive: false });
    const res = await api().get('/api/auth/me').set('Authorization', inactive.auth);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/deactivated/);
  });
});

describe('role-based access', () => {
  it('blocks PHARMACY users from admin personnel routes', async () => {
    const pharmacist = await createUser('PHARMACY');
    for (const req of [
      api().get('/api/personnel'),
      api().post('/api/personnel').send({ email: 'x@pharmacy.test', fullName: 'X' }),
      api().patch(`/api/personnel/${pharmacist.id}`).send({ role: 'ADMIN' }),
      api().delete(`/api/personnel/${pharmacist.id}`),
      api().post('/api/personnel/import'),
    ]) {
      const res = await req.set('Authorization', pharmacist.auth);
      expect(res.status).toBe(403);
    }
  });

  it('lets PHARMACY users list active co-workers', async () => {
    const pharmacist = await createUser('PHARMACY');
    await createUser('PHARMACY', { isActive: false });
    const res = await api().get('/api/personnel/coworkers').set('Authorization', pharmacist.auth);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(Object.keys(res.body[0]).sort()).toEqual([
      'email',
      'fullName',
      'id',
      'role',
      'worksShifts',
    ]);
  });
});
