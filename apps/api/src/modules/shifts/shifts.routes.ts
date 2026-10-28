import { Router } from 'express';
import {
  assignUserSchema,
  batchAssignmentsSchema,
  booleanQuerySchema,
  createRecurringShiftsSchema,
  createShiftSchema,
  deleteSeriesQuerySchema,
  listShiftsQuerySchema,
  updateSeriesSchema,
  updateShiftSchema,
} from '@rx/shared';
import { z } from 'zod';
import { parseInput, uuidParamSchema } from '../../lib/validation';
import { currentUser, requireAdmin } from '../../middleware/requireRole';
import {
  assignUser,
  batchAssignments,
  createRecurringShifts,
  createShift,
  deleteSeries,
  deleteShift,
  getShift,
  listShifts,
  unassign,
  updateSeries,
  updateShift,
} from './shifts.service';

const groupParamSchema = z.object({ groupId: z.uuid() });
const notifyQuerySchema = z.object({ notify: booleanQuerySchema.default(true) });

export const shiftsRouter = Router();

/** Calendar/list feed: `from`/`to` (YYYY-MM-DD, ≤ 62 days), filters tagId, userId, mine, understaffed. */
shiftsRouter.get('/', async (req, res) => {
  res.json(await listShifts(parseInput(listShiftsQuerySchema, req.query), currentUser(req).id));
});

shiftsRouter.get('/:id', async (req, res) => {
  res.json(await getShift(parseInput(uuidParamSchema, req.params).id));
});

shiftsRouter.post('/', requireAdmin, async (req, res) => {
  res.status(201).json(await createShift(parseInput(createShiftSchema, req.body)));
});

shiftsRouter.post('/recurring', requireAdmin, async (req, res) => {
  res
    .status(201)
    .json(await createRecurringShifts(parseInput(createRecurringShiftsSchema, req.body)));
});

shiftsRouter.patch('/series/:groupId', requireAdmin, async (req, res) => {
  const { groupId } = parseInput(groupParamSchema, req.params);
  res.json(await updateSeries(groupId, parseInput(updateSeriesSchema, req.body)));
});

shiftsRouter.delete('/series/:groupId', requireAdmin, async (req, res) => {
  const { groupId } = parseInput(groupParamSchema, req.params);
  const { fromDate } = parseInput(deleteSeriesQuerySchema, req.query);
  res.json(await deleteSeries(groupId, fromDate));
});

shiftsRouter.patch('/:id', requireAdmin, async (req, res) => {
  const { id } = parseInput(uuidParamSchema, req.params);
  res.json(await updateShift(id, parseInput(updateShiftSchema, req.body)));
});

shiftsRouter.delete('/:id', requireAdmin, async (req, res) => {
  await deleteShift(parseInput(uuidParamSchema, req.params).id);
  res.status(204).end();
});

/** Batch assign / unassign pharmacists on shifts. */
shiftsRouter.post('/batch-assignments', requireAdmin, async (req, res) => {
  res.json(await batchAssignments(parseInput(batchAssignmentsSchema, req.body)));
});

/** Manually put a pharmacist on a shift. `?notify=false` skips the email. */
shiftsRouter.post('/:id/assignments', requireAdmin, async (req, res) => {
  const { id } = parseInput(uuidParamSchema, req.params);
  const { userId } = parseInput(assignUserSchema, req.body);
  const { notify } = parseInput(notifyQuerySchema, req.query);
  res.status(201).json(await assignUser(id, userId, notify));
});

shiftsRouter.delete('/:id/assignments/:assignmentId', requireAdmin, async (req, res) => {
  const { id, assignmentId } = parseInput(
    z.object({ id: z.uuid(), assignmentId: z.uuid() }),
    req.params,
  );
  await unassign(id, assignmentId);
  res.status(204).end();
});
