import { logger } from '../lib/logger';
import { getEmailService, type OutboundEmail } from './EmailService';

export type EmailMessage = OutboundEmail;
export { testOutbox } from './providers';

/**
 * Send one email through the EmailService (provider routing, retries and the
 * EmailNotificationLog audit row). Returns false instead of throwing when
 * delivery fails, so a mail outage never rolls back a schedule change; callers
 * that must retry (the reminder worker) check the result. A message skipped as
 * a duplicate of one already sent counts as delivered.
 */
export async function sendEmail(message: EmailMessage): Promise<boolean> {
  try {
    const result = await getEmailService().send(message);
    return result.status !== 'FAILED';
  } catch (err) {
    logger.error({ err, to: message.to, subject: message.subject }, 'Email dispatch failed');
    return false;
  }
}

export async function sendEmails(messages: EmailMessage[]): Promise<void> {
  await Promise.all(messages.map(sendEmail));
}
