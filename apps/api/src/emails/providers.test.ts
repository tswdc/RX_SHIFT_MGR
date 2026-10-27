import { describe, expect, it } from 'vitest';
import {
  createGraphAppProvider,
  createGraphDelegatedProvider,
  graphReceipt,
  smtpError,
  type GraphPost,
  type GraphResponse,
} from './providers';
import { ProviderError } from './retry';

function response(status: number, headers: Record<string, string> = {}, body = ''): GraphResponse {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    headers: { get: (name) => lower[name.toLowerCase()] ?? null },
    text: async () => body,
  };
}

const mail = {
  to: 'bob@pharmacy.test',
  subject: 'Shift swap request from Alice',
  html: '<p>Hi</p>',
  text: 'Hi',
};

describe('graphReceipt', () => {
  it('returns the request-id of an accepted (202) sendMail', async () => {
    expect(await graphReceipt(response(202, { 'request-id': 'req-1' }))).toEqual({
      messageId: 'req-1',
    });
  });

  it('marks 429 retryable with the Retry-After delay', async () => {
    const error = await graphReceipt(
      response(
        429,
        { 'Retry-After': '3' },
        '{"error":{"code":"ApplicationThrottled","message":"slow down"}}',
      ),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).options).toMatchObject({
      retryable: true,
      retryAfterMs: 3000,
      status: 429,
    });
    expect((error as ProviderError).message).toContain('ApplicationThrottled');
  });

  it('marks 5xx retryable and 401/403 as credential failures', async () => {
    const server = (await graphReceipt(response(503)).catch((e: unknown) => e)) as ProviderError;
    expect(server.options.retryable).toBe(true);
    const denied = (await graphReceipt(response(403)).catch((e: unknown) => e)) as ProviderError;
    expect(denied.options).toMatchObject({ retryable: false, authFailure: true });
    const bad = (await graphReceipt(response(400)).catch((e: unknown) => e)) as ProviderError;
    expect(bad.options).toMatchObject({ retryable: false });
    expect(bad.options.authFailure).toBe(false);
  });
});

describe('Graph providers', () => {
  it('sends delegated mail to /me/sendMail without a Sent Items copy of the action link', async () => {
    const calls: { path: string; token: string; body: unknown }[] = [];
    const post: GraphPost = async (path, token, body) => {
      calls.push({ path, token, body });
      return response(202, { 'request-id': 'r' });
    };
    await createGraphDelegatedProvider(post).send(mail, 'user-token');
    expect(calls[0]).toMatchObject({
      path: '/me/sendMail',
      token: 'user-token',
      body: {
        saveToSentItems: false,
        message: {
          subject: mail.subject,
          body: { contentType: 'HTML', content: mail.html },
          toRecipients: [{ emailAddress: { address: mail.to } }],
        },
      },
    });
  });

  it('sends app-only mail from the operations mailbox with Reply-To', async () => {
    const calls: { path: string; token: string; body: unknown }[] = [];
    const post: GraphPost = async (path, token, body) => {
      calls.push({ path, token, body });
      return response(202);
    };
    const provider = createGraphAppProvider('ops@pharmacy.test', {
      post,
      token: async () => 'app-token',
    });
    await provider.send({ ...mail, replyTo: { name: 'Alice', address: 'alice@pharmacy.test' } });
    expect(calls[0]).toMatchObject({
      path: '/users/ops%40pharmacy.test/sendMail',
      token: 'app-token',
      body: {
        saveToSentItems: false,
        message: { replyTo: [{ emailAddress: { address: 'alice@pharmacy.test', name: 'Alice' } }] },
      },
    });
  });

  it('treats an app token failure as retryable', async () => {
    const provider = createGraphAppProvider('ops@pharmacy.test', {
      post: async () => response(202),
      token: async () => {
        throw new Error('AADSTS7000215: Invalid client secret');
      },
    });
    const error = (await provider.send(mail).catch((e: unknown) => e)) as ProviderError;
    expect(error.options.retryable).toBe(true);
  });
});

describe('smtpError', () => {
  it('retries 4xx replies and connection errors but not 5xx', () => {
    expect(smtpError({ responseCode: 421, message: 'try later' }).options.retryable).toBe(true);
    expect(smtpError({ code: 'ETIMEDOUT', message: 'timeout' }).options.retryable).toBe(true);
    expect(smtpError({ responseCode: 550, message: 'no such user' }).options.retryable).toBe(false);
    expect(smtpError({ code: 'EAUTH', responseCode: 535 }).options).toMatchObject({
      retryable: false,
      authFailure: true,
    });
  });
});
