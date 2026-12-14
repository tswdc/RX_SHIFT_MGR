import { z } from 'zod';

export const listAuditQuerySchema = z.object({
  userId: z.uuid().optional(),
  /** Case-insensitive match on the action key. */
  action: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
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
