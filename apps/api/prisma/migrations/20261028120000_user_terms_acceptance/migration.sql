-- Which version of the Terms of Use / Privacy Notice each user accepted, and when.
ALTER TABLE "User"
  ADD COLUMN "termsVersion" VARCHAR(32),
  ADD COLUMN "termsAcceptedAt" TIMESTAMPTZ(3);
