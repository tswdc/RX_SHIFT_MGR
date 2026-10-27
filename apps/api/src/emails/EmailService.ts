import { createHash } from 'node:crypto';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { Prisma, type EmailNotificationType, type EmailProvider } from '../generated/prisma/client';
import { applyNotice } from './layout';
import {
  createGraphDelegatedProvider,
  type DelegatedMailProvider,
  type OutgoingMail,
  type SendReceipt,
  type SystemMailProvider,
} from './providers';
import { withRetry, type RetryPolicy } from './retry';
import { systemProvidersFromEnv } from './systemProviders';
import { getTokenVault, type TokenVault } from './tokenVault.service';

/** A rendered message plus what the service needs to route and audit it. */
export interface OutboundEmail {
  type: EmailNotificationType;
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * The pharmacist this message is from (peer-to-peer swap mail). Sent from
   * their own mailbox when they have connected it; otherwise by the system
   * with Reply-To set to them. Null for system notices.
   */
  senderUserId?: string | null;
  /**
   * Identity of the logical message (see idempotencyKey()). A second send with
   * the same key is skipped unless the first one FAILED.
   */
  idempotencyKey?: string | null;
}

export type SendStatus = 'SENT' | 'FAILED' | 'DUPLICATE';

export interface SendResult {
  status: SendStatus;
  provider?: EmailProvider;
  logId?: string;
}

/** Deterministic SHA-256 key from the parts that identify one logical message. */
export function idempotencyKey(...parts: (string | number | Date)[]): string {
  const normalized = parts.map((p) => (p instanceof Date ? p.toISOString() : String(p)));
  return createHash('sha256').update(normalized.join('|')).digest('hex');
}

export const EXPIRED_SESSION_NOTICE = (name: string) =>
  `This message was sent by the system on behalf of ${name} due to an expired authorization session.`;
export const ON_BEHALF_NOTICE = (name: string) =>
  `This message was sent by the system on behalf of ${name}. Replies go to ${name}.`;

/** A QUEUED/RETRYING row older than this is from a crashed process and may be reclaimed. */
const STALE_CLAIM_MS = 10 * 60_000;

export interface EmailServiceDeps {
  system: SystemMailProvider[];
  delegated?: DelegatedMailProvider;
  vault?: TokenVault;
  /** Try the sender's own mailbox for peer-to-peer mail. */
  delegatedEnabled: boolean;
  retry: RetryPolicy;
}

export interface EmailService {
  send(email: OutboundEmail): Promise<SendResult>;
}

interface Claim {
  logId: string;
  priorAttempts: number;
}

const message = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).slice(0, 4000) || 'Unknown error';

export function createEmailService(deps: EmailServiceDeps): EmailService {
  const [primary] = deps.system;
  if (!primary) throw new Error('At least one system mail provider is required');
  const lastResort = deps.system[deps.system.length - 1] ?? primary;
  const delegatedRoute =
    deps.delegatedEnabled && deps.delegated && deps.vault
      ? { provider: deps.delegated, vault: deps.vault }
      : null;

  /** Insert the audit row, or take over a FAILED/stale one with the same key. */
  async function claim(
    email: OutboundEmail,
    senderUserId: string | null,
    provider: EmailProvider,
  ): Promise<Claim | null> {
    const data = {
      notificationType: email.type,
      senderUserId,
      recipientEmail: email.to,
      subject: email.subject.slice(0, 998),
      providerUsed: provider,
      idempotencyKey: email.idempotencyKey ?? null,
    };
    try {
      const row = await prisma.emailNotificationLog.create({ data, select: { id: true } });
      return { logId: row.id, priorAttempts: 0 };
    } catch (err) {
      const duplicate =
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002' &&
        email.idempotencyKey;
      if (!duplicate) throw err;
    }

    const key = email.idempotencyKey as string;
    const { count } = await prisma.emailNotificationLog.updateMany({
      where: {
        idempotencyKey: key,
        OR: [
          { deliveryStatus: 'FAILED' },
          {
            deliveryStatus: { in: ['QUEUED', 'RETRYING'] },
            updatedAt: { lt: new Date(Date.now() - STALE_CLAIM_MS) },
          },
        ],
      },
      data: { deliveryStatus: 'RETRYING', errorMessage: null, providerUsed: provider },
    });
    if (count === 0) return null; // already SENT, or another process is sending it now
    const row = await prisma.emailNotificationLog.findUniqueOrThrow({
      where: { idempotencyKey: key },
      select: { id: true, attempts: true },
    });
    return { logId: row.id, priorAttempts: row.attempts };
  }

  async function markRetrying(claimed: Claim, attempts: number): Promise<void> {
    await prisma.emailNotificationLog.update({
      where: { id: claimed.logId },
      data: { deliveryStatus: 'RETRYING', attempts: claimed.priorAttempts + attempts },
    });
  }

  /** Run one provider under the retry policy, keeping the audit row's attempt count live. */
  async function attempt(
    claimed: Claim,
    used: number,
    run: () => Promise<SendReceipt>,
  ): Promise<{ receipt?: SendReceipt; error?: unknown; attempts: number }> {
    const outcome = await withRetry(async (n) => {
      if (n > 1) await markRetrying(claimed, used + n);
      return run();
    }, deps.retry);
    return { receipt: outcome.value, error: outcome.error, attempts: outcome.attempts };
  }

  async function finish(
    claimed: Claim,
    totalAttempts: number,
    sender: string | null,
    result:
      | { ok: true; provider: EmailProvider; receipt: SendReceipt }
      | { ok: false; provider: EmailProvider; error: string },
  ): Promise<void> {
    await prisma.emailNotificationLog.update({
      where: { id: claimed.logId },
      data: {
        providerUsed: result.provider,
        attempts: Math.max(1, claimed.priorAttempts + totalAttempts),
        ...(result.ok
          ? {
              deliveryStatus: 'SENT',
              // System mail sent from an admin's mailbox records that admin.
              ...(!sender && result.receipt.mailboxUserId
                ? { senderUserId: result.receipt.mailboxUserId }
                : {}),
              providerMessageId: result.receipt.messageId?.slice(0, 998) ?? null,
              errorMessage: null,
            }
          : { deliveryStatus: 'FAILED', errorMessage: result.error }),
      },
    });
  }

  return {
    async send(email) {
      const sender = email.senderUserId
        ? await prisma.user.findUnique({
            where: { id: email.senderUserId },
            select: { id: true, fullName: true, email: true },
          })
        : null;
      const route = sender ? delegatedRoute : null;

      const claimed = await claim(
        email,
        sender?.id ?? null,
        route ? 'GRAPH_API_DELEGATED' : primary.kind,
      );
      if (!claimed) {
        logger.info({ type: email.type, key: email.idempotencyKey }, 'Duplicate email skipped');
        return { status: 'DUPLICATE' };
      }

      const mail: OutgoingMail = {
        to: email.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
      };
      let used = 0;
      let notice: string | undefined;
      const errors: string[] = [];

      // Rule 1: peer-to-peer mail from the sender's own mailbox.
      if (route && sender) {
        const token = await route.vault.getDelegatedAccessToken(sender.id);
        if (token.status === 'OK') {
          const result = await attempt(claimed, used, () =>
            route.provider.send(mail, token.accessToken),
          );
          used += result.attempts;
          if (result.receipt) {
            await finish(claimed, used, sender?.id ?? null, {
              ok: true,
              provider: 'GRAPH_API_DELEGATED',
              receipt: result.receipt,
            });
            return { status: 'SENT', provider: 'GRAPH_API_DELEGATED', logId: claimed.logId };
          }
          errors.push(`GRAPH_API_DELEGATED: ${message(result.error)}`);
          notice = ON_BEHALF_NOTICE(sender.fullName);
        } else if (token.status === 'REVOKED') {
          // Rule 3: the vault has already flagged the token for re-consent.
          errors.push(`GRAPH_API_DELEGATED: token revoked (${token.reason})`);
          notice = EXPIRED_SESSION_NOTICE(sender.fullName);
        } else if (token.status === 'UNAVAILABLE') {
          errors.push(`GRAPH_API_DELEGATED: ${token.reason}`);
          notice = ON_BEHALF_NOTICE(sender.fullName);
        } else {
          notice = ON_BEHALF_NOTICE(sender.fullName);
        }
      }

      // Rule 2 / fallback: the system providers, in order.
      const systemMail: OutgoingMail = {
        ...mail,
        ...(notice ? applyNotice(mail, notice) : {}),
        ...(sender && { replyTo: { name: sender.fullName, address: sender.email } }),
      };
      for (const provider of deps.system) {
        const result = await attempt(claimed, used, () => provider.send(systemMail));
        used += result.attempts;
        if (result.receipt) {
          await finish(claimed, used, sender?.id ?? null, {
            ok: true,
            provider: provider.kind,
            receipt: result.receipt,
          });
          if (errors.length) {
            logger.warn(
              { type: email.type, errors, provider: provider.kind },
              'Email sent by fallback provider',
            );
          }
          return { status: 'SENT', provider: provider.kind, logId: claimed.logId };
        }
        errors.push(`${provider.kind}: ${message(result.error)}`);
      }

      const last = lastResort.kind;
      await finish(claimed, used, sender?.id ?? null, {
        ok: false,
        provider: last,
        error: errors.join('\n').slice(0, 4000),
      });
      logger.error(
        { type: email.type, to: email.to, errors },
        'Email delivery failed on every provider',
      );
      return { status: 'FAILED', provider: last, logId: claimed.logId };
    },
  };
}

let service: EmailService | undefined;

export function getEmailService(): EmailService {
  service ??= createEmailService({
    system: systemProvidersFromEnv(),
    delegated: createGraphDelegatedProvider(),
    vault: getTokenVault(),
    delegatedEnabled: env.GRAPH_DELEGATED_MAIL_ENABLED,
    retry: {
      maxAttempts: env.EMAIL_MAX_ATTEMPTS,
      baseDelayMs: env.EMAIL_RETRY_BASE_DELAY_MS,
      maxDelayMs: env.EMAIL_RETRY_MAX_DELAY_MS,
    },
  });
  return service;
}

/** Tests replace the process-wide service (undefined restores the default). */
export function setEmailService(next: EmailService | undefined): void {
  service = next;
}
