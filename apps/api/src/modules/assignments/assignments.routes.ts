import { Router } from 'express';
import { localDateSchema } from '@rx/shared';
import { z } from 'zod';
import { addLocalDays, localRange, todayLocal } from '../../lib/time';
import { parseInput } from '../../lib/validation';
import { currentUser } from '../../middleware/requireRole';
import { listMyAssignments } from '../swaps/swaps.service';

const myQuerySchema = z.object({
  from: localDateSchema.optional(),
  to: localDateSchema.optional(),
});

export const assignmentsRouter = Router();

/** The caller's shifts (default: today + 60 days) with swap eligibility and co-workers. */
assignmentsRouter.get('/me', async (req, res) => {
  const query = parseInput(myQuerySchema, req.query);
  const from = query.from ?? todayLocal();
  const { start, end } = localRange(from, query.to ?? addLocalDays(from, 60));
  res.json(await listMyAssignments(currentUser(req).id, start, end));
});
