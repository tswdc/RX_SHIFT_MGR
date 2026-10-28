import { acceptTermsSchema, TERMS_VERSION } from '@rx/shared';
import { Router } from 'express';
import { badRequest } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { parseInput } from '../../lib/validation';
import { currentUser } from '../../middleware/requireRole';

export const authRouter = Router();

/** The signed-in user's profile and role; the SPA calls this right after login. */
authRouter.get('/me', (req, res) => {
  const { termsVersion, ...user } = currentUser(req);
  res.json({ ...user, termsAccepted: termsVersion === TERMS_VERSION });
});

/** Records that the user accepted the current Terms of Use and Privacy Notice. */
authRouter.post('/accept-terms', async (req, res) => {
  const user = currentUser(req);
  const { version } = parseInput(acceptTermsSchema, req.body);
  if (version !== TERMS_VERSION) {
    throw badRequest('These terms have been updated. Reload the page and review them again.');
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { termsVersion: TERMS_VERSION, termsAcceptedAt: new Date() },
  });
  res.status(204).end();
});
