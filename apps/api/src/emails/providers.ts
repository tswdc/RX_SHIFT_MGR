import {
  AuthenticationHandler,
  Client,
  HTTPMessageHandler,
  ResponseType,
} from '@microsoft/microsoft-graph-client';
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { getGraphAppToken } from '../lib/msal';
import type { EmailProvider } from '../generated/prisma/client';
import { parseRetryAfter, ProviderError } from './retry';

/** A fully rendered message, as handed to a provider. */
export interface OutgoingMail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** RFC 5322 Reply-To, e.g. the pharmacist when the system sends for them. */
  replyTo?: { name: string; address: string };
}

export interface SendReceipt {
  /** Graph request-id or SMTP Message-ID. */
  messageId: string | null;
}

/** Sends as the system (operations mailbox or SMTP account). */
export interface SystemMailProvider {
  readonly kind: Exclude<EmailProvider, 'GRAPH_API_DELEGATED'>;
  send(mail: OutgoingMail): Promise<SendReceipt>;
}

/** Sends from a user's own mailbox with their delegated Graph access token. */
export interface DelegatedMailProvider {
  readonly kind: 'GRAPH_API_DELEGATED';
  send(mail: OutgoingMail, accessToken: string): Promise<SendReceipt>;
}

// ---------------------------------------------------------------------------
// Microsoft Graph
// ---------------------------------------------------------------------------

export interface GraphResponse {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

/** POST a JSON body to a Graph v1.0 path with a bearer token. */
export type GraphPost = (
  path: string,
  accessToken: string,
  body: unknown,
) => Promise<GraphResponse>;

/**
 * @microsoft/microsoft-graph-client with only auth + HTTP middleware: its own
 * RetryHandler is left out so retries, backoff and Retry-After handling stay in
 * one place (withRetry) and every attempt is counted in the audit log.
 */
export const graphClientPost: GraphPost = async (path, accessToken, body) => {
  const client = Client.initWithMiddleware({
    defaultVersion: 'v1.0',
    middleware: [
      new AuthenticationHandler({ getAccessToken: () => Promise.resolve(accessToken) }),
      new HTTPMessageHandler(),
    ],
  });
  try {
    return (await client.api(path).responseType(ResponseType.RAW).post(body)) as GraphResponse;
  } catch (err) {
    // Only network-level failures reach here; HTTP errors come back as RAW responses.
    throw new ProviderError(err instanceof Error ? err.message : 'Graph request failed', {
      retryable: true,
    });
  }
};

function graphMessage(mail: OutgoingMail, saveToSentItems: boolean) {
  return {
    message: {
      subject: mail.subject,
      body: { contentType: 'HTML', content: mail.html },
      toRecipients: [{ emailAddress: { address: mail.to } }],
      ...(mail.replyTo && {
        replyTo: [{ emailAddress: { address: mail.replyTo.address, name: mail.replyTo.name } }],
      }),
    },
    saveToSentItems,
  };
}

/** Turn a Graph response into a receipt, or a ProviderError classified for retry. */
export async function graphReceipt(response: GraphResponse): Promise<SendReceipt> {
  const requestId = response.headers.get('request-id');
  if (response.status >= 200 && response.status < 300) return { messageId: requestId };

  let detail = `HTTP ${response.status}`;
  try {
    const body = JSON.parse(await response.text()) as {
      error?: { code?: string; message?: string };
    };
    if (body.error)
      detail = `${detail} ${body.error.code ?? ''}: ${body.error.message ?? ''}`.trim();
  } catch {
    // Non-JSON error body: the status alone has to do.
  }
  const status = response.status;
  throw new ProviderError(`Microsoft Graph sendMail failed (${detail})`, {
    status,
    retryable: status === 429 || status >= 500,
    retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
    authFailure: status === 401 || status === 403,
  });
}

/**
 * Delegated mail is not kept in the sender's Sent Items: a swap request carries
 * the colleague's single-use Agree/Decline link, which the requester must not
 * be able to open from their own mailbox.
 */
export function createGraphDelegatedProvider(
  post: GraphPost = graphClientPost,
): DelegatedMailProvider {
  return {
    kind: 'GRAPH_API_DELEGATED',
    async send(mail, accessToken) {
      return graphReceipt(await post('/me/sendMail', accessToken, graphMessage(mail, false)));
    },
  };
}

export function createGraphAppProvider(
  mailbox: string,
  deps: { post?: GraphPost; token?: () => Promise<string> } = {},
): SystemMailProvider {
  const post = deps.post ?? graphClientPost;
  const token = deps.token ?? getGraphAppToken;
  return {
    kind: 'GRAPH_API_APP',
    async send(mail) {
      let accessToken: string;
      try {
        accessToken = await token();
      } catch (err) {
        throw new ProviderError(
          `App-only Graph token request failed: ${err instanceof Error ? err.message : String(err)}`,
          { retryable: true },
        );
      }
      return graphReceipt(
        await post(
          `/users/${encodeURIComponent(mailbox)}/sendMail`,
          accessToken,
          graphMessage(mail, false),
        ),
      );
    },
  };
}

// ---------------------------------------------------------------------------
// SMTP (nodemailer)
// ---------------------------------------------------------------------------

interface SmtpError {
  code?: string;
  responseCode?: number;
  message?: string;
}

/** 4xx SMTP replies and connection failures are temporary; 5xx are permanent. */
export function smtpError(err: unknown): ProviderError {
  const e = (err ?? {}) as SmtpError;
  const responseCode = e.responseCode;
  const network = ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNRESET', 'EDNS'].includes(
    e.code ?? '',
  );
  const retryable =
    network || (responseCode !== undefined && responseCode >= 400 && responseCode < 500);
  return new ProviderError(`SMTP delivery failed: ${e.message ?? String(err)}`.slice(0, 1000), {
    retryable,
    status: responseCode,
    authFailure: e.code === 'EAUTH',
  });
}

export function createSmtpProvider(transport?: Transporter): SystemMailProvider {
  const transporter =
    transport ??
    nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      ...(env.SMTP_USER && { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } }),
    });
  return {
    kind: 'SMTP_FALLBACK',
    async send(mail) {
      try {
        const info = (await transporter.sendMail({
          from: env.EMAIL_FROM,
          to: mail.to,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
          ...(mail.replyTo && {
            replyTo: { name: mail.replyTo.name, address: mail.replyTo.address },
          }),
        })) as { messageId?: string };
        return { messageId: info.messageId ?? null };
      } catch (err) {
        throw smtpError(err);
      }
    },
  };
}

/** EMAIL_TRANSPORT=log: render and log, never deliver. */
export function createLogProvider(): SystemMailProvider {
  return {
    kind: 'SMTP_FALLBACK',
    async send(mail) {
      logger.info(
        { to: mail.to, subject: mail.subject, replyTo: mail.replyTo?.address },
        'Email (log transport, not delivered)',
      );
      return { messageId: 'log-transport' };
    },
  };
}

// ---------------------------------------------------------------------------
// Test outbox
// ---------------------------------------------------------------------------

export interface DeliveredMail extends OutgoingMail {
  provider: EmailProvider;
  /** Mailbox the message was sent from: the user's own, or 'system'. */
  from: string;
}

/** Messages "sent" while NODE_ENV=test, for assertions. */
export const testOutbox: DeliveredMail[] = [];

export function createTestSystemProvider(): SystemMailProvider {
  return {
    kind: 'SMTP_FALLBACK',
    async send(mail) {
      testOutbox.push({ ...mail, provider: 'SMTP_FALLBACK', from: 'system' });
      return { messageId: `test-${testOutbox.length}` };
    },
  };
}

/** The system provider chain EMAIL_TRANSPORT selects. */
export function systemProvidersFromEnv(): SystemMailProvider[] {
  if (env.NODE_ENV === 'test') return [createTestSystemProvider()];
  switch (env.EMAIL_TRANSPORT) {
    case 'graph':
      return [
        createGraphAppProvider(env.GRAPH_SENDER_MAILBOX),
        ...(env.SMTP_HOST ? [createSmtpProvider()] : []),
      ];
    case 'smtp':
      return [createSmtpProvider()];
    case 'log':
      return [createLogProvider()];
  }
}
