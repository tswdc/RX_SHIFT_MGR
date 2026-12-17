-- RX Shift Manager: MySQL 8+ / MariaDB 10.6+ baseline.
--
-- This is the final state of the PostgreSQL migration history (prisma/migrations)
-- expressed for MySQL. Tables, indexes and foreign keys are what
-- `prisma migrate diff` generates from prisma/mysql/schema.prisma; the section
-- after them re-creates the business-rule enforcement that the PostgreSQL
-- migrations implement with CHECK constraints, partial unique indexes and
-- plpgsql triggers.
--
-- Differences from PostgreSQL, all deliberate:
--  * Triggers report violations with SQLSTATE '45000' and MYSQL_ERRNO 3819
--    (the code MySQL uses for CHECK violations) so the API maps both the same way.
--  * Partial unique indexes are emulated with a virtual generated column that
--    is NULL (hence unconstrained) unless the row is PENDING, in a composite unique index.
--  * Email uniqueness is already case-insensitive (utf8mb4_unicode_ci), so there
--    is no lower("email") index.
--  * CHECKs that touch a column with a CASCADE / SET NULL foreign key are
--    triggers, because MySQL refuses such CHECKs (error 3823).
--  * MySQL has no deferred constraint triggers, so "no pharmacist holds two
--    overlapping assignments" is NOT enforced in the database here; the API
--    validates it (and serialises writers with row locks) instead.

-- CreateTable
CREATE TABLE `User` (
    `id` CHAR(36) NOT NULL,
    `azureAdObjectId` VARCHAR(191) NULL,
    `email` VARCHAR(320) NOT NULL,
    `fullName` VARCHAR(200) NOT NULL,
    `role` ENUM('ADMIN', 'PHARMACY') NOT NULL DEFAULT 'PHARMACY',
    `worksShifts` BOOLEAN NOT NULL DEFAULT true,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `jobTitle` VARCHAR(200) NULL,
    `department` VARCHAR(200) NULL,
    `companyName` VARCHAR(200) NULL,
    `onPremisesSamAccountName` VARCHAR(200) NULL,
    `directoryProfile` JSON NULL,
    `profileSyncedAt` DATETIME(3) NULL,
    `termsVersion` VARCHAR(32) NULL,
    `termsAcceptedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `User_azureAdObjectId_key`(`azureAdObjectId`),
    UNIQUE INDEX `User_email_key`(`email`),
    INDEX `User_role_isActive_idx`(`role`, `isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ShiftTag` (
    `id` CHAR(36) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `colorCode` CHAR(7) NOT NULL,
    `defaultStartTime` CHAR(5) NOT NULL,
    `defaultEndTime` CHAR(5) NOT NULL,
    `defaultRequiredStaff` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ShiftTag_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Shift` (
    `id` CHAR(36) NOT NULL,
    `tagId` CHAR(36) NOT NULL,
    `startTime` DATETIME(3) NOT NULL,
    `endTime` DATETIME(3) NOT NULL,
    `requiredStaffCount` INTEGER NOT NULL,
    `recurrenceGroupId` CHAR(36) NULL,
    `notes` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Shift_startTime_endTime_idx`(`startTime`, `endTime`),
    INDEX `Shift_tagId_startTime_idx`(`tagId`, `startTime`),
    INDEX `Shift_recurrenceGroupId_idx`(`recurrenceGroupId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ShiftAssignment` (
    `id` CHAR(36) NOT NULL,
    `shiftId` CHAR(36) NOT NULL,
    `userId` CHAR(36) NOT NULL,
    `isSwapped` BOOLEAN NOT NULL DEFAULT false,
    `swappedFromUserId` CHAR(36) NULL,
    `reminderSent` BOOLEAN NOT NULL DEFAULT false,
    `assignedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ShiftAssignment_userId_idx`(`userId`),
    INDEX `ShiftAssignment_reminderSent_shiftId_idx`(`reminderSent`, `shiftId`),
    UNIQUE INDEX `ShiftAssignment_shiftId_userId_key`(`shiftId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ShiftSwapRequest` (
    `id` CHAR(36) NOT NULL,
    `requesterAssignmentId` CHAR(36) NOT NULL,
    `targetAssignmentId` CHAR(36) NOT NULL,
    `requesterId` CHAR(36) NOT NULL,
    `targetUserId` CHAR(36) NOT NULL,
    `status` ENUM('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED') NOT NULL DEFAULT 'PENDING',
    `actionToken` CHAR(64) NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `respondedAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,

    UNIQUE INDEX `ShiftSwapRequest_actionToken_key`(`actionToken`),
    INDEX `ShiftSwapRequest_requesterId_status_idx`(`requesterId`, `status`),
    INDEX `ShiftSwapRequest_targetUserId_status_idx`(`targetUserId`, `status`),
    INDEX `ShiftSwapRequest_status_expiresAt_idx`(`status`, `expiresAt`),
    INDEX `ShiftSwapRequest_requesterAssignmentId_idx`(`requesterAssignmentId`),
    INDEX `ShiftSwapRequest_targetAssignmentId_idx`(`targetAssignmentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `UserOAuthToken` (
    `id` CHAR(36) NOT NULL,
    `userId` CHAR(36) NOT NULL,
    `encryptedRefreshToken` TEXT NOT NULL,
    `iv` CHAR(24) NOT NULL,
    `authTag` CHAR(32) NOT NULL,
    `scope` VARCHAR(1000) NOT NULL,
    `lastRefreshedAt` DATETIME(3) NOT NULL,
    `isRevoked` BOOLEAN NOT NULL DEFAULT false,
    `revocationReason` VARCHAR(2000) NULL,
    `revokedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `UserOAuthToken_userId_key`(`userId`),
    UNIQUE INDEX `UserOAuthToken_iv_key`(`iv`),
    INDEX `UserOAuthToken_isRevoked_idx`(`isRevoked`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EmailNotificationLog` (
    `id` CHAR(36) NOT NULL,
    `notificationType` ENUM('SWAP_REQUEST', 'SWAP_RESPONSE', 'SWAP_CANCELLED', 'SHIFT_REMINDER', 'ADMIN_BROADCAST') NOT NULL,
    `senderUserId` CHAR(36) NULL,
    `recipientEmail` VARCHAR(320) NOT NULL,
    `subject` VARCHAR(998) NOT NULL,
    `providerUsed` ENUM('GRAPH_API_DELEGATED', 'GRAPH_API_APP', 'SMTP_FALLBACK') NOT NULL,
    `deliveryStatus` ENUM('QUEUED', 'SENT', 'FAILED', 'RETRYING') NOT NULL DEFAULT 'QUEUED',
    `attempts` INTEGER NOT NULL DEFAULT 1,
    `providerMessageId` VARCHAR(998) NULL,
    `errorMessage` TEXT NULL,
    `idempotencyKey` CHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `EmailNotificationLog_idempotencyKey_key`(`idempotencyKey`),
    INDEX `EmailNotificationLog_senderUserId_createdAt_idx`(`senderUserId`, `createdAt`),
    INDEX `EmailNotificationLog_deliveryStatus_createdAt_idx`(`deliveryStatus`, `createdAt`),
    INDEX `EmailNotificationLog_notificationType_createdAt_idx`(`notificationType`, `createdAt`),
    INDEX `EmailNotificationLog_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AuditLog` (
    `id` CHAR(36) NOT NULL,
    `userId` CHAR(36) NULL,
    `actorEmail` VARCHAR(320) NOT NULL,
    `actorName` VARCHAR(200) NOT NULL,
    `action` VARCHAR(120) NOT NULL,
    `entityId` VARCHAR(64) NULL,
    `statusCode` INTEGER NULL,
    `ipAddress` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AuditLog_createdAt_idx`(`createdAt` DESC),
    INDEX `AuditLog_userId_createdAt_idx`(`userId`, `createdAt` DESC),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Shift` ADD CONSTRAINT `Shift_tagId_fkey` FOREIGN KEY (`tagId`) REFERENCES `ShiftTag`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShiftAssignment` ADD CONSTRAINT `ShiftAssignment_shiftId_fkey` FOREIGN KEY (`shiftId`) REFERENCES `Shift`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShiftAssignment` ADD CONSTRAINT `ShiftAssignment_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShiftAssignment` ADD CONSTRAINT `ShiftAssignment_swappedFromUserId_fkey` FOREIGN KEY (`swappedFromUserId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShiftSwapRequest` ADD CONSTRAINT `ShiftSwapRequest_requesterAssignmentId_fkey` FOREIGN KEY (`requesterAssignmentId`) REFERENCES `ShiftAssignment`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShiftSwapRequest` ADD CONSTRAINT `ShiftSwapRequest_targetAssignmentId_fkey` FOREIGN KEY (`targetAssignmentId`) REFERENCES `ShiftAssignment`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShiftSwapRequest` ADD CONSTRAINT `ShiftSwapRequest_requesterId_fkey` FOREIGN KEY (`requesterId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShiftSwapRequest` ADD CONSTRAINT `ShiftSwapRequest_targetUserId_fkey` FOREIGN KEY (`targetUserId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `UserOAuthToken` ADD CONSTRAINT `UserOAuthToken_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `EmailNotificationLog` ADD CONSTRAINT `EmailNotificationLog_senderUserId_fkey` FOREIGN KEY (`senderUserId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AuditLog` ADD CONSTRAINT `AuditLog_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;


-- =============================================================================
-- Business-rule enforcement
-- =============================================================================

-- ShiftTag ---------------------------------------------------------------------
-- CAST ... AS BINARY makes the patterns case-sensitive under the ci collation.
ALTER TABLE `ShiftTag`
  ADD CONSTRAINT `ShiftTag_colorCode_check`
    CHECK (CAST(`colorCode` AS BINARY) REGEXP '^#[0-9A-Fa-f]{6}$'),
  ADD CONSTRAINT `ShiftTag_defaultStartTime_check`
    CHECK (`defaultStartTime` REGEXP '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT `ShiftTag_defaultEndTime_check`
    CHECK (`defaultEndTime` REGEXP '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT `ShiftTag_defaultTimes_differ_check`
    CHECK (`defaultStartTime` <> `defaultEndTime`),
  ADD CONSTRAINT `ShiftTag_defaultRequiredStaff_check`
    CHECK (`defaultRequiredStaff` >= 1);

-- Shift ------------------------------------------------------------------------
ALTER TABLE `Shift`
  ADD CONSTRAINT `Shift_time_range_check` CHECK (`endTime` > `startTime`),
  ADD CONSTRAINT `Shift_requiredStaffCount_check` CHECK (`requiredStaffCount` >= 1);

-- An admin cannot lower a shift's headcount below the pharmacists already on it.
CREATE TRIGGER `Shift_requiredStaffCount_trg`
  BEFORE UPDATE ON `Shift`
  FOR EACH ROW
BEGIN
  DECLARE v_assigned INT;
  IF NEW.`requiredStaffCount` < OLD.`requiredStaffCount` THEN
    SELECT COUNT(*) INTO v_assigned FROM `ShiftAssignment` WHERE `shiftId` = NEW.`id`;
    IF NEW.`requiredStaffCount` < v_assigned THEN
      SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
        MESSAGE_TEXT = 'requiredStaffCount cannot be lower than the number of pharmacists already assigned (Shift_requiredStaffCount_assigned_check)';
    END IF;
  END IF;
END;

-- ShiftAssignment: capacity ------------------------------------------------------
-- Locking the parent Shift row serialises concurrent inserts for the same shift,
-- so two transactions cannot both take the last open seat.
CREATE TRIGGER `ShiftAssignment_capacity_ins_trg`
  BEFORE INSERT ON `ShiftAssignment`
  FOR EACH ROW
BEGIN
  DECLARE v_required INT;
  DECLARE v_assigned INT;
  SELECT `requiredStaffCount` INTO v_required FROM `Shift` WHERE `id` = NEW.`shiftId` FOR UPDATE;
  SELECT COUNT(*) INTO v_assigned FROM `ShiftAssignment` WHERE `shiftId` = NEW.`shiftId`;
  IF v_assigned + 1 > v_required THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'Shift is fully staffed (ShiftAssignment_capacity_check)';
  END IF;
  IF NEW.`swappedFromUserId` IS NOT NULL AND NEW.`swappedFromUserId` = NEW.`userId` THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'swappedFromUserId must differ from userId (ShiftAssignment_swappedFrom_differs_check)';
  END IF;
END;

-- ShiftAssignment: swap marker rules, capacity on move ----------------------------
CREATE TRIGGER `ShiftAssignment_upd_trg`
  BEFORE UPDATE ON `ShiftAssignment`
  FOR EACH ROW
BEGIN
  DECLARE v_required INT;
  DECLARE v_assigned INT;

  IF NEW.`shiftId` <> OLD.`shiftId` THEN
    SELECT `requiredStaffCount` INTO v_required FROM `Shift` WHERE `id` = NEW.`shiftId` FOR UPDATE;
    SELECT COUNT(*) INTO v_assigned FROM `ShiftAssignment` WHERE `shiftId` = NEW.`shiftId`;
    IF v_assigned + 1 > v_required THEN
      SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
        MESSAGE_TEXT = 'Shift is fully staffed (ShiftAssignment_capacity_check)';
    END IF;
  END IF;

  IF NEW.`swappedFromUserId` IS NOT NULL AND NEW.`swappedFromUserId` = NEW.`userId` THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'swappedFromUserId must differ from userId (ShiftAssignment_swappedFrom_differs_check)';
  END IF;

  IF OLD.`isSwapped` AND NOT NEW.`isSwapped` THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'A swapped assignment cannot have its swapped marker cleared (ShiftAssignment_swap_lock_check)';
  END IF;

  -- Changing the assignee of a swapped assignment must record who held it before.
  IF NEW.`isSwapped` AND NEW.`userId` <> OLD.`userId`
     AND NOT (NEW.`swappedFromUserId` <=> OLD.`userId`) THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'Swapping an assignment requires recording the original assignee in swappedFromUserId (ShiftAssignment_swap_lock_check)';
  END IF;

  -- Marking an assignment as swapped requires an actual change of assignee.
  IF NOT OLD.`isSwapped` AND NEW.`isSwapped` AND NEW.`userId` = OLD.`userId` THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'Marking an assignment as swapped requires changing its assignee (ShiftAssignment_swap_lock_check)';
  END IF;
END;

-- ShiftSwapRequest ---------------------------------------------------------------
ALTER TABLE `ShiftSwapRequest`
  -- The email action token exists only while the request is PENDING.
  ADD CONSTRAINT `ShiftSwapRequest_actionToken_status_check`
    CHECK ((`status` = 'PENDING') = (`actionToken` IS NOT NULL)),
  ADD CONSTRAINT `ShiftSwapRequest_cancelledAt_status_check`
    CHECK ((`status` = 'CANCELLED') = (`cancelledAt` IS NOT NULL)),
  ADD CONSTRAINT `ShiftSwapRequest_respondedAt_status_check`
    CHECK ((`status` IN ('ACCEPTED', 'DECLINED')) = (`respondedAt` IS NOT NULL));

-- An assignment can be the requester side of only one PENDING request, and the
-- target side of only one PENDING request. NULLs never collide in a unique index.
-- (The generated column depends on `status` only: MariaDB rejects generated
-- columns built from columns that have CASCADE foreign keys.)
ALTER TABLE `ShiftSwapRequest`
  ADD COLUMN `isPending` TINYINT GENERATED ALWAYS AS (IF(`status` = 'PENDING', 1, NULL)) VIRTUAL,
  ADD UNIQUE INDEX `ShiftSwapRequest_pending_requester_assignment_key` (`requesterAssignmentId`, `isPending`),
  ADD UNIQUE INDEX `ShiftSwapRequest_pending_target_assignment_key` (`targetAssignmentId`, `isPending`);

-- A new request must describe two real assignments on different shifts, owned by
-- the users it names, and must not pair a person or assignment with itself.
-- Ids are read with subselects rather than into trigger variables: a variable
-- takes the database's default collation, which differs from the tables'
-- (utf8mb4_unicode_ci) and makes the comparison fail with "illegal mix of collations".
CREATE TRIGGER `ShiftSwapRequest_integrity_ins_trg`
  BEFORE INSERT ON `ShiftSwapRequest`
  FOR EACH ROW
BEGIN
  IF NEW.`requesterAssignmentId` = NEW.`targetAssignmentId` THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'A swap needs two different assignments (ShiftSwapRequest_distinct_assignments_check)';
  END IF;
  IF NEW.`requesterId` = NEW.`targetUserId` THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'A swap needs two different users (ShiftSwapRequest_distinct_users_check)';
  END IF;

  IF NOT COALESCE((SELECT `userId` = NEW.`requesterId` FROM `ShiftAssignment` WHERE `id` = NEW.`requesterAssignmentId`), FALSE)
     OR NOT COALESCE((SELECT `userId` = NEW.`targetUserId` FROM `ShiftAssignment` WHERE `id` = NEW.`targetAssignmentId`), FALSE) THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'Swap request users do not match the assignments they reference (ShiftSwapRequest_integrity_check)';
  END IF;
  IF (SELECT `shiftId` FROM `ShiftAssignment` WHERE `id` = NEW.`requesterAssignmentId`)
     = (SELECT `shiftId` FROM `ShiftAssignment` WHERE `id` = NEW.`targetAssignmentId`) THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'A swap must involve two different shifts (ShiftSwapRequest_integrity_check)';
  END IF;
END;

CREATE TRIGGER `ShiftSwapRequest_distinct_upd_trg`
  BEFORE UPDATE ON `ShiftSwapRequest`
  FOR EACH ROW
BEGIN
  IF NEW.`requesterAssignmentId` = NEW.`targetAssignmentId` THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'A swap needs two different assignments (ShiftSwapRequest_distinct_assignments_check)';
  END IF;
  IF NEW.`requesterId` = NEW.`targetUserId` THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'A swap needs two different users (ShiftSwapRequest_distinct_users_check)';
  END IF;
END;

-- UserOAuthToken -----------------------------------------------------------------
ALTER TABLE `UserOAuthToken`
  ADD CONSTRAINT `UserOAuthToken_iv_check`
    CHECK (CAST(`iv` AS BINARY) REGEXP '^[0-9a-f]{24}$'),
  ADD CONSTRAINT `UserOAuthToken_authTag_check`
    CHECK (CAST(`authTag` AS BINARY) REGEXP '^[0-9a-f]{32}$'),
  ADD CONSTRAINT `UserOAuthToken_encryptedRefreshToken_check`
    CHECK (CAST(`encryptedRefreshToken` AS BINARY) REGEXP '^[A-Za-z0-9+/]+=?=?$'),
  ADD CONSTRAINT `UserOAuthToken_scope_check`
    CHECK (TRIM(`scope`) <> ''),
  ADD CONSTRAINT `UserOAuthToken_revocation_check`
    CHECK (
      (`isRevoked` AND `revocationReason` IS NOT NULL AND `revokedAt` IS NOT NULL)
      OR (NOT `isRevoked` AND `revocationReason` IS NULL AND `revokedAt` IS NULL)
    );

CREATE TRIGGER `UserOAuthToken_fresh_iv_trg`
  BEFORE UPDATE ON `UserOAuthToken`
  FOR EACH ROW
BEGIN
  IF NEW.`iv` = OLD.`iv`
     AND (NOT (NEW.`encryptedRefreshToken` <=> OLD.`encryptedRefreshToken`)
          OR NOT (NEW.`authTag` <=> OLD.`authTag`)) THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'A re-encrypted refresh token must use a new IV (UserOAuthToken_fresh_iv_check)';
  END IF;
END;

-- EmailNotificationLog -----------------------------------------------------------
ALTER TABLE `EmailNotificationLog`
  ADD CONSTRAINT `EmailNotificationLog_attempts_check`
    CHECK (`attempts` >= 1),
  ADD CONSTRAINT `EmailNotificationLog_failed_error_check`
    CHECK (`deliveryStatus` <> 'FAILED' OR `errorMessage` IS NOT NULL),
  ADD CONSTRAINT `EmailNotificationLog_idempotencyKey_check`
    CHECK (`idempotencyKey` IS NULL OR CAST(`idempotencyKey` AS BINARY) REGEXP '^[0-9a-f]{64}$'),
  ADD CONSTRAINT `EmailNotificationLog_recipientEmail_check`
    CHECK (LOCATE('@', `recipientEmail`) > 1);

-- Delegated Graph mail must name the mailbox owner once the row becomes SENT.
CREATE TRIGGER `EmailNotificationLog_delegated_sender_ins_trg`
  BEFORE INSERT ON `EmailNotificationLog`
  FOR EACH ROW
BEGIN
  IF NEW.`providerUsed` = 'GRAPH_API_DELEGATED' AND NEW.`deliveryStatus` = 'SENT'
     AND NEW.`senderUserId` IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'Delegated Graph mail must name the user whose mailbox sent it (EmailNotificationLog_delegated_sender_check)';
  END IF;
END;

CREATE TRIGGER `EmailNotificationLog_delegated_sender_upd_trg`
  BEFORE UPDATE ON `EmailNotificationLog`
  FOR EACH ROW
BEGIN
  IF NEW.`providerUsed` = 'GRAPH_API_DELEGATED' AND NEW.`deliveryStatus` = 'SENT'
     AND NEW.`senderUserId` IS NULL AND OLD.`deliveryStatus` <> 'SENT' THEN
    SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = 3819,
      MESSAGE_TEXT = 'Delegated Graph mail must name the user whose mailbox sent it (EmailNotificationLog_delegated_sender_check)';
  END IF;
END;
