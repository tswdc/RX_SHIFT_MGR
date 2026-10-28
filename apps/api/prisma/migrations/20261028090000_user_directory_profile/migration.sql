-- Directory profile captured from Microsoft Graph /me at sign-in.
ALTER TABLE "User"
  ADD COLUMN "jobTitle" VARCHAR(200),
  ADD COLUMN "department" VARCHAR(200),
  ADD COLUMN "companyName" VARCHAR(200),
  ADD COLUMN "onPremisesSamAccountName" VARCHAR(200),
  ADD COLUMN "directoryProfile" JSONB,
  ADD COLUMN "profileSyncedAt" TIMESTAMPTZ(3);
