import { Router } from 'express';
import multer from 'multer';
import {
  createPersonnelSchema,
  emailSchema,
  importPersonnelQuerySchema,
  listPersonnelQuerySchema,
  updatePersonnelSchema,
} from '@rx/shared';
import { z } from 'zod';
import { AppError, badRequest } from '../../lib/errors';
import { findDirectoryUser, isGraphConfigured } from '../../lib/msal';
import { parseInput, uuidParamSchema } from '../../lib/validation';
import { currentUser, requireAdmin } from '../../middleware/requireRole';
import { IMPORT_TEMPLATE_CSV, importPersonnel } from './personnel.import';
import {
  createPersonnel,
  deletePersonnel,
  getPersonnel,
  listCoworkers,
  listPersonnel,
  updatePersonnel,
} from './personnel.service';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
});

export const personnelRouter = Router();

/** Any signed-in user: active co-workers for schedules, filters and swap targets. */
personnelRouter.get('/coworkers', async (_req, res) => {
  res.json(await listCoworkers());
});

personnelRouter.use(requireAdmin);

personnelRouter.get('/', async (req, res) => {
  res.json(await listPersonnel(parseInput(listPersonnelQuerySchema, req.query)));
});

personnelRouter.get('/import/template', (_req, res) => {
  res.type('text/csv').attachment('personnel-import-template.csv').send(IMPORT_TEMPLATE_CSV);
});

/** multipart/form-data with a `file` field (.csv, .xlsx or .xls). `?dryRun=true` validates only. */
personnelRouter.post('/import', upload.single('file'), async (req, res) => {
  const { dryRun } = parseInput(importPersonnelQuerySchema, req.query);
  if (!req.file) throw badRequest('Attach the personnel file in a form field named "file"');
  res.json(
    await importPersonnel(currentUser(req).id, req.file.buffer, req.file.originalname, dryRun),
  );
});

/** Check that an email belongs to an account in the tenant (needs Graph User.Read.All). */
personnelRouter.get('/directory-lookup', async (req, res) => {
  const { email } = parseInput(z.object({ email: emailSchema }), req.query);
  if (!isGraphConfigured()) {
    throw new AppError(
      501,
      'GRAPH_NOT_CONFIGURED',
      'Directory lookup needs AZURE_AD_API_CLIENT_SECRET',
    );
  }
  const user = await findDirectoryUser(email);
  res.json(user ? { found: true, ...user } : { found: false });
});

personnelRouter.post('/', async (req, res) => {
  const data = parseInput(createPersonnelSchema, req.body);
  res.status(201).json(await createPersonnel(data));
});

personnelRouter.get('/:id', async (req, res) => {
  const { id } = parseInput(uuidParamSchema, req.params);
  res.json(await getPersonnel(id));
});

personnelRouter.patch('/:id', async (req, res) => {
  const { id } = parseInput(uuidParamSchema, req.params);
  const changes = parseInput(updatePersonnelSchema, req.body);
  res.json(await updatePersonnel(currentUser(req).id, id, changes));
});

personnelRouter.delete('/:id', async (req, res) => {
  const { id } = parseInput(uuidParamSchema, req.params);
  res.json({ deleted: true, ...(await deletePersonnel(currentUser(req).id, id)) });
});
