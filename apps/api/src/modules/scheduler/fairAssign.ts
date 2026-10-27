import { overlaps } from '../../lib/time';

/**
 * Pure fair-distribution engine (no I/O), so it can be unit-tested exhaustively.
 *
 * Seats are filled chronologically. For each open seat the eligible
 * pharmacists (not already on the shift, no overlapping assignment, respecting
 * the minimum rest gap) are ranked by:
 *   1. fewest shifts with this shift's tag in the period (Morning/Evening fairness),
 *   2. fewest shifts in total in the period (workload fairness),
 *   3. round-robin rotation (seeded per period), so ties do not always go to
 *      the same person.
 * Tallies and busy windows are updated after every pick.
 */

export interface EngineShift {
  id: string;
  tagId: string;
  start: Date;
  end: Date;
  requiredStaffCount: number;
  assignedUserIds: string[];
}

export interface EngineCandidate {
  id: string;
}

export interface EngineExistingAssignment {
  userId: string;
  tagId: string;
  start: Date;
  end: Date;
  /** Counts toward fairness tallies (its shift starts inside the target period). */
  inPeriod: boolean;
}

export interface EngineInput {
  /** Shifts whose open seats should be filled. */
  shifts: EngineShift[];
  /** Active PHARMACY users. */
  candidates: EngineCandidate[];
  /** Every current assignment of the candidates near the period (tallies + overlap checks). */
  existing: EngineExistingAssignment[];
  minRestMs?: number;
  /**
   * Where the round-robin starts. Defaults to a hash of the first shift's id,
   * so each period starts the rotation with a different pharmacist.
   */
  rotationSeed?: number;
}

export interface EnginePick {
  shiftId: string;
  userId: string;
}

export interface EngineUnfilled {
  shiftId: string;
  openSeats: number;
  reason: string;
}

export interface Tally {
  byTag: Map<string, number>;
  total: number;
}

export interface EngineResult {
  picks: EnginePick[];
  unfilled: EngineUnfilled[];
  tallies: Map<string, Tally>;
  seatsConsidered: number;
}

export function assignFairly(input: EngineInput): EngineResult {
  const gap = input.minRestMs ?? 0;
  const candidates = [...input.candidates].sort((a, b) => a.id.localeCompare(b.id));
  const indexOf = new Map(candidates.map((c, i) => [c.id, i]));
  const n = candidates.length;

  const tallies = new Map<string, Tally>(
    candidates.map((c) => [c.id, { byTag: new Map(), total: 0 }]),
  );
  const busy = new Map<string, { start: Date; end: Date }[]>(candidates.map((c) => [c.id, []]));

  for (const a of input.existing) {
    busy.get(a.userId)?.push({ start: a.start, end: a.end });
    const tally = tallies.get(a.userId);
    if (tally && a.inPeriod) {
      tally.byTag.set(a.tagId, (tally.byTag.get(a.tagId) ?? 0) + 1);
      tally.total += 1;
    }
  }

  const shifts = [...input.shifts].sort(
    (a, b) => a.start.getTime() - b.start.getTime() || a.id.localeCompare(b.id),
  );
  const picks: EnginePick[] = [];
  const unfilled: EngineUnfilled[] = [];
  let rotation = n === 0 ? 0 : (input.rotationSeed ?? stableHash(shifts[0]?.id ?? '')) % n;
  let seatsConsidered = 0;

  for (const shift of shifts) {
    const openSeats = shift.requiredStaffCount - shift.assignedUserIds.length;
    if (openSeats <= 0) continue;
    seatsConsidered += openSeats;
    const onShift = new Set(shift.assignedUserIds);

    for (let seat = 0; seat < openSeats; seat += 1) {
      const eligible = candidates.filter(
        (c) =>
          !onShift.has(c.id) &&
          !(busy.get(c.id) ?? []).some((w) =>
            overlaps(w.start, w.end, shift.start, shift.end, gap),
          ),
      );
      if (eligible.length === 0) {
        unfilled.push({
          shiftId: shift.id,
          openSeats: openSeats - seat,
          reason:
            n === 0
              ? 'There are no active pharmacy staff'
              : 'Every active pharmacist is already on this shift or busy at an overlapping time',
        });
        break;
      }

      const rank = (id: string) => ((indexOf.get(id) ?? 0) - rotation + n) % n;
      eligible.sort((a, b) => {
        const ta = tallies.get(a.id) as Tally;
        const tb = tallies.get(b.id) as Tally;
        return (
          (ta.byTag.get(shift.tagId) ?? 0) - (tb.byTag.get(shift.tagId) ?? 0) ||
          ta.total - tb.total ||
          rank(a.id) - rank(b.id)
        );
      });

      const chosen = eligible[0] as EngineCandidate;
      picks.push({ shiftId: shift.id, userId: chosen.id });
      onShift.add(chosen.id);
      busy.get(chosen.id)?.push({ start: shift.start, end: shift.end });
      const tally = tallies.get(chosen.id) as Tally;
      tally.byTag.set(shift.tagId, (tally.byTag.get(shift.tagId) ?? 0) + 1);
      tally.total += 1;
      rotation = ((indexOf.get(chosen.id) ?? 0) + 1) % n;
    }
  }

  return { picks, unfilled, tallies, seatsConsidered };
}

function stableHash(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  return hash;
}
