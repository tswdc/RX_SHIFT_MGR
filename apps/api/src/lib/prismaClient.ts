import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaClient as MysqlPrismaClient } from '../generated/prisma-mysql/client';
import { providerFromUrl } from './db';

/**
 * Build the client for a connection string: `mysql://` (or `mariadb://`)
 * selects MySQL / MariaDB, anything else PostgreSQL.
 *
 * One client type for the whole app: prisma/mysql/schema.prisma is derived from
 * schema.prisma, so the MySQL client's model API is identical; only the engine
 * underneath differs.
 */
export function createPrismaClient(connectionString: string): PrismaClient {
  if (providerFromUrl(connectionString) === 'mysql') {
    const adapter = new PrismaMariaDb(connectionString.replace(/^mariadb:/i, 'mysql:'));
    return new MysqlPrismaClient({ adapter }) as unknown as PrismaClient;
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}
