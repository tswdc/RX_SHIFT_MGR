import { randomUUID } from 'node:crypto';
import { TERMS_VERSION, type Role } from '@rx/shared';
import supertest from 'supertest';
import { createApp } from '../app';
import { unauthorized } from '../lib/errors';
import { isMysql } from '../lib/db';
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

const TABLES = [
  'AuditLog',
  'EmailNotificationLog',
  'UserOAuthToken',
  'ShiftSwapRequest',
  'ShiftAssignment',
  'Shift',
  'ShiftTag',
  'User',
];

export async function resetDatabase(): Promise<void> {
  if (isMysql) {
    // TRUNCATE is refused on tables that foreign keys reference; delete child-first instead.
    for (const table of TABLES) await prisma.$executeRawUnsafe(`DELETE FROM \`${table}\``);
    return;
  }
  await prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(', ')} CASCADE`);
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
  overrides: { email?: string; fullName?: string; isActive?: boolean; worksShifts?: boolean } = {},
): Promise<TestUser> {
  const oid = randomUUID();
  const email = overrides.email ?? `${role.toLowerCase()}-${oid.slice(0, 8)}@pharmacy.test`;
  const user = await prisma.user.create({
    data: {
      email,
      fullName: overrides.fullName ?? `${role} ${oid.slice(0, 4)}`,
      role,
      worksShifts: overrides.worksShifts ?? role === 'PHARMACY',
      isActive: overrides.isActive ?? true,
      azureAdObjectId: oid,
      termsVersion: TERMS_VERSION,
      termsAcceptedAt: new Date(),
    },
  });
  return { id: user.id, email, oid, auth: bearer(oid, email) };
}

export async function createShiftFor(userId: string, startsInHours: number): Promise<string> {
  const tag =
    (await prisma.shiftTag.findFirst({ where: { name: 'ช่วงเช้า' } })) ??
    (await prisma.shiftTag.create({
      data: {
        name: 'ช่วงเช้า',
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

export async function createTag(name: string, start = '08:00', end = '16:00', staff = 2) {
  return prisma.shiftTag.create({
    data: {
      name,
      colorCode: '#0F766E',
      defaultStartTime: start,
      defaultEndTime: end,
      defaultRequiredStaff: staff,
    },
  });
}

/** A shift starting `startsInHours` from now, lasting `lengthHours`. */
export async function createShift(
  tagId: string,
  startsInHours: number,
  options: { lengthHours?: number; required?: number } = {},
) {
  const start = new Date(Date.now() + startsInHours * 3_600_000);
  return prisma.shift.create({
    data: {
      tagId,
      startTime: start,
      endTime: new Date(start.getTime() + (options.lengthHours ?? 8) * 3_600_000),
      requiredStaffCount: options.required ?? 2,
    },
  });
}

export async function assign(shiftId: string, userId: string) {
  return prisma.shiftAssignment.create({ data: { shiftId, userId } });
}

/** Pull the requestId/token pair out of a swap request email. */
export function linkFrom(text: string): { requestId: string; token: string } {
  const match = text.match(/requestId=([^&\s]+)&token=([^&\s]+)/);
  if (!match?.[1] || !match[2]) throw new Error('No swap link in email');
  return { requestId: decodeURIComponent(match[1]), token: decodeURIComponent(match[2]) };
}
