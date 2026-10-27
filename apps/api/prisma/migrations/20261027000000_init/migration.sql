-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'PHARMACY');

-- CreateEnum
CREATE TYPE "SwapStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "azureAdObjectId" TEXT,
    "email" VARCHAR(320) NOT NULL,
    "fullName" VARCHAR(200) NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'PHARMACY',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShiftTag" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "colorCode" CHAR(7) NOT NULL,
    "defaultStartTime" CHAR(5) NOT NULL,
    "defaultEndTime" CHAR(5) NOT NULL,
    "defaultRequiredStaff" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ShiftTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" UUID NOT NULL,
    "tagId" UUID NOT NULL,
    "startTime" TIMESTAMPTZ(3) NOT NULL,
    "endTime" TIMESTAMPTZ(3) NOT NULL,
    "requiredStaffCount" INTEGER NOT NULL,
    "recurrenceGroupId" UUID,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShiftAssignment" (
    "id" UUID NOT NULL,
    "shiftId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "isSwapped" BOOLEAN NOT NULL DEFAULT false,
    "swappedFromUserId" UUID,
    "reminderSent" BOOLEAN NOT NULL DEFAULT false,
    "assignedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShiftAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShiftSwapRequest" (
    "id" UUID NOT NULL,
    "requesterAssignmentId" UUID NOT NULL,
    "targetAssignmentId" UUID NOT NULL,
    "requesterId" UUID NOT NULL,
    "targetUserId" UUID NOT NULL,
    "status" "SwapStatus" NOT NULL DEFAULT 'PENDING',
    "actionToken" CHAR(64),
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "respondedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),

    CONSTRAINT "ShiftSwapRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_azureAdObjectId_key" ON "User"("azureAdObjectId");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_role_isActive_idx" ON "User"("role", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ShiftTag_name_key" ON "ShiftTag"("name");

-- CreateIndex
CREATE INDEX "Shift_startTime_endTime_idx" ON "Shift"("startTime", "endTime");

-- CreateIndex
CREATE INDEX "Shift_tagId_startTime_idx" ON "Shift"("tagId", "startTime");

-- CreateIndex
CREATE INDEX "Shift_recurrenceGroupId_idx" ON "Shift"("recurrenceGroupId");

-- CreateIndex
CREATE INDEX "ShiftAssignment_userId_idx" ON "ShiftAssignment"("userId");

-- CreateIndex
CREATE INDEX "ShiftAssignment_reminderSent_shiftId_idx" ON "ShiftAssignment"("reminderSent", "shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "ShiftAssignment_shiftId_userId_key" ON "ShiftAssignment"("shiftId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ShiftSwapRequest_actionToken_key" ON "ShiftSwapRequest"("actionToken");

-- CreateIndex
CREATE INDEX "ShiftSwapRequest_requesterId_status_idx" ON "ShiftSwapRequest"("requesterId", "status");

-- CreateIndex
CREATE INDEX "ShiftSwapRequest_targetUserId_status_idx" ON "ShiftSwapRequest"("targetUserId", "status");

-- CreateIndex
CREATE INDEX "ShiftSwapRequest_status_expiresAt_idx" ON "ShiftSwapRequest"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "ShiftSwapRequest_requesterAssignmentId_idx" ON "ShiftSwapRequest"("requesterAssignmentId");

-- CreateIndex
CREATE INDEX "ShiftSwapRequest_targetAssignmentId_idx" ON "ShiftSwapRequest"("targetAssignmentId");

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "ShiftTag"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftAssignment" ADD CONSTRAINT "ShiftAssignment_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftAssignment" ADD CONSTRAINT "ShiftAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftAssignment" ADD CONSTRAINT "ShiftAssignment_swappedFromUserId_fkey" FOREIGN KEY ("swappedFromUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftSwapRequest" ADD CONSTRAINT "ShiftSwapRequest_requesterAssignmentId_fkey" FOREIGN KEY ("requesterAssignmentId") REFERENCES "ShiftAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftSwapRequest" ADD CONSTRAINT "ShiftSwapRequest_targetAssignmentId_fkey" FOREIGN KEY ("targetAssignmentId") REFERENCES "ShiftAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftSwapRequest" ADD CONSTRAINT "ShiftSwapRequest_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftSwapRequest" ADD CONSTRAINT "ShiftSwapRequest_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Business-rule enforcement that Prisma's schema language cannot express.
-- The API validates every rule first and returns friendly errors; these are the
-- last line of defence against bugs, races and direct database writes.
-- Errors raised here use SQLSTATE 23514 (check_violation) or 23505
-- (unique_violation) so the API can map them to HTTP 409/400 responses.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- User
-- ---------------------------------------------------------------------------

-- Emails are unique regardless of case (Entra ID treats them case-insensitively).
CREATE UNIQUE INDEX "User_email_lower_key" ON "User" (lower("email"));

-- ---------------------------------------------------------------------------
-- ShiftTag
-- ---------------------------------------------------------------------------

ALTER TABLE "ShiftTag"
  ADD CONSTRAINT "ShiftTag_colorCode_check"
    CHECK ("colorCode" ~ '^#[0-9A-Fa-f]{6}$'),
  ADD CONSTRAINT "ShiftTag_defaultStartTime_check"
    CHECK ("defaultStartTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "ShiftTag_defaultEndTime_check"
    CHECK ("defaultEndTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "ShiftTag_defaultTimes_differ_check"
    CHECK ("defaultStartTime" <> "defaultEndTime"),
  ADD CONSTRAINT "ShiftTag_defaultRequiredStaff_check"
    CHECK ("defaultRequiredStaff" >= 1);

-- ---------------------------------------------------------------------------
-- Shift
-- ---------------------------------------------------------------------------

ALTER TABLE "Shift"
  ADD CONSTRAINT "Shift_time_range_check" CHECK ("endTime" > "startTime"),
  ADD CONSTRAINT "Shift_requiredStaffCount_check" CHECK ("requiredStaffCount" >= 1);

-- ---------------------------------------------------------------------------
-- ShiftAssignment: capacity (assigned seats <= requiredStaffCount)
-- ---------------------------------------------------------------------------

-- Locking the parent Shift row serialises concurrent inserts for the same
-- shift, so two transactions cannot both take the last open seat.
CREATE FUNCTION "enforce_shift_capacity"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_required INTEGER;
  v_assigned INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."shiftId" = OLD."shiftId" THEN
    RETURN NEW;
  END IF;

  SELECT "requiredStaffCount" INTO v_required
    FROM "Shift" WHERE "id" = NEW."shiftId" FOR UPDATE;

  SELECT count(*) INTO v_assigned
    FROM "ShiftAssignment" WHERE "shiftId" = NEW."shiftId";

  IF v_assigned + 1 > v_required THEN
    RAISE EXCEPTION 'Shift % is fully staffed (% of % seats filled)',
      NEW."shiftId", v_assigned, v_required
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ShiftAssignment_capacity_check';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "ShiftAssignment_capacity_trg"
  BEFORE INSERT OR UPDATE OF "shiftId" ON "ShiftAssignment"
  FOR EACH ROW EXECUTE FUNCTION "enforce_shift_capacity"();

-- An admin cannot lower a shift's headcount below the pharmacists already on it.
CREATE FUNCTION "enforce_required_staff_not_below_assigned"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_assigned INTEGER;
BEGIN
  SELECT count(*) INTO v_assigned
    FROM "ShiftAssignment" WHERE "shiftId" = NEW."id";

  IF NEW."requiredStaffCount" < v_assigned THEN
    RAISE EXCEPTION 'requiredStaffCount (%) cannot be lower than the % pharmacists already assigned to shift %',
      NEW."requiredStaffCount", v_assigned, NEW."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'Shift_requiredStaffCount_assigned_check';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "Shift_requiredStaffCount_trg"
  BEFORE UPDATE OF "requiredStaffCount" ON "Shift"
  FOR EACH ROW
  WHEN (NEW."requiredStaffCount" < OLD."requiredStaffCount")
  EXECUTE FUNCTION "enforce_required_staff_not_below_assigned"();

-- ---------------------------------------------------------------------------
-- ShiftAssignment: no pharmacist holds two time-overlapping assignments
-- ---------------------------------------------------------------------------

-- Deferred to COMMIT so that accepting a swap (two UPDATEs exchanging userId)
-- may pass through an intermediate state. A per-user transaction advisory lock
-- serialises the check so concurrent transactions cannot both slip through.
CREATE FUNCTION "assert_user_has_no_overlap"(p_user_id UUID) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_conflict RECORD;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ShiftAssignment.user:' || p_user_id::text, 0));

  SELECT a1."shiftId" AS shift_a, a2."shiftId" AS shift_b INTO v_conflict
    FROM "ShiftAssignment" a1
    JOIN "Shift" s1 ON s1."id" = a1."shiftId"
    JOIN "ShiftAssignment" a2 ON a2."userId" = a1."userId" AND a2."id" <> a1."id"
    JOIN "Shift" s2 ON s2."id" = a2."shiftId"
   WHERE a1."userId" = p_user_id
     AND s2."startTime" < s1."endTime"
     AND s2."endTime" > s1."startTime"
   LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'User % has overlapping assignments on shifts % and %',
      p_user_id, v_conflict.shift_a, v_conflict.shift_b
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ShiftAssignment_no_overlap_check';
  END IF;
END;
$$;

CREATE FUNCTION "enforce_assignment_no_overlap"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- The row may have been deleted again later in the same transaction.
  IF EXISTS (SELECT 1 FROM "ShiftAssignment" WHERE "id" = NEW."id") THEN
    PERFORM "assert_user_has_no_overlap"(NEW."userId");
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "ShiftAssignment_no_overlap_trg"
  AFTER INSERT OR UPDATE OF "userId", "shiftId" ON "ShiftAssignment"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "enforce_assignment_no_overlap"();

-- Moving or stretching a shift must not create an overlap for its assignees.
CREATE FUNCTION "enforce_shift_reschedule_no_overlap"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_user_id UUID;
BEGIN
  FOR v_user_id IN
    SELECT "userId" FROM "ShiftAssignment" WHERE "shiftId" = NEW."id"
  LOOP
    PERFORM "assert_user_has_no_overlap"(v_user_id);
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "Shift_reschedule_no_overlap_trg"
  AFTER UPDATE OF "startTime", "endTime" ON "Shift"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW."startTime" IS DISTINCT FROM OLD."startTime" OR NEW."endTime" IS DISTINCT FROM OLD."endTime")
  EXECUTE FUNCTION "enforce_shift_reschedule_no_overlap"();

-- ---------------------------------------------------------------------------
-- ShiftAssignment: one-level swap lock
-- ---------------------------------------------------------------------------

CREATE FUNCTION "enforce_one_level_swap"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."isSwapped" AND NOT NEW."isSwapped" THEN
    RAISE EXCEPTION 'Assignment % has been swapped and cannot be unlocked', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ShiftAssignment_swap_lock_check';
  END IF;

  IF OLD."isSwapped" AND NEW."userId" <> OLD."userId" THEN
    RAISE EXCEPTION 'Shifts that have already been swapped once cannot be swapped again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ShiftAssignment_swap_lock_check';
  END IF;

  IF NOT OLD."isSwapped" AND NEW."isSwapped" THEN
    IF NEW."userId" = OLD."userId" OR NEW."swappedFromUserId" IS DISTINCT FROM OLD."userId" THEN
      RAISE EXCEPTION 'Marking assignment % as swapped requires changing its assignee and recording the original assignee in swappedFromUserId', OLD."id"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ShiftAssignment_swap_lock_check';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "ShiftAssignment_one_level_swap_trg"
  BEFORE UPDATE OF "isSwapped", "userId" ON "ShiftAssignment"
  FOR EACH ROW EXECUTE FUNCTION "enforce_one_level_swap"();

-- The audit trail never points at the current assignee.
ALTER TABLE "ShiftAssignment"
  ADD CONSTRAINT "ShiftAssignment_swappedFrom_differs_check"
    CHECK ("swappedFromUserId" IS NULL OR "swappedFromUserId" <> "userId");

-- ---------------------------------------------------------------------------
-- ShiftSwapRequest
-- ---------------------------------------------------------------------------

ALTER TABLE "ShiftSwapRequest"
  ADD CONSTRAINT "ShiftSwapRequest_distinct_assignments_check"
    CHECK ("requesterAssignmentId" <> "targetAssignmentId"),
  ADD CONSTRAINT "ShiftSwapRequest_distinct_users_check"
    CHECK ("requesterId" <> "targetUserId"),
  -- The email action token exists only while the request is PENDING.
  ADD CONSTRAINT "ShiftSwapRequest_actionToken_status_check"
    CHECK (("status" = 'PENDING') = ("actionToken" IS NOT NULL)),
  ADD CONSTRAINT "ShiftSwapRequest_cancelledAt_status_check"
    CHECK (("status" = 'CANCELLED') = ("cancelledAt" IS NOT NULL)),
  ADD CONSTRAINT "ShiftSwapRequest_respondedAt_status_check"
    CHECK (("status" IN ('ACCEPTED', 'DECLINED')) = ("respondedAt" IS NOT NULL));

-- An assignment can be the requester side of only one PENDING request, and the
-- target side of only one PENDING request. (The API also rejects an assignment
-- that is PENDING on the opposite side.)
CREATE UNIQUE INDEX "ShiftSwapRequest_pending_requester_assignment_key"
  ON "ShiftSwapRequest" ("requesterAssignmentId") WHERE "status" = 'PENDING';
CREATE UNIQUE INDEX "ShiftSwapRequest_pending_target_assignment_key"
  ON "ShiftSwapRequest" ("targetAssignmentId") WHERE "status" = 'PENDING';

-- A new request must describe two real, unswapped assignments on different
-- shifts, owned by the users it names.
CREATE FUNCTION "enforce_swap_request_integrity"() RETURNS trigger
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

  IF v_req."isSwapped" OR v_tgt."isSwapped" THEN
    RAISE EXCEPTION 'Shifts that have already been swapped once cannot be swapped again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ShiftSwapRequest_integrity_check';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "ShiftSwapRequest_integrity_trg"
  BEFORE INSERT ON "ShiftSwapRequest"
  FOR EACH ROW EXECUTE FUNCTION "enforce_swap_request_integrity"();
