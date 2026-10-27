import {
  AuthError,
  ConfidentialClientApplication,
  CryptoProvider,
  type AuthenticationResult,
} from '@azure/msal-node';
import { azureAdAuthority, env, mailConsentRedirectUri } from '../config/env';

/** Delegated Graph scopes a pharmacist grants so the app can send mail as them. */
export const DELEGATED_MAIL_SCOPES = [
  'https://graph.microsoft.com/Mail.Send',
  'https://graph.microsoft.com/User.Read',
];
/** As recorded in UserOAuthToken.scope when Entra ID does not echo the grant. */
export const DELEGATED_MAIL_SCOPE_STRING = 'offline_access Mail.Send User.Read';

export interface DelegatedGrant {
  accessToken: string;
  /** The refresh token to store. Entra ID rotates it on most redemptions. */
  refreshToken: string;
  /** Space-separated granted scopes. */
  scope: string;
  /** Entra ID object id (`oid`) of the account that consented. */
  objectId: string;
  expiresOn: Date | null;
}

/**
 * A token request Entra ID refused. `revoked` is true for `invalid_grant`
 * (password reset, consent withdrawn, token expired or revoked, e.g.
 * AADSTS700082 / AADSTS700084): the stored refresh token will never work again
 * and the user must consent once more. Anything else (network, throttling,
 * 5xx) is transient.
 */
export class DelegatedGrantError extends Error {
  constructor(
    readonly revoked: boolean,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DelegatedGrantError';
  }
}

export interface MailAuthAdapter {
  createPkcePair(): Promise<{ verifier: string; challenge: string }>;
  buildConsentUrl(args: {
    state: string;
    codeChallenge: string;
    loginHint?: string;
    /** `none`: no Microsoft UI at all; fails with interaction_required if consent or sign-in is needed. */
    prompt?: 'none';
  }): Promise<string>;
  redeemAuthorizationCode(args: { code: string; codeVerifier: string }): Promise<DelegatedGrant>;
  redeemRefreshToken(refreshToken: string): Promise<DelegatedGrant>;
}

/** AADSTS codes that mean the refresh token is permanently unusable. */
const REVOKED_AADSTS = /AADSTS(700082|700084|50173|50076|50079|65001|70000|70008)\b/;

function toGrantError(err: unknown): DelegatedGrantError {
  if (err instanceof AuthError) {
    const text = `${err.errorCode} ${err.errorMessage}`;
    const aadsts = /AADSTS\d+/.exec(text)?.[0];
    const revoked =
      err.errorCode === 'invalid_grant' ||
      err.errorCode === 'interaction_required' ||
      err.errorCode === 'consent_required' ||
      REVOKED_AADSTS.test(text);
    return new DelegatedGrantError(
      revoked,
      aadsts ?? err.errorCode,
      // First line only: the rest is trace/correlation detail.
      `${err.errorCode}: ${err.errorMessage.split(/\r?\n/)[0] ?? ''}`.slice(0, 500),
    );
  }
  return new DelegatedGrantError(
    false,
    'network_error',
    err instanceof Error ? err.message : 'Token request failed',
  );
}

/**
 * A fresh client per call: MSAL's in-memory cache then only ever holds this
 * one user's tokens, which are read back out and dropped with the client.
 * Nothing is cached across users or persisted by MSAL itself.
 */
function newClient(): ConfidentialClientApplication {
  return new ConfidentialClientApplication({
    auth: {
      clientId: env.AZURE_AD_API_CLIENT_ID,
      authority: azureAdAuthority,
      clientSecret: env.AZURE_AD_API_CLIENT_SECRET,
    },
  });
}

/** msal-node keeps the refresh token in its cache; this reads it back out. */
async function extractGrant(
  client: ConfidentialClientApplication,
  result: AuthenticationResult | null,
  previousRefreshToken?: string,
): Promise<DelegatedGrant> {
  if (!result?.accessToken) {
    throw new DelegatedGrantError(false, 'empty_response', 'Entra ID returned no access token');
  }
  const cache = JSON.parse(client.getTokenCache().serialize()) as {
    RefreshToken?: Record<string, { secret?: string }>;
  };
  const refreshToken =
    Object.values(cache.RefreshToken ?? {}).find((entry) => entry.secret)?.secret ??
    previousRefreshToken;
  if (!refreshToken) {
    throw new DelegatedGrantError(
      false,
      'no_refresh_token',
      'Entra ID returned no refresh token; offline_access was not granted',
    );
  }
  const claims = result.idTokenClaims as { oid?: string } | undefined;
  const objectId = claims?.oid ?? result.uniqueId;
  return {
    accessToken: result.accessToken,
    refreshToken,
    scope: result.scopes.length
      ? [
          'offline_access',
          ...result.scopes.map((s) => s.replace(/^https:\/\/graph\.microsoft\.com\//, '')),
        ]
          .filter((s, i, all) => all.indexOf(s) === i)
          .join(' ')
      : DELEGATED_MAIL_SCOPE_STRING,
    objectId,
    expiresOn: result.expiresOn,
  };
}

export function createMsalMailAdapter(): MailAuthAdapter {
  const crypto = new CryptoProvider();
  return {
    async createPkcePair() {
      return crypto.generatePkceCodes();
    },

    async buildConsentUrl({ state, codeChallenge, loginHint, prompt }) {
      return newClient().getAuthCodeUrl({
        scopes: ['offline_access', ...DELEGATED_MAIL_SCOPES],
        redirectUri: mailConsentRedirectUri,
        state,
        codeChallenge,
        codeChallengeMethod: 'S256',
        responseMode: 'query',
        // Without a prompt, Entra ID reuses the browser's existing sign-in for
        // loginHint and only shows a consent screen if consent is missing.
        ...(prompt && { prompt }),
        ...(loginHint && { loginHint }),
      });
    },

    async redeemAuthorizationCode({ code, codeVerifier }) {
      const client = newClient();
      try {
        const result = await client.acquireTokenByCode({
          code,
          codeVerifier,
          redirectUri: mailConsentRedirectUri,
          scopes: DELEGATED_MAIL_SCOPES,
        });
        return await extractGrant(client, result);
      } catch (err) {
        throw err instanceof DelegatedGrantError ? err : toGrantError(err);
      }
    },

    async redeemRefreshToken(refreshToken) {
      const client = newClient();
      try {
        const result = await client.acquireTokenByRefreshToken({
          refreshToken,
          scopes: DELEGATED_MAIL_SCOPES,
          forceCache: true,
        });
        return await extractGrant(client, result, refreshToken);
      } catch (err) {
        throw err instanceof DelegatedGrantError ? err : toGrantError(err);
      }
    },
  };
}

let adapter: MailAuthAdapter | undefined;

export function getMailAuthAdapter(): MailAuthAdapter {
  adapter ??= createMsalMailAdapter();
  return adapter;
}

/** Tests replace Entra ID with a fake (undefined restores the real adapter). */
export function setMailAuthAdapter(next: MailAuthAdapter | undefined): void {
  adapter = next;
}
