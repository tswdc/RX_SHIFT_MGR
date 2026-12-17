import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { z } from 'zod';

/**
 * Locate the repository-root .env by walking up from this module, which works
 * both from source (src/config) and from the bundle (dist). Variables already
 * set in the process environment always win; in production the .env is optional.
 */
function findEnvFile(): string | undefined {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const candidate = join(dir, '.env');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

const envFile = findEnvFile();
if (envFile) loadEnv({ path: envFile, quiet: true });

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const csv = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  APP_BASE_URL: z.url(),
  CORS_ALLOWED_ORIGINS: csv,
  APP_TIMEZONE: z.string().min(1).default('UTC'),
  API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),

  DATABASE_URL: z.string().min(1),

  AZURE_AD_TENANT_ID: z.uuid(),
  AZURE_AD_API_CLIENT_ID: z.uuid(),
  AZURE_AD_API_CLIENT_SECRET: z.string().default(''),
  AZURE_AD_API_AUDIENCE: z.string().min(1),
  AZURE_AD_API_SCOPE: z.string().min(1).default('access_as_user'),
  AZURE_AD_AUTO_PROVISION: booleanString,
  /**
   * Case-insensitive regular expression tested against the Graph `/me`
   * `department`, `companyName` and `onPremisesDistinguishedName` (whitespace
   * collapsed); a match in any one lets the user sign in. Checked at sign-in and
   * refreshed every PROFILE_REFRESH_HOURS. Empty disables the check.
   */
  AZURE_AD_ALLOWED_PATTERN: z
    .string()
    .default('school\\s+of\\s+pharmacy')
    .transform((value, ctx) => {
      if (!value.trim()) return undefined;
      try {
        return new RegExp(value.trim(), 'i');
      } catch {
        ctx.addIssue({ code: 'custom', message: 'must be a valid regular expression' });
        return z.NEVER;
      }
    }),
  PROFILE_REFRESH_HOURS: z.coerce.number().positive().default(12),

  /**
   * System mail provider (reminders, broadcasts, and fallback for swap mail):
   * `graph_admin` sends from the mailbox of an admin who connected it in the
   * app (delegated Graph); `graph` sends app-only through GRAPH_SENDER_MAILBOX.
   * In both, SMTP (when SMTP_HOST is set) is the secondary fallback. `smtp`
   * uses SMTP only; `log` only logs.
   */
  EMAIL_TRANSPORT: z.enum(['graph_admin', 'graph', 'smtp', 'log']).default('log'),
  EMAIL_FROM: z.string().min(1),
  /** Operations mailbox used for app-only Graph sendMail (EMAIL_TRANSPORT=graph). */
  GRAPH_SENDER_MAILBOX: z.string().default(''),
  /**
   * EMAIL_TRANSPORT=graph_admin: the admin whose mailbox sends system mail.
   * Empty = any active admin with a connected mailbox, most recently refreshed first.
   */
  SYSTEM_MAIL_ADMIN_EMAIL: z.union([z.email(), z.literal('')]).default(''),
  /** Send swap mail from each pharmacist's own mailbox once they have connected it. */
  GRAPH_DELEGATED_MAIL_ENABLED: booleanString,
  /**
   * Redirect URI registered as a "Web" platform on the API app registration for
   * the mailbox consent flow. Defaults to APP_BASE_URL + /api/mail-consent/callback.
   */
  MAIL_CONSENT_REDIRECT_URI: z.union([z.url(), z.literal('')]).default(''),
  /** Delivery attempts per provider before falling back (429/5xx/network errors). */
  EMAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  EMAIL_RETRY_BASE_DELAY_MS: z.coerce.number().int().min(0).default(1000),
  /** Longest single wait, including a Retry-After from Graph; longer asks fail over. */
  EMAIL_RETRY_MAX_DELAY_MS: z.coerce.number().int().min(0).default(30_000),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: booleanString,
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),

  CRON_ENABLED: booleanString,
  REMINDER_CRON: z.string().default('*/15 * * * *'),
  SWAP_EXPIRY_CRON: z.string().default('*/5 * * * *'),
  /**
   * Shared secret for the HTTP job endpoints (/api/cron/*), for hosts that idle the app and so
   * cannot rely on in-process node-cron (Plesk/Passenger). Empty disables the endpoints (404).
   */
  CRON_SECRET: z.string().default(''),

  /** How many shift swaps one person may complete per calendar month (pharmacy time zone). */
  SWAP_MAX_PER_PERSON: z.coerce.number().int().min(1).max(100).default(5),

  SWAP_ACTION_TOKEN_BYTES: z.coerce.number().int().min(16).max(128).default(32),

  /** AES-256-GCM key for UserOAuthToken refresh tokens: 64 hex characters. */
  TOKEN_ENCRYPTION_KEY_HEX: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hexadecimal characters (a 256-bit key)'),
});

export type Env = z.infer<typeof envSchema>;

function parseEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  const env = result.data;
  const problems: string[] = [];
  if (env.EMAIL_TRANSPORT === 'smtp' && !env.SMTP_HOST) {
    problems.push('SMTP_HOST is required when EMAIL_TRANSPORT=smtp');
  }
  if (env.EMAIL_TRANSPORT === 'graph') {
    if (!z.email().safeParse(env.GRAPH_SENDER_MAILBOX).success) {
      problems.push('GRAPH_SENDER_MAILBOX must be a mailbox address when EMAIL_TRANSPORT=graph');
    }
    if (!env.AZURE_AD_API_CLIENT_SECRET) {
      problems.push('AZURE_AD_API_CLIENT_SECRET is required when EMAIL_TRANSPORT=graph');
    }
  }
  if (env.EMAIL_TRANSPORT === 'graph_admin' && !env.AZURE_AD_API_CLIENT_SECRET) {
    problems.push('AZURE_AD_API_CLIENT_SECRET is required when EMAIL_TRANSPORT=graph_admin');
  }
  if (env.AZURE_AD_ALLOWED_PATTERN && !env.AZURE_AD_API_CLIENT_SECRET) {
    problems.push(
      'AZURE_AD_API_CLIENT_SECRET is required when AZURE_AD_ALLOWED_PATTERN is set (profile lookup)',
    );
  }
  if (env.GRAPH_DELEGATED_MAIL_ENABLED && !env.AZURE_AD_API_CLIENT_SECRET) {
    problems.push('AZURE_AD_API_CLIENT_SECRET is required when GRAPH_DELEGATED_MAIL_ENABLED=true');
  }
  if (env.CRON_SECRET && env.CRON_SECRET.length < 32) {
    problems.push('CRON_SECRET must be at least 32 characters (try: openssl rand -hex 32)');
  }
  if (problems.length > 0) {
    throw new Error(
      `Invalid environment configuration:\n${problems.map((p) => `✖ ${p}`).join('\n')}`,
    );
  }
  return env;
}

export const env = parseEnv();

/** Authority for the organization's single Entra ID tenant. */
export const azureAdAuthority = `https://login.microsoftonline.com/${env.AZURE_AD_TENANT_ID}`;

/** Who may connect their mailbox: everyone for swap mail, admins also for system mail. */
export function canConnectMailbox(role: 'ADMIN' | 'PHARMACY'): boolean {
  return (
    env.GRAPH_DELEGATED_MAIL_ENABLED || (env.EMAIL_TRANSPORT === 'graph_admin' && role === 'ADMIN')
  );
}

/** Where Entra ID returns the user after they consent to delegated mail. */
export const mailConsentRedirectUri =
  env.MAIL_CONSENT_REDIRECT_URI ||
  new URL('/api/mail-consent/callback', env.APP_BASE_URL).toString();
