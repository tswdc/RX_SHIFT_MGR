import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { unauthorized } from '../../lib/errors';

/** Identity claims taken from a verified Entra ID access token. */
export interface VerifiedIdentity {
  /** Entra object ID (`oid`), stable per user within the tenant. */
  objectId: string;
  /** Best available email/UPN, lower-cased. */
  email: string | undefined;
  name: string | undefined;
}

export type TokenVerifier = (accessToken: string) => Promise<VerifiedIdentity>;

export interface EntraVerifierOptions {
  tenantId: string;
  /** Accepted `aud` values: the App ID URI (v1 tokens) and the client ID (v2 tokens). */
  audiences: string[];
  /** Delegated scope the SPA must request, e.g. `access_as_user`. */
  requiredScope: string;
  /** Override the signing keys (tests); defaults to the tenant's published JWKS. */
  keys?: JWTVerifyGetKey;
}

/**
 * Verifies access tokens issued by the organization's single Entra ID tenant
 * for this API: signature (tenant JWKS), issuer, tenant, audience, lifetime and
 * the delegated scope. Tokens from any other tenant are rejected.
 */
export function createEntraTokenVerifier(options: EntraVerifierOptions): TokenVerifier {
  const { tenantId, audiences, requiredScope } = options;
  const keys =
    options.keys ??
    createRemoteJWKSet(
      new URL(`https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`),
      {
        cooldownDuration: 30_000,
        cacheMaxAge: 12 * 60 * 60 * 1000,
      },
    );

  // v2.0 endpoint tokens and v1.0 tokens (accessTokenAcceptedVersion unset) use different issuers.
  const issuers = [
    `https://login.microsoftonline.com/${tenantId}/v2.0`,
    `https://sts.windows.net/${tenantId}/`,
  ];

  return async (accessToken) => {
    let payload;
    try {
      ({ payload } = await jwtVerify(accessToken, keys, {
        issuer: issuers,
        audience: audiences,
        algorithms: ['RS256'],
        clockTolerance: 60,
      }));
    } catch (error) {
      if (error instanceof joseErrors.JWTExpired) throw unauthorized('Access token has expired');
      throw unauthorized('Access token is invalid');
    }

    if (payload.tid !== tenantId) throw unauthorized('Access token was issued for another tenant');

    const scopes = typeof payload.scp === 'string' ? payload.scp.split(' ') : [];
    if (!scopes.includes(requiredScope)) {
      throw unauthorized(`Access token is missing the "${requiredScope}" scope`);
    }

    const objectId = payload.oid;
    if (typeof objectId !== 'string' || objectId.length === 0) {
      throw unauthorized('Access token has no object id');
    }

    const emailClaim = [payload.preferred_username, payload.email, payload.upn].find(
      (value): value is string => typeof value === 'string' && value.includes('@'),
    );

    return {
      objectId,
      email: emailClaim?.trim().toLowerCase(),
      name: typeof payload.name === 'string' ? payload.name.trim() : undefined,
    };
  };
}
