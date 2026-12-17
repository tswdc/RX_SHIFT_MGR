import { TERMS_VERSION } from '@rx/shared';
import type { RequestHandler } from 'express';
import { AppError, unauthorized } from '../lib/errors';

/** Refuses everything behind it until the user has accepted the current terms. */
export const requireTerms: RequestHandler = (req, _res, next) => {
  if (!req.user) throw unauthorized();
  if (req.user.termsVersion !== TERMS_VERSION) {
    throw new AppError(
      403,
      'TERMS_NOT_ACCEPTED',
      'Accept the Terms of Use and Privacy Notice to continue.',
    );
  }
  next();
};
