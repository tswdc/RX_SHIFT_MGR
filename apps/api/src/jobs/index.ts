import cron, { type ScheduledTask } from 'node-cron';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { runJob, type JobName } from './registry';

/** node-cron tick: runs under the same DB lock as the HTTP triggers. */
function tick(name: JobName): () => Promise<void> {
  return async () => {
    await runJob(name);
  };
}

/**
 * Start the in-process jobs (only when CRON_ENABLED=true). Hosts that idle the app
 * (Plesk/Passenger) should leave this false and use the /api/cron endpoints instead.
 */
export function startJobs(): ScheduledTask[] {
  if (!env.CRON_ENABLED) {
    logger.info('Background jobs disabled (CRON_ENABLED=false)');
    return [];
  }
  const tasks = [
    cron.schedule(env.REMINDER_CRON, tick('shift-reminders'), {
      name: 'shift-reminders',
      noOverlap: true,
    }),
    cron.schedule(env.SWAP_EXPIRY_CRON, tick('swap-expiry'), {
      name: 'swap-expiry',
      noOverlap: true,
    }),
  ];
  logger.info(
    { reminders: env.REMINDER_CRON, swapExpiry: env.SWAP_EXPIRY_CRON },
    'Background jobs scheduled',
  );
  return tasks;
}
