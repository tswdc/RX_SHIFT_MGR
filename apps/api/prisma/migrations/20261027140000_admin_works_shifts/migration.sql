-- Admins can optionally work shifts too. Existing admins stay non-pharmacists.
ALTER TABLE "User" ADD COLUMN "worksShifts" BOOLEAN NOT NULL DEFAULT true;
UPDATE "User" SET "worksShifts" = false WHERE "role" = 'ADMIN';
