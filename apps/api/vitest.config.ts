import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'vitest/config';

loadEnv({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error('Set TEST_DATABASE_URL in .env to a disposable database before running tests');
}
if (testDatabaseUrl === process.env.DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must differ from DATABASE_URL: tests wipe the database');
}

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globalSetup: ['src/test/globalSetup.ts'],
    // Integration tests share one database, so files run one at a time.
    fileParallelism: false,
    // Heavier swap tests need more than the 5 s default on slower databases (e.g. MariaDB in Docker).
    testTimeout: 30_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: testDatabaseUrl,
      AZURE_AD_AUTO_PROVISION: 'false',
      // Department gate off by default; auth tests turn it on with a fake profile fetcher.
      AZURE_AD_ALLOWED_PATTERN: '',
      APP_TIMEZONE: 'Asia/Bangkok',
      APP_BASE_URL: 'https://rx.example.test',
      CRON_ENABLED: 'false',
      // Small monthly swap limit so the limit tests stay short.
      SWAP_MAX_PER_PERSON: '3',
      // Delegated mail on, so swap mail exercises the vault and fallback paths.
      // No test reaches Entra ID: they install fake MSAL adapters and providers.
      GRAPH_DELEGATED_MAIL_ENABLED: 'true',
      AZURE_AD_API_CLIENT_SECRET: 'test-client-secret',
      EMAIL_TRANSPORT: 'log',
      EMAIL_RETRY_BASE_DELAY_MS: '0',
      TOKEN_ENCRYPTION_KEY_HEX: '8f1c3a5e7b9d0f2a4c6e8b0d1f3a5c7e9b1d3f5a7c9e0b2d4f6a8c0e2b4d6f8a',
    },
  },
});
