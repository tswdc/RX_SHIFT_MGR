import { withJobLock } from '../lib/jobLock';
import { logger } from '../lib/logger';
import { expireOverdueSwapRequests } from '../modules/swaps/swaps.service';
import { sendShiftReminders } from './reminders';

/** The scheduled jobs. Each is idempotent (rows are claimed before acting). */
export const JOBS = {
  'shift-reminders': () => sendShiftReminders(),
  'swap-expiry': () => expireOverdueSwapRequests(),
} satisfies Record<string, () => Promise<unknown>>;

export type JobName = keyof typeof JOBS;
export const JOB_NAMES = Object.keys(JOBS) as JobName[];

export type JobOutcome =
  | { job: JobName; status: 'ok'; result: unknown }
  | { job: JobName; status: 'skipped' }
  | { job: JobName; status: 'failed' };

/**
 * Run one job under a cross-process lock, so a node-cron tick, a Plesk
 * scheduled task and a second app copy never run it at the same time.
 */
export async function runJob(name: JobName): Promise<JobOutcome> {
  try {
    const outcome = await withJobLock(name, JOBS[name] as () => Promise<unknown>);
    return outcome.ran
      ? { job: name, status: 'ok', result: outcome.value }
      : { job: name, status: 'skipped' };
  } catch (err) {
    logger.error({ err, job: name }, 'Background job failed');
    return { job: name, status: 'failed' };
  }
}
