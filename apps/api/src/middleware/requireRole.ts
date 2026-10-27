import type { Request, RequestHandler } from 'express';
import type { Role } from '@rx/shared';
import { forbidden, unauthorized } from '../lib/errors';

/** Allow the request only when the authenticated user has one of the given roles. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) throw unauthorized();
    if (!roles.includes(req.user.role)) throw forbidden();
    next();
  };
}

export const requireAdmin = requireRole('ADMIN');

/** The authenticated user; only valid on routes behind `authenticate`. */
export function currentUser(req: Request): Express.AuthenticatedUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
