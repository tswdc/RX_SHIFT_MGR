import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { MailConnectionDto, MailConsentOutcome, MailConsentStartDto } from '@rx/shared';
import { Router, type CookieOptions, type Response } from 'express';
import { z } from 'zod';
import { canConnectMailbox, env } from '../../config/env';
import { getMailAuthAdapter, DelegatedGrantError } from '../../emails/msalMail.adapter';
import { getTokenVault } from '../../emails/tokenVault.service';
import { getTokenCipher, SecretDecryptionError } from '../../lib/crypto.service';
import { conflict } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';
import { parseInput } from '../../lib/validation';
import { currentUser } from '../../middleware/requireRole';

/**
 * Connecting a pharmacist's mailbox for delegated Graph mail
 * (offline_access Mail.Send User.Read) with the authorization-code + PKCE flow
 * on the API's confidential client. The refresh token goes straight into the
 * encrypted vault; the browser never sees it.
 *
 * The `state` parameter is an AES-GCM envelope of {user, nonce, PKCE verifier,
 * expiry}, so it can't be read or forged. It must come back with the matching
 * nonce cookie set by /start (blocks replaying someone else's link), and the
 * account that consents must be the signed-in user (blocks attaching another
 * person's mailbox).
 */

const COOKIE = 'rx_mail_consent';
const STATE_CONTEXT = 'mail-consent-state';
const STATE_TTL_MS = 10 * 60_000;
/** A same-origin app path: no scheme, host, query or `//`. */
const RETURN_TO = /^\/(?!\/)[A-Za-z0-9\-_/]*$/;

const startSchema = z.object({
  /** Try without any Microsoft UI (automatic connect after sign-in). */
  silent: z.boolean().default(false),
  returnTo: z.string().regex(RETURN_TO).default('/my-shifts'),
});

const stateSchema = z.object({
  userId: z.uuid(),
  nonce: z.string().min(1),
  verifier: z.string().min(43),
  expiresAt: z.number().int(),
  /** App path to return to afterwards. */
  returnTo: z.string().regex(RETURN_TO).default('/my-shifts'),
});
type ConsentState = z.infer<typeof stateSchema>;

const cookieOptions = (): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: env.APP_BASE_URL.startsWith('https:'),
  path: '/api/mail-consent',
});

export function sealState(state: z.input<typeof stateSchema>): string {
  const { iv, authTag, ciphertext } = getTokenCipher().encrypt(
    JSON.stringify(state),
    STATE_CONTEXT,
  );
  return `${iv}.${authTag}.${ciphertext}`;
}

export function openState(value: string): ConsentState | null {
  const [iv, authTag, ciphertext] = value.split('.');
  if (!iv || !authTag || !ciphertext) return null;
  try {
    const parsed = stateSchema.safeParse(
      JSON.parse(getTokenCipher().decrypt({ iv, authTag, ciphertext }, STATE_CONTEXT)),
    );
    return parsed.success ? parsed.data : null;
  } catch (err) {
    if (err instanceof SecretDecryptionError || err instanceof SyntaxError) return null;
    throw err;
  }
}

const sameNonce = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

// ---------------------------------------------------------------------------
// Signed-in routes (/api/mail-consent)
// ---------------------------------------------------------------------------

export const mailConsentRouter = Router();

mailConsentRouter.get('/', async (req, res) => {
  const user = currentUser(req);
  const connection = await getTokenVault().connection(user.id);
  const body: MailConnectionDto = {
    enabled: canConnectMailbox(user.role),
    systemSender: env.EMAIL_TRANSPORT === 'graph_admin' && user.role === 'ADMIN',
    connected: connection.connected,
    reconnectRequired: connection.reconnectRequired,
    lastRefreshedAt: connection.lastRefreshedAt?.toISOString() ?? null,
  };
  res.json(body);
});

mailConsentRouter.post('/start', async (req, res) => {
  const user = currentUser(req);
  if (!canConnectMailbox(user.role)) {
    throw conflict('Sending email from your own mailbox is not turned on for this pharmacy');
  }
  const { silent, returnTo } = parseInput(startSchema, req.body ?? {});
  const adapter = getMailAuthAdapter();
  const { verifier, challenge } = await adapter.createPkcePair();
  const nonce = randomBytes(32).toString('base64url');
  const state = sealState({
    userId: user.id,
    nonce,
    verifier,
    expiresAt: Date.now() + STATE_TTL_MS,
    returnTo,
  });
  res.cookie(COOKIE, nonce, { ...cookieOptions(), maxAge: STATE_TTL_MS });
  const body: MailConsentStartDto = {
    authorizeUrl: await adapter.buildConsentUrl({
      state,
      codeChallenge: challenge,
      loginHint: user.email,
      ...(silent && { prompt: 'none' as const }),
    }),
  };
  res.json(body);
});

/** Stop sending as me: forget the stored token. */
mailConsentRouter.delete('/', async (req, res) => {
  await getTokenVault().disconnect(currentUser(req).id);
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Entra ID redirect target (GET /api/mail-consent/callback), no bearer token:
// mounted ahead of the authenticated router, the nonce cookie still reaches it
// ---------------------------------------------------------------------------

export const publicMailConsentRouter = Router();

const callbackSchema = z.object({
  code: z.string().min(1).optional(),
  state: z.string().min(1).max(4096).optional(),
  error: z.string().optional(),
});

/** Entra ID errors meaning "this needs the user": sign-in or consent screen. */
const NEEDS_INTERACTION = new Set(['interaction_required', 'login_required', 'consent_required']);

function finish(res: Response, outcome: MailConsentOutcome, returnTo = '/my-shifts'): void {
  res.clearCookie(COOKIE, cookieOptions());
  const target = new URL(returnTo, env.APP_BASE_URL);
  target.searchParams.set('mailConsent', outcome);
  res.redirect(303, target.toString());
}

publicMailConsentRouter.get('/', async (req, res) => {
  const query = callbackSchema.safeParse(req.query);
  if (!query.success) return finish(res, 'error');
  const { code, state: rawState, error } = query.data;
  const state = rawState ? openState(rawState) : null;
  // An unverified state may still pick the return page: it is a validated app path.
  const back = (outcome: MailConsentOutcome) => finish(res, outcome, state?.returnTo);

  if (error) {
    if (error === 'access_denied') return back('denied');
    return back(NEEDS_INTERACTION.has(error) ? 'interaction_required' : 'error');
  }
  if (!code || !state) return back('error');

  const cookie = (req.cookies as Record<string, string | undefined>)[COOKIE];
  if (state.expiresAt < Date.now() || !cookie || !sameNonce(cookie, state.nonce)) {
    logger.warn('Mail consent callback with an expired or unbound state');
    return back('error');
  }

  const user = await prisma.user.findUnique({
    where: { id: state.userId },
    select: { id: true, isActive: true, azureAdObjectId: true },
  });
  if (!user?.isActive || !user.azureAdObjectId) return back('error');

  try {
    const grant = await getMailAuthAdapter().redeemAuthorizationCode({
      code,
      codeVerifier: state.verifier,
    });
    if (grant.objectId !== user.azureAdObjectId) {
      logger.warn({ userId: user.id }, 'Mail consent completed by a different Microsoft account');
      return back('mismatch');
    }
    await getTokenVault().store(user.id, grant);
    logger.info({ userId: user.id, scope: grant.scope }, 'Delegated mail connected');
    return back('connected');
  } catch (err) {
    if (!(err instanceof DelegatedGrantError)) throw err;
    logger.warn(
      { userId: user.id, code: err.code, err: err.message },
      'Mail consent code exchange failed',
    );
    return back('error');
  }
});
