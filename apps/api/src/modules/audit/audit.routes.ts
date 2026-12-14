import { listAuditQuerySchema } from '@rx/shared';
import { Router } from 'express';
import { parseInput } from '../../lib/validation';
import { requireAdmin } from '../../middleware/requireRole';
import { listAuditLogs } from './audit.service';

export const auditRouter = Router();

auditRouter.use(requireAdmin);

auditRouter.get('/', async (req, res) => {
  res.json(await listAuditLogs(parseInput(listAuditQuerySchema, req.query)));
});
