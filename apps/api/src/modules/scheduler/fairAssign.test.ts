import { describe, expect, it } from 'vitest';
import { assignFairly, type EngineShift } from './fairAssign';

const H = 3_600_000;
const day0 = Date.UTC(2026, 10, 2); // a Monday

function week(days: number, required = 1): EngineShift[] {
  const shifts: EngineShift[] = [];
  for (let d = 0; d < days; d += 1) {
    const base = day0 + d * 24 * H;
    shifts.push({
      id: `m${d}`,
      tagId: 'morning',
      start: new Date(base + 8 * H),
      end: new Date(base + 16 * H),
      requiredStaffCount: required,
      assignedUserIds: [],
    });
    shifts.push({
      id: `e${d}`,
      tagId: 'evening',
      start: new Date(base + 16 * H),
      end: new Date(base + 24 * H),
      requiredStaffCount: required,
      assignedUserIds: [],
    });
  }
  return shifts;
}

const people = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `u${i}` }));

describe('assignFairly', () => {
  it('fills every seat and spreads ช่วงเช้า and ช่วงเย็น shifts evenly', () => {
    const result = assignFairly({
      shifts: week(6, 2),
      candidates: people(4),
      existing: [],
      rotationSeed: 0,
    });
    expect(result.seatsConsidered).toBe(24);
    expect(result.picks).toHaveLength(24);
    expect(result.unfilled).toEqual([]);
    for (const [, tally] of result.tallies) {
      expect(tally.byTag.get('morning')).toBe(3);
      expect(tally.byTag.get('evening')).toBe(3);
      expect(tally.total).toBe(6);
    }
  });

  it('never double-books a pharmacist or puts them on a shift twice', () => {
    const shifts = week(7, 2);
    const result = assignFairly({ shifts, candidates: people(5), existing: [] });
    const byUser = new Map<string, EngineShift[]>();
    for (const pick of result.picks) {
      const shift = shifts.find((s) => s.id === pick.shiftId) as EngineShift;
      byUser.set(pick.userId, [...(byUser.get(pick.userId) ?? []), shift]);
    }
    for (const list of byUser.values()) {
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          const a = list[i] as EngineShift;
          const b = list[j] as EngineShift;
          expect(a.start < b.end && b.start < a.end).toBe(false);
        }
      }
    }
    const seats = new Set(result.picks.map((p) => `${p.shiftId}:${p.userId}`));
    expect(seats.size).toBe(result.picks.length);
  });

  it('prefers whoever has the fewest shifts of that tag, then the fewest overall', () => {
    const shifts: EngineShift[] = [
      {
        id: 'm',
        tagId: 'morning',
        start: new Date(day0 + 8 * H),
        end: new Date(day0 + 16 * H),
        requiredStaffCount: 1,
        assignedUserIds: [],
      },
    ];
    const result = assignFairly({
      shifts,
      candidates: people(3),
      existing: [
        // u0 already has a morning; u1 has an evening; u2 has two evenings.
        {
          userId: 'u0',
          tagId: 'morning',
          start: new Date(day0 - 40 * H),
          end: new Date(day0 - 32 * H),
          inPeriod: true,
        },
        {
          userId: 'u1',
          tagId: 'evening',
          start: new Date(day0 - 30 * H),
          end: new Date(day0 - 22 * H),
          inPeriod: true,
        },
        {
          userId: 'u2',
          tagId: 'evening',
          start: new Date(day0 - 60 * H),
          end: new Date(day0 - 52 * H),
          inPeriod: true,
        },
        {
          userId: 'u2',
          tagId: 'evening',
          start: new Date(day0 - 80 * H),
          end: new Date(day0 - 72 * H),
          inPeriod: true,
        },
      ],
    });
    expect(result.picks).toEqual([{ shiftId: 'm', userId: 'u1' }]);
  });

  it('ignores assignments outside the period for fairness but still avoids their overlap', () => {
    const shift: EngineShift = {
      id: 'm',
      tagId: 'morning',
      start: new Date(day0 + 8 * H),
      end: new Date(day0 + 16 * H),
      requiredStaffCount: 1,
      assignedUserIds: [],
    };
    const result = assignFairly({
      shifts: [shift],
      candidates: people(2),
      existing: [
        {
          userId: 'u0',
          tagId: 'morning',
          start: new Date(day0 + 6 * H),
          end: new Date(day0 + 9 * H),
          inPeriod: false,
        },
      ],
    });
    expect(result.picks).toEqual([{ shiftId: 'm', userId: 'u1' }]);
  });

  it('rotates ties instead of always picking the same person first', () => {
    const shifts: EngineShift[] = [0, 1, 2, 3].map((d) => ({
      id: `n${d}`,
      tagId: 'night',
      start: new Date(day0 + d * 24 * H),
      end: new Date(day0 + d * 24 * H + 4 * H),
      requiredStaffCount: 1,
      assignedUserIds: [],
    }));
    const firstPick = (seed: number) =>
      assignFairly({ shifts, candidates: people(3), existing: [], rotationSeed: seed }).picks.map(
        (p) => p.userId,
      );
    expect(firstPick(0)).toEqual(['u0', 'u1', 'u2', 'u0']);
    expect(firstPick(1)).toEqual(['u1', 'u2', 'u0', 'u1']);
    expect(firstPick(2)).toEqual(['u2', 'u0', 'u1', 'u2']);
  });

  it('keeps people already on the shift and only fills the open seats', () => {
    const [first] = week(1, 3);
    const shift = { ...(first as EngineShift), assignedUserIds: ['u0'] };
    const result = assignFairly({ shifts: [shift], candidates: people(3), existing: [] });
    expect(result.picks.map((p) => p.userId).sort()).toEqual(['u1', 'u2']);
  });

  it('reports seats nobody can take', () => {
    const result = assignFairly({ shifts: week(1, 3), candidates: people(2), existing: [] });
    expect(result.unfilled).toEqual([
      expect.objectContaining({ shiftId: 'm0', openSeats: 1 }),
      expect.objectContaining({ shiftId: 'e0', openSeats: 1 }),
    ]);
    expect(
      assignFairly({ shifts: week(1), candidates: [], existing: [] }).unfilled[0]?.reason,
    ).toMatch(/no active/);
  });

  it('honours a minimum rest gap between shifts', () => {
    // Back-to-back morning and evening: with 8h rest nobody may work both.
    const result = assignFairly({
      shifts: week(1),
      candidates: people(1),
      existing: [],
      minRestMs: 8 * H,
    });
    expect(result.picks).toHaveLength(1);
    expect(result.unfilled).toHaveLength(1);
  });
});
