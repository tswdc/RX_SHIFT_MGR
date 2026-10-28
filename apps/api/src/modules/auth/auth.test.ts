import { TERMS_VERSION } from '@rx/shared';
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { prisma } from '../../lib/prisma';
import { api, bearer, createUser, fakeVerifier, resetDatabase } from '../../test/helpers';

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

describe('School of Pharmacy sign-in gate', () => {
  const profile =
    (department: string | null, dn: string | null = null) =>
    async () => ({
      id: 'x',
      displayName: 'Dr Directory Name',
      givenName: null,
      surname: null,
      jobTitle: 'Pharmacist',
      department,
      companyName: null,
      ageGroup: null,
      onPremisesSamAccountName: 'sam',
      onPremisesUserPrincipalName: null,
      onPremisesDistinguishedName: dn,
      onPremisesLastSyncDateTime: null,
    });
  const gated = (department: string | null, dn: string | null = null) =>
    supertest(
      createApp({
        verifyToken: fakeVerifier,
        fetchProfile: profile(department, dn),
        allowedPattern: /school\s+of\s+pharmacy/i,
      }),
    );

  it('stores the profile for pharmacy staff on first sign-in', async () => {
    const user = await createUser('PHARMACY');
    const res = await gated('Faculty: School of  Pharmacy')
      .get('/api/auth/me')
      .set('Authorization', user.auth);
    expect(res.status).toBe(200);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row).toMatchObject({
      department: 'Faculty: School of  Pharmacy',
      jobTitle: 'Pharmacist',
    });
    expect(row.profileSyncedAt).not.toBeNull();
  });

  it('refuses other departments and does not link the roster record', async () => {
    const person = await prisma.user.create({
      data: { email: 'out@pharmacy.test', fullName: 'Out' },
    });
    const res = await gated('School of Law')
      .get('/api/auth/me')
      .set('Authorization', bearer(randomUUID(), 'out@pharmacy.test'));
    expect(res.status).toBe(403);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: person.id } });
    expect(row.azureAdObjectId).toBeNull();
  });

  it('refuses a profile with no department', async () => {
    const user = await createUser('PHARMACY');
    const res = await gated(null).get('/api/auth/me').set('Authorization', user.auth);
    expect(res.status).toBe(403);
  });
});

describe('sign-in gate on the distinguished name', () => {
  it('allows a match in onPremisesDistinguishedName alone', async () => {
    const user = await createUser('PHARMACY');
    const res = await supertest(
      createApp({
        verifyToken: fakeVerifier,
        fetchProfile: async () =>
          ({
            department: 'Other',
            companyName: null,
            onPremisesDistinguishedName: 'CN=1,OU=School of  Pharmacy,OU=Officers,DC=wu',
          }) as never,
        allowedPattern: /school\s+of\s+pharmacy/i,
      }),
    )
      .get('/api/auth/me')
      .set('Authorization', user.auth);
    expect(res.status).toBe(200);
  });
});

describe('terms acceptance', () => {
  it('blocks the API until the current terms are accepted', async () => {
    const user = await createUser('PHARMACY');
    await prisma.user.update({
      where: { id: user.id },
      data: { termsVersion: null, termsAcceptedAt: null },
    });

    const me = await api().get('/api/auth/me').set('Authorization', user.auth);
    expect(me.status).toBe(200);
    expect(me.body.termsAccepted).toBe(false);

    const blocked = await api().get('/api/shift-tags').set('Authorization', user.auth);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('TERMS_NOT_ACCEPTED');

    const stale = await api()
      .post('/api/auth/accept-terms')
      .set('Authorization', user.auth)
      .send({ version: 'old' });
    expect(stale.status).toBe(400);

    const accepted = await api()
      .post('/api/auth/accept-terms')
      .set('Authorization', user.auth)
      .send({ version: TERMS_VERSION });
    expect(accepted.status).toBe(204);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.termsVersion).toBe(TERMS_VERSION);
    expect(stored.termsAcceptedAt).not.toBeNull();
    const after = await api().get('/api/shift-tags').set('Authorization', user.auth);
    expect(after.status).toBe(200);
  });
});
