import type { RequestHandler } from 'express';
import { unauthorized } from '../lib/errors';
import type { ProfileFetcher } from '../modules/auth/directoryProfile';
import type { TokenVerifier } from '../modules/auth/tokenVerifier';
import { resolveUser, type ResolveOptions } from '../modules/auth/userResolver';

export interface ProfileGateOptions {
  fetchProfile: ProfileFetcher;
  allowedPattern: RegExp | undefined;
  refreshMs: number;
}

/**
 * Requires `Authorization: Bearer <Entra access token>`, verifies it and
 * attaches the matching active local user as `req.user`. With `profileGate`,
 * the user's Graph profile is read at first sign-in (then periodically) and
 * only allowed departments get through.
 */
export function authenticate(
  verifyToken: TokenVerifier,
  options: Pick<ResolveOptions, 'autoProvision'> & { profileGate?: ProfileGateOptions | undefined },
): RequestHandler {
  const { profileGate, autoProvision } = options;
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    const match = header?.match(/^Bearer\s+(\S+)$/i);
    if (!match?.[1]) throw unauthorized();
    const accessToken = match[1];

    const identity = await verifyToken(accessToken);
    req.user = await resolveUser(identity, {
      autoProvision,
      profileGate: profileGate?.allowedPattern
        ? {
            allowedPattern: profileGate.allowedPattern,
            refreshMs: profileGate.refreshMs,
            load: () => profileGate.fetchProfile(accessToken),
          }
        : undefined,
    });
    next();
  };
}
