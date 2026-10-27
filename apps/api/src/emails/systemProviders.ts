import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import {
  createGraphAppProvider,
  createGraphDelegatedProvider,
  createLogProvider,
  createSmtpProvider,
  createTestSystemProvider,
  type DelegatedMailProvider,
  type SystemMailProvider,
} from './providers';
import { ProviderError } from './retry';
import { getTokenVault, type TokenVault } from './tokenVault.service';

/**
 * EMAIL_TRANSPORT=graph_admin: system mail goes out from an admin's own
 * mailbox, using the delegated token they stored by connecting it in the app.
 *
 * The sender is SYSTEM_MAIL_ADMIN_EMAIL when set, otherwise every active admin
 * with a non-revoked token, most recently refreshed first. An admin whose
 * token was revoked or cannot be refreshed right now is skipped (and flagged
 * for re-consent by the vault); with nobody left the send fails over to the
 * next provider (SMTP), or the message is logged FAILED for the next run.
 */
export function createAdminMailboxProvider(
  deps: {
    vault?: TokenVault;
    delegated?: DelegatedMailProvider;
    adminEmail?: string;
  } = {},
): SystemMailProvider {
  const vault = () => deps.vault ?? getTokenVault();
  const delegated = deps.delegated ?? createGraphDelegatedProvider();
  return {
    kind: 'GRAPH_API_DELEGATED',
    async send(mail) {
      const admins = await prisma.user.findMany({
        where: {
          role: 'ADMIN',
          isActive: true,
          oauthToken: { isRevoked: false },
          ...(deps.adminEmail && { email: deps.adminEmail.toLowerCase() }),
        },
        orderBy: { oauthToken: { lastRefreshedAt: 'desc' } },
        select: { id: true, email: true },
      });
      const skipped: string[] = [];
      for (const admin of admins) {
        const token = await vault().getDelegatedAccessToken(admin.id);
        if (token.status !== 'OK') {
          skipped.push(`${admin.email}: ${token.status}`);
          continue;
        }
        const receipt = await delegated.send(mail, token.accessToken);
        return {
          messageId: `${receipt.messageId ?? 'sent'} via ${admin.email}`,
          mailboxUserId: admin.id,
        };
      }
      throw new ProviderError(
        `No admin mailbox is connected for system mail${
          deps.adminEmail ? ` (${deps.adminEmail})` : ''
        }${skipped.length ? `: ${skipped.join('; ')}` : ''}`,
        { retryable: false },
      );
    },
  };
}

/** The system provider chain EMAIL_TRANSPORT selects. */
export function systemProvidersFromEnv(): SystemMailProvider[] {
  if (env.NODE_ENV === 'test') return [createTestSystemProvider()];
  const smtpBackup = env.SMTP_HOST ? [createSmtpProvider()] : [];
  switch (env.EMAIL_TRANSPORT) {
    case 'graph_admin':
      return [
        createAdminMailboxProvider({ adminEmail: env.SYSTEM_MAIL_ADMIN_EMAIL }),
        ...smtpBackup,
      ];
    case 'graph':
      return [createGraphAppProvider(env.GRAPH_SENDER_MAILBOX), ...smtpBackup];
    case 'smtp':
      return [createSmtpProvider()];
    case 'log':
      return [createLogProvider()];
  }
}
