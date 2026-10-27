/** GET /api/mail-consent: whether swap emails go out from the user's own mailbox. */
export interface MailConnectionDto {
  /** The organization has turned on sending from pharmacists' own mailboxes. */
  enabled: boolean;
  /**
   * This admin's mailbox can send the app's system mail (reminders, notices)
   * once connected (EMAIL_TRANSPORT=graph_admin).
   */
  systemSender: boolean;
  /** A working token is stored for this user. */
  connected: boolean;
  /**
   * The stored token was revoked by Microsoft (password change, consent
   * withdrawn, expiry): the user must connect again. Until then their swap
   * emails are sent by the system on their behalf.
   */
  reconnectRequired: boolean;
  lastRefreshedAt: string | null;
}

/** POST /api/mail-consent/start body. */
export interface MailConsentStartRequest {
  /**
   * No Microsoft UI: succeeds only when consent already exists (e.g. admin
   * consent) and the browser is signed in; otherwise returns
   * `interaction_required`.
   */
  silent?: boolean;
  /** App path to come back to (default /my-shifts). */
  returnTo?: string;
}

/** POST /api/mail-consent/start */
export interface MailConsentStartDto {
  /** Microsoft sign-in page to send the browser to. */
  authorizeUrl: string;
}

/** `?mailConsent=` on the page the consent flow returns to. */
export const MAIL_CONSENT_OUTCOMES = [
  'connected',
  'denied',
  'mismatch',
  'interaction_required',
  'error',
] as const;
export type MailConsentOutcome = (typeof MAIL_CONSENT_OUTCOMES)[number];
