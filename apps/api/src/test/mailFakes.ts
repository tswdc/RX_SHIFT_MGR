import type { DelegatedGrant, MailAuthAdapter } from '../emails/msalMail.adapter';
import { DelegatedGrantError } from '../emails/msalMail.adapter';
import type { DelegatedMailProvider, OutgoingMail, SystemMailProvider } from '../emails/providers';
import { ProviderError } from '../emails/retry';

/**
 * An in-memory Entra ID: every refresh-token redemption rotates the token, and
 * `revoke(token)` makes later redemptions fail with invalid_grant.
 */
export function fakeEntra(objectIdFor: (code: string) => string = () => 'unknown') {
  const revoked = new Set<string>();
  let serial = 0;
  const redeemed: string[] = [];
  let transientFailures = 0;

  const grant = (objectId: string): DelegatedGrant => {
    serial += 1;
    return {
      accessToken: `access-${serial}`,
      refreshToken: `refresh-${serial}`,
      scope: 'offline_access Mail.Send User.Read',
      objectId,
      expiresOn: new Date(Date.now() + 3_600_000),
    };
  };

  const adapter: MailAuthAdapter = {
    async createPkcePair() {
      return { verifier: 'v'.repeat(43), challenge: 'challenge' };
    },
    async buildConsentUrl({ state, codeChallenge, prompt }) {
      const url = new URL('https://login.example.test/authorize');
      url.searchParams.set('state', state);
      if (prompt) url.searchParams.set('prompt', prompt);
      url.searchParams.set('code_challenge', codeChallenge);
      return url.toString();
    },
    async redeemAuthorizationCode({ code }) {
      return grant(objectIdFor(code));
    },
    async redeemRefreshToken(refreshToken) {
      redeemed.push(refreshToken);
      if (transientFailures > 0) {
        transientFailures -= 1;
        throw new DelegatedGrantError(false, 'network_error', 'connect ETIMEDOUT');
      }
      if (revoked.has(refreshToken)) {
        throw new DelegatedGrantError(
          true,
          'AADSTS700082',
          'invalid_grant: AADSTS700082: The refresh token has expired due to inactivity.',
        );
      }
      return grant('');
    },
  };

  return {
    adapter,
    redeemed,
    revoke: (token: string) => revoked.add(token),
    failNext: (times = 1) => {
      transientFailures = times;
    },
  };
}

export interface RecordedMail extends OutgoingMail {
  accessToken?: string;
}

/** A provider that records mail and plays back scripted failures first. */
export function scriptedProvider<
  K extends 'GRAPH_API_DELEGATED' | 'GRAPH_API_APP' | 'SMTP_FALLBACK',
>(kind: K, failures: ProviderError[] = []) {
  const sent: RecordedMail[] = [];
  const queue = [...failures];
  let calls = 0;
  const send = async (mail: OutgoingMail, accessToken?: string) => {
    calls += 1;
    const failure = queue.shift();
    if (failure) throw failure;
    sent.push({ ...mail, accessToken });
    return { messageId: `${kind}-${sent.length}` };
  };
  return {
    sent,
    get calls() {
      return calls;
    },
    provider: { kind, send } as K extends 'GRAPH_API_DELEGATED'
      ? DelegatedMailProvider
      : SystemMailProvider,
  };
}

export const throttled = (retryAfterMs?: number) =>
  new ProviderError('HTTP 429 TooManyRequests', { retryable: true, status: 429, retryAfterMs });
export const permanent = (message = 'HTTP 400 ErrorInvalidRecipients') =>
  new ProviderError(message, { retryable: false, status: 400 });
export const forbiddenMailbox = () =>
  new ProviderError('HTTP 403 ErrorAccessDenied', {
    retryable: false,
    status: 403,
    authFailure: true,
  });
