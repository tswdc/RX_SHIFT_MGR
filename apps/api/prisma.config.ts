import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

// One .env at the repository root serves the API, Prisma and the web app.
loadEnv({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

// The database engine follows the DATABASE_URL scheme: mysql:// (or mariadb://)
// selects the MySQL schema and migrations, anything else PostgreSQL.
const databaseUrl = process.env.DATABASE_URL ?? '';
const isMysql = /^(mysql|mariadb):\/\//i.test(databaseUrl);

export default defineConfig({
  schema: isMysql ? 'prisma/mysql/schema.prisma' : 'prisma/schema.prisma',
  migrations: {
    path: isMysql ? 'prisma/mysql/migrations' : 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // Read lazily (not via env()) so `prisma generate` works without a database,
    // e.g. during `npm install` in CI. Migrate/Studio fail clearly if it is unset.
    url: databaseUrl,
    ...(process.env.SHADOW_DATABASE_URL
      ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL }
      : {}),
  },
});
