import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../lib/logger';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/** Messages "sent" while NODE_ENV=test, for assertions. */
export const testOutbox: EmailMessage[] = [];

let transporter: Transporter | undefined;

function getTransporter(): Transporter {
  transporter ??=
    env.EMAIL_TRANSPORT === 'smtp'
      ? nodemailer.createTransport({
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          secure: env.SMTP_SECURE,
          ...(env.SMTP_USER && { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } }),
        })
      : nodemailer.createTransport({ jsonTransport: true });
  return transporter;
}

/**
 * Send one email. Returns false instead of throwing when delivery fails, so a
 * mail outage never rolls back a schedule change; callers that must retry
 * (the reminder worker) check the result.
 */
export async function sendEmail(message: EmailMessage): Promise<boolean> {
  if (env.NODE_ENV === 'test') {
    testOutbox.push(message);
    return true;
  }
  try {
    await getTransporter().sendMail({ from: env.EMAIL_FROM, ...message });
    if (env.EMAIL_TRANSPORT === 'log') {
      logger.info(
        { to: message.to, subject: message.subject },
        'Email (log transport, not delivered)',
      );
    }
    return true;
  } catch (err) {
    logger.error({ err, to: message.to, subject: message.subject }, 'Email delivery failed');
    return false;
  }
}

export async function sendEmails(messages: EmailMessage[]): Promise<void> {
  await Promise.all(messages.map(sendEmail));
}
