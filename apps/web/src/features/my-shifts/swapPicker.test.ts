import type { SwapOptionDto } from '@rx/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  distinctTags,
  filterOptions,
  groupByDay,
  groupByPerson,
  loadRecentPeers,
  rememberPeer,
} from './swapPicker';

// lib/dates pulls in lib/config, which reads window.location at import time.
vi.hoisted(() => {
  vi.stubGlobal('window', { location: { origin: 'http://localhost' } });
});

const opt = (
  id: string,
  userId: string,
  fullName: string,
  tagName: string,
  start: string,
): SwapOptionDto => ({
  assignmentId: id,
  userId,
  fullName,
  shiftId: `s${id}`,
  tagName,
  colorCode: tagName === 'Night' ? '#000' : '#fff',
  startTime: start,
  endTime: start,
});

const all = [
  opt('1', 'u1', 'Somchai', 'Morning', '2027-01-05T01:00:00.000Z'),
  opt('2', 'u2', 'Malee', 'Night', '2027-01-05T13:00:00.000Z'),
  opt('3', 'u1', 'Somchai', 'Night', '2027-01-07T13:00:00.000Z'),
];

describe('swapPicker', () => {
  it('filters by name words and shift type', () => {
    expect(filterOptions(all, { term: 'som', tagName: null })).toHaveLength(2);
    expect(
      filterOptions(all, { term: 'som night', tagName: null }).map((o) => o.assignmentId),
    ).toEqual(['3']);
    expect(filterOptions(all, { term: '', tagName: 'Night' })).toHaveLength(2);
    expect(filterOptions(all, { term: 'zzz', tagName: null })).toEqual([]);
  });

  it('lists distinct shift types', () => {
    expect(distinctTags(all).map((t) => t.name)).toEqual(['Morning', 'Night']);
  });

  it('groups by day and by person', () => {
    expect(groupByDay(all).map((g) => g.options.length)).toEqual([2, 1]);
    const people = groupByPerson(all);
    expect(people.map((p) => [p.fullName, p.options.length])).toEqual([
      ['Malee', 1],
      ['Somchai', 2],
    ]);
    expect(groupByPerson(all, ['u1'])[0]?.userId).toBe('u1');
  });

  it('remembers recent peers, newest first, capped', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'a']) rememberPeer(id, storage);
    expect(loadRecentPeers(storage)).toEqual(['a', 'f', 'e', 'd', 'c']);
    store.set('rx.swap.recentPeers', 'garbage');
    expect(loadRecentPeers(storage)).toEqual([]);
  });
});
