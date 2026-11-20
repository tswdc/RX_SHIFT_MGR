-- A shift may now be swapped more than once. The limit moved from the
-- assignment (one swap, then locked) to the person (a configurable number of
-- swaps per month, enforced by the API from the ACCEPTED swap history).
-- "isSwapped" stays as a marker that the assignment changed hands at least
-- once; "swappedFromUserId" records the previous assignee of the latest swap.

CREATE OR REPLACE FUNCTION "enforce_one_level_swap"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."isSwapped" AND NOT NEW."isSwapped" THEN
    RAISE EXCEPTION 'Assignment % has been swapped and the marker cannot be cleared', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ShiftAssignment_swap_lock_check';
  END IF;

  -- Changing the assignee of a swapped assignment must record who held it before.
  IF NEW."isSwapped" AND NEW."userId" <> OLD."userId"
     AND NEW."swappedFromUserId" IS DISTINCT FROM OLD."userId" THEN
    RAISE EXCEPTION 'Swapping assignment % requires recording the original assignee in swappedFromUserId', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ShiftAssignment_swap_lock_check';
  END IF;

  -- Marking an assignment as swapped requires an actual change of assignee.
  IF NOT OLD."isSwapped" AND NEW."isSwapped" AND NEW."userId" = OLD."userId" THEN
    RAISE EXCEPTION 'Marking assignment % as swapped requires changing its assignee', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ShiftAssignment_swap_lock_check';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "enforce_swap_request_integrity"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_req "ShiftAssignment"%ROWTYPE;
  v_tgt "ShiftAssignment"%ROWTYPE;
BEGIN
  SELECT * INTO v_req FROM "ShiftAssignment" WHERE "id" = NEW."requesterAssignmentId";
  SELECT * INTO v_tgt FROM "ShiftAssignment" WHERE "id" = NEW."targetAssignmentId";

  IF v_req."userId" <> NEW."requesterId" OR v_tgt."userId" <> NEW."targetUserId" THEN
    RAISE EXCEPTION 'Swap request users do not match the assignments they reference'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ShiftSwapRequest_integrity_check';
  END IF;

  IF v_req."shiftId" = v_tgt."shiftId" THEN
    RAISE EXCEPTION 'A swap must involve two different shifts'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ShiftSwapRequest_integrity_check';
  END IF;

  RETURN NEW;
END;
$$;
