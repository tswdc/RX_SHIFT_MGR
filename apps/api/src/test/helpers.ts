import { randomUUID } from 'node:crypto';
import type { Role } from '@rx/shared';
import supertest from 'supertest';
import { createApp } from '../app';
import { unauthorized } from '../lib/errors';
import { prisma } from '../lib/prisma';
import type { TokenVerifier } from '../modules/auth/tokenVerifier';

/**
 * Test tokens are `test|<oid>|<email>|<name>` instead of signed Entra JWTs;
 * real signature verification is covered in tokenVerifier.test.ts.
 */
export const fakeVerifier: TokenVerifier = async (token) => {
  const [prefix, objectId, email, name] = token.split('|');
  if (prefix !== 'test' || !objectId) throw unauthorized('Access token is invalid');
  return { objectId, email: email || undefined, name: name || undefined };
};

export const api = () => supertest(createApp({ verifyToken: fakeVerifier }));

export const bearer = (oid: string, email = '', name = '') => `Bearer test|${oid}|${email}|${name}`;

export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "ShiftSwapRequest", "ShiftAssignment", "Shift", "ShiftTag", "User" CASCADE',
  );
}

export interface TestUser {
  id: string;
  email: string;
  oid: string;
  auth: string;
}

/** Create a linked, active user and return an Authorization header for them. */
export async function createUser(
  role: Role,
  overrides: { email?: string; fullName?: string; isActive?: boolean } = {},
): Promise<TestUser> {
  const oid = randomUUID();
  const email = overrides.email ?? `${role.toLowerCase()}-${oid.slice(0, 8)}@pharmacy.test`;
  const user = await prisma.user.create({
    data: {
      email,
      fullName: overrides.fullName ?? `${role} ${oid.slice(0, 4)}`,
      role,
      isActive: overrides.isActive ?? true,
      azureAdObjectId: oid,
    },
  });
  return { id: user.id, email, oid, auth: bearer(oid, email) };
}

export async function createShiftFor(userId: string, startsInHours: number): Promise<string> {
  const tag =
    (await prisma.shiftTag.findFirst({ where: { name: 'Morning Shift' } })) ??
    (await prisma.shiftTag.create({
      data: {
        name: 'Morning Shift',
        colorCode: '#F59E0B',
        defaultStartTime: '08:00',
        defaultEndTime: '16:00',
      },
    }));
  const start = new Date(Date.now() + startsInHours * 3_600_000);
  const shift = await prisma.shift.create({
    data: {
      tagId: tag.id,
      startTime: start,
      endTime: new Date(start.getTime() + 8 * 3_600_000),
      requiredStaffCount: 2,
    },
  });
  const assignment = await prisma.shiftAssignment.create({ data: { shiftId: shift.id, userId } });
  return assignment.id;
}
