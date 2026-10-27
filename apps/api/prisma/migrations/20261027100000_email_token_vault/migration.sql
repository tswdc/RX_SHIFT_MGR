-- CreateEnum
CREATE TYPE "EmailNotificationType" AS ENUM ('SWAP_REQUEST', 'SWAP_RESPONSE', 'SWAP_CANCELLED', 'SHIFT_REMINDER', 'ADMIN_BROADCAST');

-- CreateEnum
CREATE TYPE "EmailProvider" AS ENUM ('GRAPH_API_DELEGATED', 'GRAPH_API_APP', 'SMTP_FALLBACK');

-- CreateEnum
CREATE TYPE "EmailDeliveryStatus" AS ENUM ('QUEUED', 'SENT', 'FAILED', 'RETRYING');

-- CreateTable
CREATE TABLE "UserOAuthToken" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "encryptedRefreshToken" TEXT NOT NULL,
    "iv" CHAR(24) NOT NULL,
    "authTag" CHAR(32) NOT NULL,
    "scope" VARCHAR(1000) NOT NULL,
    "lastRefreshedAt" TIMESTAMPTZ(3) NOT NULL,
    "isRevoked" BOOLEAN NOT NULL DEFAULT false,
    "revocationReason" VARCHAR(2000),
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UserOAuthToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailNotificationLog" (
    "id" UUID NOT NULL,
    "notificationType" "EmailNotificationType" NOT NULL,
    "senderUserId" UUID,
    "recipientEmail" VARCHAR(320) NOT NULL,
    "subject" VARCHAR(998) NOT NULL,
    "providerUsed" "EmailProvider" NOT NULL,
    "deliveryStatus" "EmailDeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "providerMessageId" VARCHAR(998),
    "errorMessage" TEXT,
    "idempotencyKey" CHAR(64),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EmailNotificationLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UserOAuthToken_userId_key" ON "UserOAuthToken"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "UserOAuthToken_iv_key" ON "UserOAuthToken"("iv");

-- CreateIndex
CREATE INDEX "UserOAuthToken_isRevoked_idx" ON "UserOAuthToken"("isRevoked");

-- CreateIndex
CREATE UNIQUE INDEX "EmailNotificationLog_idempotencyKey_key" ON "EmailNotificationLog"("idempotencyKey");

-- CreateIndex
CREATE INDEX "EmailNotificationLog_senderUserId_createdAt_idx" ON "EmailNotificationLog"("senderUserId", "createdAt");

-- CreateIndex
CREATE INDEX "EmailNotificationLog_deliveryStatus_createdAt_idx" ON "EmailNotificationLog"("deliveryStatus", "createdAt");

-- CreateIndex
CREATE INDEX "EmailNotificationLog_notificationType_createdAt_idx" ON "EmailNotificationLog"("notificationType", "createdAt");

-- CreateIndex
CREATE INDEX "EmailNotificationLog_createdAt_idx" ON "EmailNotificationLog"("createdAt");

-- AddForeignKey
ALTER TABLE "UserOAuthToken" ADD CONSTRAINT "UserOAuthToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailNotificationLog" ADD CONSTRAINT "EmailNotificationLog_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- =============================================================================
-- Business-rule enforcement that Prisma's schema language cannot express.
-- Errors raised here use SQLSTATE 23514 (check_violation), as in the init
-- migration.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- UserOAuthToken: shape of the AES-256-GCM envelope
-- ---------------------------------------------------------------------------

ALTER TABLE "UserOAuthToken"
  ADD CONSTRAINT "UserOAuthToken_iv_check"
    CHECK ("iv" ~ '^[0-9a-f]{24}$'),
  ADD CONSTRAINT "UserOAuthToken_authTag_check"
    CHECK ("authTag" ~ '^[0-9a-f]{32}$'),
  ADD CONSTRAINT "UserOAuthToken_encryptedRefreshToken_check"
    CHECK ("encryptedRefreshToken" ~ '^[A-Za-z0-9+/]+={0,2}$'),
  ADD CONSTRAINT "UserOAuthToken_scope_check"
    CHECK (btrim("scope") <> ''),
  -- A revoked token always records why and when; an active one carries neither.
  ADD CONSTRAINT "UserOAuthToken_revocation_check"
    CHECK (
      ("isRevoked" AND "revocationReason" IS NOT NULL AND "revokedAt" IS NOT NULL)
      OR (NOT "isRevoked" AND "revocationReason" IS NULL AND "revokedAt" IS NULL)
    );

-- GCM loses both confidentiality and integrity if a key/IV pair encrypts two
-- different plaintexts. The unique index on "iv" covers reuse across rows;
-- this trigger covers an UPDATE that writes a new ciphertext under the IV the
-- row already had.
CREATE FUNCTION "enforce_oauth_token_fresh_iv"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."iv" = OLD."iv"
     AND (NEW."encryptedRefreshToken" IS DISTINCT FROM OLD."encryptedRefreshToken"
          OR NEW."authTag" IS DISTINCT FROM OLD."authTag") THEN
    RAISE EXCEPTION 'A re-encrypted refresh token must use a new IV'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'UserOAuthToken_fresh_iv_check';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "UserOAuthToken_fresh_iv_trg"
  BEFORE UPDATE OF "iv", "encryptedRefreshToken", "authTag" ON "UserOAuthToken"
  FOR EACH ROW EXECUTE FUNCTION "enforce_oauth_token_fresh_iv"();

-- ---------------------------------------------------------------------------
-- EmailNotificationLog
-- ---------------------------------------------------------------------------

ALTER TABLE "EmailNotificationLog"
  ADD CONSTRAINT "EmailNotificationLog_attempts_check"
    CHECK ("attempts" >= 1),
  ADD CONSTRAINT "EmailNotificationLog_failed_error_check"
    CHECK ("deliveryStatus" <> 'FAILED' OR "errorMessage" IS NOT NULL),
  ADD CONSTRAINT "EmailNotificationLog_idempotencyKey_check"
    CHECK ("idempotencyKey" IS NULL OR "idempotencyKey" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "EmailNotificationLog_recipientEmail_check"
    CHECK (position('@' in "recipientEmail") > 1);

-- Mail sent through a user's own mailbox always records whose mailbox it was.
-- Checked on INSERT only: deleting the user later sets senderUserId to NULL
-- (ON DELETE SET NULL) and the audit row must survive that.
CREATE FUNCTION "enforce_email_log_delegated_sender"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."providerUsed" = 'GRAPH_API_DELEGATED' AND NEW."senderUserId" IS NULL THEN
    RAISE EXCEPTION 'Delegated Graph mail must name the sending user'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'EmailNotificationLog_delegated_sender_check';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "EmailNotificationLog_delegated_sender_trg"
  BEFORE INSERT ON "EmailNotificationLog"
  FOR EACH ROW EXECUTE FUNCTION "enforce_email_log_delegated_sender"();
