import { createApp } from './app';
import { env } from './config/env';
import { startJobs } from './jobs';
import { getTokenCipher } from './lib/crypto.service';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';

// Fail at startup, not on the first email, if the token vault key is unusable.
getTokenCipher();

const server = createApp().listen(env.API_PORT, () => {
  logger.info(`API listening on http://localhost:${env.API_PORT}`);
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
