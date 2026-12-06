-- Phase 02 correction: distinguish verified-required care relationships from
-- pre-existing established care relationships, and add CANCELLED status for
-- pending care requests whose guardian/student authorization is revoked before acceptance.
--
-- Pre-existing rows receive requires_verified_parent = false so legacy-unreviewed
-- guardians retain established access (care team, conversation, shared notes/documents),
-- while the column default is immediately updated to true so every new care relationship
-- requires an explicitly verified family link.

ALTER TABLE "specialist_student_assignment"
  ADD COLUMN IF NOT EXISTS "requires_verified_parent" boolean NOT NULL DEFAULT false;

ALTER TABLE "specialist_student_assignment"
  ALTER COLUMN "requires_verified_parent" SET DEFAULT true;

ALTER TABLE "specialist_student_assignment"
  DROP CONSTRAINT IF EXISTS "specialist_student_assignment_status_check",
  ADD CONSTRAINT "specialist_student_assignment_status_check"
    CHECK ("status" IN ('PENDING', 'ACTIVE', 'DECLINED', 'ENDED', 'CANCELLED'));
