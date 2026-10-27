import cron, { type ScheduledTask } from 'node-cron';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { expireOverdueSwapRequests } from '../modules/swaps/swaps.service';
import { sendShiftReminders } from './reminders';

function guarded(name: string, job: () => Promise<unknown>): () => Promise<void> {
  let running = false;
  return async () => {
    if (running) return; // never overlap a slow run with the next tick
    running = true;
    try {
      await job();
    } catch (err) {
      logger.error({ err, job: name }, 'Background job failed');
    } finally {
      running = false;
    }
  };
}

/** Start the background jobs (only when CRON_ENABLED=true; run them on one instance). */
export function startJobs(): ScheduledTask[] {
  if (!env.CRON_ENABLED) {
    logger.info('Background jobs disabled (CRON_ENABLED=false)');
    return [];
  }
  const tasks = [
    cron.schedule(
      env.REMINDER_CRON,
      guarded('shift-reminders', () => sendShiftReminders()),
      {
        name: 'shift-reminders',
        noOverlap: true,
      },
    ),
    cron.schedule(
      env.SWAP_EXPIRY_CRON,
      guarded('swap-expiry', () => expireOverdueSwapRequests()),
      {
        name: 'swap-expiry',
        noOverlap: true,
      },
    ),
  ];
  logger.info(
    { reminders: env.REMINDER_CRON, swapExpiry: env.SWAP_EXPIRY_CRON },
    'Background jobs scheduled',
  );
  return tasks;
}
