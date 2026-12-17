import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env';
import { withJobLock } from '../lib/jobLock';
import { api, resetDatabase } from '../test/helpers';
import { secretMatches } from './cron.routes';

const SECRET = 'x'.repeat(40);

beforeEach(async () => {
  await resetDatabase();
  (env as { CRON_SECRET: string }).CRON_SECRET = SECRET;
});

describe('cron endpoints', () => {
  it('is hidden when CRON_SECRET is unset', async () => {
    (env as { CRON_SECRET: string }).CRON_SECRET = '';
    await api().get('/api/cron/run').expect(404);
  });

  it('rejects a missing or wrong key', async () => {
    await api().get('/api/cron/run').expect(401);
    await api().get('/api/cron/run?key=nope').expect(401);
  });

  it('runs all jobs with the key in the query, a bearer header or X-Cron-Key', async () => {
    for (const req of [
      api().get(`/api/cron/run?key=${SECRET}`),
      api().post('/api/cron/run').set('Authorization', `Bearer ${SECRET}`),
      api().get('/api/cron/run').set('X-Cron-Key', SECRET),
    ]) {
      const res = await req.expect(200);
      expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(['ok', 'ok']);
    }
  });

  it('runs a single job and 404s an unknown one', async () => {
    const res = await api().get(`/api/cron/run/swap-expiry?key=${SECRET}`).expect(200);
    expect(res.body.results).toEqual([{ job: 'swap-expiry', status: 'ok', result: 0 }]);
    await api().get(`/api/cron/run/nope?key=${SECRET}`).expect(404);
  });
});

describe('withJobLock', () => {
  it('skips a job that is already running elsewhere', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const started = vi.fn();
    const first = withJobLock('t', async () => {
      started();
      await gate;
      return 1;
    });
    await vi.waitFor(() => expect(started).toHaveBeenCalled());
    expect(await withJobLock('t', async () => 2)).toEqual({ ran: false });
    release();
    expect(await first).toEqual({ ran: true, value: 1 });
    expect(await withJobLock('t', async () => 3)).toEqual({ ran: true, value: 3 });
  });
});

describe('secretMatches', () => {
  it('compares exactly and never matches an empty secret', () => {
    expect(secretMatches('a', 'a')).toBe(true);
    expect(secretMatches('a', 'b')).toBe(false);
    expect(secretMatches('', '')).toBe(false);
  });
});
