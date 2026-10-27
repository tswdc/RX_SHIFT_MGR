import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setMailAuthAdapter } from '../../emails/msalMail.adapter';
import { setTokenVault } from '../../emails/tokenVault.service';
import { prisma } from '../../lib/prisma';
import { api, createUser, resetDatabase, type TestUser } from '../../test/helpers';
import { fakeEntra } from '../../test/mailFakes';
import { openState, sealState } from './mailConsent.routes';

let alice: TestUser;
let mallory: TestUser;
let entra: ReturnType<typeof fakeEntra>;

beforeEach(async () => {
  await resetDatabase();
  alice = await createUser('PHARMACY', { fullName: 'Alice' });
  mallory = await createUser('PHARMACY', { fullName: 'Mallory' });
  // Authorization code "code-for-<oid>" signs in as that Entra account.
  entra = fakeEntra((code) => code.replace('code-for-', ''));
  setMailAuthAdapter(entra.adapter);
  setTokenVault(undefined);
});

afterEach(() => setMailAuthAdapter(undefined));

/** POST /start as `who`; returns the state and the nonce cookie. */
async function start(who: TestUser, body: Record<string, unknown> = {}) {
  const res = await api().post('/api/mail-consent/start').set('Authorization', who.auth).send(body);
  expect(res.status).toBe(200);
  const url = new URL(res.body.authorizeUrl as string);
  const state = url.searchParams.get('state') ?? '';
  const prompt = url.searchParams.get('prompt');
  const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? [])[0] ?? '';
  return { state, prompt, cookie: cookie.split(';')[0] ?? '', setCookie: cookie };
}

const callback = (query: Record<string, string>, cookie?: string) => {
  const req = api().get('/api/mail-consent/callback').query(query);
  return cookie ? req.set('Cookie', cookie) : req;
};

const outcome = (location: string | undefined) =>
  new URL(location ?? 'http://x').searchParams.get('mailConsent');

describe('mailbox consent', () => {
  it('reports the connection status', async () => {
    const res = await api().get('/api/mail-consent').set('Authorization', alice.auth);
    expect(res.body).toEqual({
      enabled: true,
      systemSender: false,
      connected: false,
      reconnectRequired: false,
      lastRefreshedAt: null,
    });
  });

  it('connects the signed-in user and stores their token encrypted', async () => {
    const { state, cookie, setCookie } = await start(alice);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(state).not.toContain(alice.id); // the state is opaque

    const res = await callback({ code: `code-for-${alice.oid}`, state }, cookie);
    expect(res.status).toBe(303);
    expect(res.headers.location).toMatch(/^https:\/\/rx\.example\.test\/my-shifts\?/);
    expect(outcome(res.headers.location)).toBe('connected');

    const token = await prisma.userOAuthToken.findUniqueOrThrow({ where: { userId: alice.id } });
    expect(token.encryptedRefreshToken).not.toContain('refresh-');
    const status = await api().get('/api/mail-consent').set('Authorization', alice.auth);
    expect(status.body).toMatchObject({ connected: true, reconnectRequired: false });
  });

  it('refuses a consent completed with a different Microsoft account', async () => {
    const { state, cookie } = await start(mallory);
    const res = await callback({ code: `code-for-${alice.oid}`, state }, cookie);
    expect(outcome(res.headers.location)).toBe('mismatch');
    expect(await prisma.userOAuthToken.count()).toBe(0);
  });

  it('refuses a state without its cookie (a link replayed in another browser)', async () => {
    const { state } = await start(alice);
    const res = await callback({ code: `code-for-${alice.oid}`, state });
    expect(outcome(res.headers.location)).toBe('error');
    expect(await prisma.userOAuthToken.count()).toBe(0);
  });

  it('refuses a forged or expired state', async () => {
    const { cookie } = await start(alice);
    const nonce = cookie.split('=')[1] ?? '';
    const forged = await callback({ code: `code-for-${alice.oid}`, state: 'aa.bb.cc' }, cookie);
    expect(outcome(forged.headers.location)).toBe('error');

    const expired = sealState({
      userId: alice.id,
      nonce,
      verifier: 'v'.repeat(43),
      expiresAt: Date.now() - 1,
    });
    const late = await callback({ code: `code-for-${alice.oid}`, state: expired }, cookie);
    expect(outcome(late.headers.location)).toBe('error');
    expect(await prisma.userOAuthToken.count()).toBe(0);
  });

  it('reports a declined consent', async () => {
    const { state, cookie } = await start(alice);
    const res = await callback({ error: 'access_denied', state }, cookie);
    expect(outcome(res.headers.location)).toBe('denied');
  });

  it('seals the state so it cannot be read or altered', () => {
    const sealed = sealState({
      userId: alice.id,
      nonce: 'n',
      verifier: 'v'.repeat(43),
      expiresAt: 1,
    });
    expect(openState(sealed)).toMatchObject({ userId: alice.id });
    const [iv, tag, data] = sealed.split('.');
    expect(openState(`${iv}.${tag}.${data?.slice(1)}A`)).toBeNull();
  });

  describe('automatic connect after sign-in', () => {
    it('asks Microsoft for no UI on a silent start and returns to the page', async () => {
      const { state, prompt, cookie } = await start(alice, { silent: true, returnTo: '/schedule' });
      expect(prompt).toBe('none');
      const res = await callback({ code: `code-for-${alice.oid}`, state }, cookie);
      expect(res.headers.location).toMatch(/^https:\/\/rx\.example\.test\/schedule\?/);
      expect(outcome(res.headers.location)).toBe('connected');
    });

    it('reports interaction_required when Microsoft needs the user', async () => {
      const { state, cookie } = await start(alice, { silent: true, returnTo: '/schedule' });
      for (const error of ['interaction_required', 'consent_required', 'login_required']) {
        const res = await callback({ error, state }, cookie);
        expect(res.headers.location).toContain('/schedule?');
        expect(outcome(res.headers.location)).toBe('interaction_required');
      }
      expect(await prisma.userOAuthToken.count()).toBe(0);
    });

    it('shows the consent screen (no prompt) on a normal start', async () => {
      const { prompt } = await start(alice);
      expect(prompt).toBeNull();
    });

    it('only returns to app paths', async () => {
      for (const returnTo of ['https://evil.test/x', '//evil.test', '/a?b=c']) {
        const res = await api()
          .post('/api/mail-consent/start')
          .set('Authorization', alice.auth)
          .send({ returnTo });
        expect(res.status).toBe(400);
      }
    });
  });

  it('disconnects', async () => {
    const { state, cookie } = await start(alice);
    await callback({ code: `code-for-${alice.oid}`, state }, cookie);
    const res = await api().delete('/api/mail-consent').set('Authorization', alice.auth);
    expect(res.status).toBe(204);
    expect(await prisma.userOAuthToken.count()).toBe(0);
  });

  it('requires sign-in for status and start', async () => {
    expect((await api().get('/api/mail-consent')).status).toBe(401);
    expect((await api().post('/api/mail-consent/start')).status).toBe(401);
  });
});
