import { z } from 'zod';

export const listAuditQuerySchema = z.object({
  userId: z.uuid().optional(),
  /** Case-insensitive match on the action key. */
  action: z.string().trim().max(120).optional(),
  /** Case-insensitive match on the actor's name or email. */
  search: z.string().trim().max(120).optional(),
  /** Inclusive lower / exclusive upper bound on the time of the action (ISO 8601). */
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  /** Opaque cursor from the previous page's `nextCursor`. */
  cursor: z.string().max(200).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export interface AuditLogDto {
  id: string;
  userId: string | null;
  actorName: string;
  actorEmail: string;
  action: string;
  entityId: string | null;
  statusCode: number | null;
  createdAt: string;
}

/** Newest-first page; `nextCursor` is null on the last page. No total: counting a huge log is slow. */
export interface AuditPage {
  items: AuditLogDto[];
  nextCursor: string | null;
}
