import { Router } from 'express';
import {
  adminSwapSchema,
  createSwapSchema,
  listSwapsQuerySchema,
  respondWithTokenSchema,
  swapOptionsQuerySchema,
  viewWithTokenQuerySchema,
} from '@rx/shared';
import { parseInput, uuidParamSchema } from '../../lib/validation';
import { currentUser, requireAdmin } from '../../middleware/requireRole';
import {
  adminSwapAssignments,
  cancelSwapRequest,
  createSwapRequest,
  getSwapRequest,
  listSwapOptions,
  listSwapRequests,
  respondToSwapRequest,
  viewSwapWithToken,
} from './swaps.service';

export const swapsRouter = Router();

swapsRouter.get('/', async (req, res) => {
  const { direction, status } = parseInput(listSwapsQuerySchema, req.query);
  res.json(await listSwapRequests(currentUser(req).id, direction, status));
});

/** Colleagues' shifts that the given assignment can be swapped with. */
swapsRouter.get('/options', async (req, res) => {
  const { assignmentId } = parseInput(swapOptionsQuerySchema, req.query);
  const user = currentUser(req);
  res.json(await listSwapOptions({ id: user.id, isAdmin: user.role === 'ADMIN' }, assignmentId));
});

/** Admin: swap two pharmacists' shifts immediately, without an accept step. */
swapsRouter.post('/admin', requireAdmin, async (req, res) => {
  res.status(201).json(await adminSwapAssignments(parseInput(adminSwapSchema, req.body)));
});

swapsRouter.get('/:id', async (req, res) => {
  const user = currentUser(req);
  res.json(
    await getSwapRequest(
      user.id,
      user.role === 'ADMIN',
      parseInput(uuidParamSchema, req.params).id,
    ),
  );
});

swapsRouter.post('/', async (req, res) => {
  res
    .status(201)
    .json(await createSwapRequest(currentUser(req).id, parseInput(createSwapSchema, req.body)));
});

swapsRouter.post('/:id/cancel', async (req, res) => {
  res.json(
    await cancelSwapRequest(currentUser(req).id, parseInput(uuidParamSchema, req.params).id),
  );
});

swapsRouter.post('/:id/accept', async (req, res) => {
  const { id } = parseInput(uuidParamSchema, req.params);
  res.json(await respondToSwapRequest(id, 'ACCEPT', { userId: currentUser(req).id }));
});

swapsRouter.post('/:id/decline', async (req, res) => {
  const { id } = parseInput(uuidParamSchema, req.params);
  res.json(await respondToSwapRequest(id, 'DECLINE', { userId: currentUser(req).id }));
});

/**
 * Email-link endpoints (no sign-in; the single-use token is the credential).
 * The link opens a web page that shows the request (GET) and asks the user to
 * confirm; only the POST changes anything, so link scanners cannot accept a swap.
 */
export const publicSwapsRouter = Router();

publicSwapsRouter.get('/link', async (req, res) => {
  const { requestId, token } = parseInput(viewWithTokenQuerySchema, req.query);
  res.json(await viewSwapWithToken(requestId, token));
});

publicSwapsRouter.post('/respond', async (req, res) => {
  const { requestId, token, decision } = parseInput(respondWithTokenSchema, req.body);
  res.json(await respondToSwapRequest(requestId, decision, { token }));
});
