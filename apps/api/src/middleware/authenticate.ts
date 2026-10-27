import type { RequestHandler } from 'express';
import { unauthorized } from '../lib/errors';
import type { TokenVerifier } from '../modules/auth/tokenVerifier';
import { resolveUser, type ResolveOptions } from '../modules/auth/userResolver';

/**
 * Requires `Authorization: Bearer <Entra access token>`, verifies it and
 * attaches the matching active local user as `req.user`.
 */
export function authenticate(verifyToken: TokenVerifier, options: ResolveOptions): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    const match = header?.match(/^Bearer\s+(\S+)$/i);
    if (!match?.[1]) throw unauthorized();

    const identity = await verifyToken(match[1]);
    req.user = await resolveUser(identity, options);
    next();
  };
}
