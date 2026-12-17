import { createApp } from './app';
import { env } from './config/env';
import { startJobs } from './jobs';
import { getTokenCipher } from './lib/crypto.service';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';

// Fail at startup, not on the first email, if the token vault key is unusable.
getTokenCipher();

// An explicit API_PORT always wins (pm2/systemd/Docker setups). Only when it is unset do we
// honour PORT, which hosts such as Plesk/Passenger inject (a number or a socket path).
const port = process.env.API_PORT ? env.API_PORT : (process.env.PORT ?? env.API_PORT);
const server = createApp().listen(port, () => {
  logger.info(`API listening on ${port}`);
});

const jobs = startJobs();

function shutdown(signal: string): void {
  logger.info(`${signal} received, shutting down`);
  for (const job of jobs) void job.stop();
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
