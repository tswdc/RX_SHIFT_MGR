import { insensitive } from '../../lib/db';
import type { AuditPage } from '@rx/shared';
import { listAuditQuerySchema } from '@rx/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import { badRequest } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';

export interface AuditEntry {
  userId: string | null;
  actorEmail: string;
  actorName: string;
  action: string;
  entityId?: string | null;
  statusCode?: number | null;
  ipAddress?: string | null;
}

/** Append one audit row. Never throws: a logging failure must not fail the user's action. */
export async function recordAudit(entry: AuditEntry): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: entry.userId,
        actorEmail: entry.actorEmail,
        actorName: entry.actorName,
        action: entry.action.slice(0, 120),
        entityId: entry.entityId?.slice(0, 64) ?? null,
        statusCode: entry.statusCode ?? null,
        ipAddress: entry.ipAddress?.slice(0, 64) ?? null,
      },
    });
  } catch (err) {
    logger.error({ err, action: entry.action }, 'Failed to write audit log');
  }
}

/** Whether the user already has a SIGN_IN row from the last `windowMs`. */
export async function hasRecentSignIn(userId: string, windowMs: number): Promise<boolean> {
  const row = await prisma.auditLog.findFirst({
    where: { userId, action: 'SIGN_IN', createdAt: { gte: new Date(Date.now() - windowMs) } },
    select: { id: true },
  });
  return row !== null;
}

function encodeCursor(row: { createdAt: Date; id: string }): string {
  return Buffer.from(JSON.stringify({ t: row.createdAt.toISOString(), id: row.id })).toString(
    'base64url',
  );
}

function decodeCursor(cursor: string): { t: Date; id: string } {
  try {
    const { t, id } = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as {
      t: string;
      id: string;
    };
    const date = new Date(t);
    if (Number.isNaN(date.getTime()) || typeof id !== 'string') throw new Error('bad');
    return { t: date, id };
  } catch {
    throw badRequest('Invalid cursor');
  }
}

/** Keyset pagination on (createdAt, id): stays fast however long the log grows. */
export async function listAuditLogs(
  query: z.output<typeof listAuditQuerySchema>,
): Promise<AuditPage> {
  const { pageSize, userId, action, search, from, to, cursor } = query;
  const and: Prisma.AuditLogWhereInput[] = [];
  if (userId) and.push({ userId });
  if (action) and.push({ action: { contains: action, ...insensitive } });
  if (search) {
    and.push({
      OR: [
        { actorName: { contains: search, ...insensitive } },
        { actorEmail: { contains: search, ...insensitive } },
      ],
    });
  }
  if (from) and.push({ createdAt: { gte: new Date(from) } });
  if (to) and.push({ createdAt: { lt: new Date(to) } });
  if (cursor) {
    const c = decodeCursor(cursor);
    and.push({ OR: [{ createdAt: { lt: c.t } }, { createdAt: c.t, id: { lt: c.id } }] });
  }
  const rows = await prisma.auditLog.findMany({
    where: { AND: and },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: pageSize + 1,
  });
  const page = rows.slice(0, pageSize);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => ({
      id: r.id,
      userId: r.userId,
      actorName: r.actorName,
      actorEmail: r.actorEmail,
      action: r.action,
      entityId: r.entityId,
      statusCode: r.statusCode,
      createdAt: r.createdAt.toISOString(),
    })),
    nextCursor: rows.length > pageSize && last ? encodeCursor(last) : null,
  };
}
