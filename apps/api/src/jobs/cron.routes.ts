import { timingSafeEqual, createHash } from 'node:crypto';
import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env';
import { JOB_NAMES, runJob, type JobName } from './registry';

/** Constant-time comparison (hashing first makes the lengths equal). */
export function secretMatches(given: string, expected: string): boolean {
  const h = (v: string) => createHash('sha256').update(v).digest();
  return expected.length > 0 && timingSafeEqual(h(given), h(expected));
}

function presentedSecret(req: Request): string {
  const header = req.header('authorization');
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  const custom = req.header('x-cron-key');
  if (custom) return custom;
  return typeof req.query.key === 'string' ? req.query.key : '';
}

/**
 * Triggers for the scheduled jobs, for hosts that idle or multiply the app
 * (Plesk/Passenger) so in-process node-cron is unreliable. Disabled (404)
 * unless CRON_SECRET is set. GET is accepted because Plesk's "Fetch a URL"
 * task only does GET; jobs are idempotent and lock-protected.
 *
 *   /api/cron/run                  all jobs
 *   /api/cron/run/shift-reminders  one job (every 15 min)
 *   /api/cron/run/swap-expiry      one job (every 5 min)
 */
export const cronRouter = Router();

cronRouter.use((req, res, next) => {
  if (!env.CRON_SECRET) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Resource not found' } });
    return;
  }
  next();
});
cronRouter.use(
  rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false }),
);
cronRouter.use((req, res, next) => {
  if (!secretMatches(presentedSecret(req), env.CRON_SECRET)) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid cron key' } });
    return;
  }
  next();
});

async function handle(names: JobName[], res: import('express').Response): Promise<void> {
  const results = [];
  for (const name of names) results.push(await runJob(name));
  const failed = results.some((r) => r.status === 'failed');
  res.status(failed ? 500 : 200).json({ results });
}

cronRouter.all('/run', (req, res, next) => {
  handle(JOB_NAMES, res).catch(next);
});

cronRouter.all('/run/:job', (req, res, next) => {
  const job = req.params.job as JobName;
  if (!JOB_NAMES.includes(job)) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: `Unknown job "${job}"` } });
    return;
  }
  handle([job], res).catch(next);
});
