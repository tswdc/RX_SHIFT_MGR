import { Router } from 'express';
import { autoAssignSchema } from '@rx/shared';
import { parseInput } from '../../lib/validation';
import { requireAdmin } from '../../middleware/requireRole';
import { autoAssign } from './scheduler.service';

export const schedulerRouter = Router();

/** Body: { from, to, dryRun?, notify?, minRestHours? }. */
schedulerRouter.post('/auto-assign', requireAdmin, async (req, res) => {
  res.json(await autoAssign(parseInput(autoAssignSchema, req.body)));
});
