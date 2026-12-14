import type { AuditLogDto, Paginated } from '@rx/shared';
import { listAuditQuerySchema } from '@rx/shared';
import type { z } from 'zod';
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

export async function listAuditLogs(
  query: z.output<typeof listAuditQuerySchema>,
): Promise<Paginated<AuditLogDto>> {
  const { page, pageSize, userId, action } = query;
  const where = {
    ...(userId ? { userId } : {}),
    ...(action ? { action: { contains: action, mode: 'insensitive' as const } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.auditLog.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      actorName: r.actorName,
      actorEmail: r.actorEmail,
      action: r.action,
      entityId: r.entityId,
      statusCode: r.statusCode,
      createdAt: r.createdAt.toISOString(),
    })),
    page,
    pageSize,
    total,
  };
}
