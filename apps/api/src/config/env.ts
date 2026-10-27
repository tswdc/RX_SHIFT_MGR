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

  EMAIL_TRANSPORT: z.enum(['smtp', 'log']).default('log'),
  EMAIL_FROM: z.string().min(1),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: booleanString,
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),

  CRON_ENABLED: booleanString,
  REMINDER_CRON: z.string().default('*/15 * * * *'),
  SWAP_EXPIRY_CRON: z.string().default('*/5 * * * *'),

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
  if (env.EMAIL_TRANSPORT === 'smtp' && !env.SMTP_HOST) {
    throw new Error(
      'Invalid environment configuration: SMTP_HOST is required when EMAIL_TRANSPORT=smtp',
    );
  }
  return env;
}

export const env = parseEnv();

/** Authority for the organization's single Entra ID tenant. */
export const azureAdAuthority = `https://login.microsoftonline.com/${env.AZURE_AD_TENANT_ID}`;
