ALTER TABLE "parent_student_link"
  ADD COLUMN IF NOT EXISTS "link_origin" text,
  ADD COLUMN IF NOT EXISTS "verification_status" text NOT NULL DEFAULT 'LEGACY_UNREVIEWED',
  ADD COLUMN IF NOT EXISTS "verified_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "verified_by_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "revoked_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "revoked_by_user_id" text REFERENCES "user"("id") ON DELETE SET NULL;

ALTER TABLE "parent_student_link"
  DROP CONSTRAINT IF EXISTS "parent_student_link_origin_check",
  ADD CONSTRAINT "parent_student_link_origin_check"
    CHECK ("link_origin" IS NULL OR "link_origin" IN ('NEW_CHILD','ADMIN','EXISTING_ACCOUNT','LEGACY_BACKFILL'));

ALTER TABLE "parent_student_link"
  DROP CONSTRAINT IF EXISTS "parent_student_link_verification_status_check",
  ADD CONSTRAINT "parent_student_link_verification_status_check"
    CHECK ("verification_status" IN (
      'VERIFIED_NEW_CHILD',
      'VERIFIED_BY_STUDENT',
      'VERIFIED_BY_ADMIN',
      'PENDING_APPROVAL',
      'PENDING_ADMIN_REVIEW',
      'EXPIRED',
      'DECLINED',
      'CANCELLED',
      'LEGACY_UNREVIEWED',
      'REVOKED'
    ));

-- Explicit reversible backfill for existing rows without blindly revoking historical access:
-- 1. Safe newly-created managed child profiles (@famille.anei.local)
UPDATE "parent_student_link" AS psl
SET
  "link_origin" = 'NEW_CHILD',
  "verification_status" = 'VERIFIED_NEW_CHILD',
  "verified_at" = COALESCE(psl."verified_at", psl."created_at"),
  "verified_by_user_id" = COALESCE(psl."verified_by_user_id", psl."created_by")
FROM "user" AS u
WHERE u."id" = psl."student_user_id"
  AND psl."status" = 'ACTIVE'
  AND u."email" LIKE '%@famille.anei.local';

-- 2. Admin-created active links
UPDATE "parent_student_link" AS psl
SET
  "link_origin" = 'ADMIN',
  "verification_status" = 'VERIFIED_BY_ADMIN',
  "verified_at" = COALESCE(psl."verified_at", psl."created_at"),
  "verified_by_user_id" = COALESCE(psl."verified_by_user_id", psl."created_by")
WHERE psl."status" = 'ACTIVE'
  AND psl."created_by" != psl."parent_user_id"
  AND psl."link_origin" IS NULL;

-- 3. Ambiguous legacy self-created active links targeting non-synthetic accounts:
--    preserve ACTIVE access while flagging for explicit review rather than blind revocation.
UPDATE "parent_student_link" AS psl
SET
  "link_origin" = 'EXISTING_ACCOUNT',
  "verification_status" = 'LEGACY_UNREVIEWED'
WHERE psl."status" = 'ACTIVE'
  AND psl."created_by" = psl."parent_user_id"
  AND psl."link_origin" IS NULL;

-- 3b. Any remaining legacy active links with NULL created_by
UPDATE "parent_student_link" AS psl
SET
  "link_origin" = 'LEGACY_BACKFILL',
  "verification_status" = 'LEGACY_UNREVIEWED'
WHERE psl."status" = 'ACTIVE'
  AND psl."link_origin" IS NULL;

-- 4. Existing PENDING rows
UPDATE "parent_student_link" AS psl
SET
  "link_origin" = CASE WHEN psl."created_by" = psl."parent_user_id" THEN 'EXISTING_ACCOUNT' ELSE 'ADMIN' END,
  "verification_status" = 'PENDING_ADMIN_REVIEW'
WHERE psl."status" = 'PENDING'
  AND psl."link_origin" IS NULL;

-- 5. Existing REVOKED rows
UPDATE "parent_student_link" AS psl
SET
  "link_origin" = CASE WHEN psl."link_origin" IS NULL THEN 'LEGACY_BACKFILL' ELSE psl."link_origin" END,
  "verification_status" = 'REVOKED',
  "revoked_at" = COALESCE(psl."revoked_at", psl."updated_at")
WHERE psl."status" = 'REVOKED';

CREATE TABLE IF NOT EXISTS "parent_link_invitation" (
  "id" text PRIMARY KEY NOT NULL,
  "parent_student_link_id" text NOT NULL REFERENCES "parent_student_link"("id") ON DELETE CASCADE,
  "parent_user_id" text NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "student_user_id" text NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "intended_approver_user_id" text NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "relationship_type" text NOT NULL,
  "masked_target" text NOT NULL,
  "token_hash" text NOT NULL,
  "status" text NOT NULL DEFAULT 'PENDING',
  "expires_at" timestamptz NOT NULL,
  "responded_at" timestamptz,
  "responded_by_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "parent_link_invitation_self_check" CHECK ("parent_user_id" != "student_user_id"),
  CONSTRAINT "parent_link_invitation_approver_check" CHECK ("parent_user_id" != "intended_approver_user_id"),
  CONSTRAINT "parent_link_invitation_relationship_type_check" CHECK ("relationship_type" IN ('MOTHER','FATHER','GUARDIAN','OTHER')),
  CONSTRAINT "parent_link_invitation_status_check" CHECK ("status" IN ('PENDING','ACCEPTED','DECLINED','CANCELLED','EXPIRED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "parent_link_invitation_token_hash_unique"
  ON "parent_link_invitation" ("token_hash");

CREATE UNIQUE INDEX IF NOT EXISTS "parent_link_invitation_pending_unique"
  ON "parent_link_invitation" ("parent_student_link_id")
  WHERE "status" = 'PENDING';

CREATE INDEX IF NOT EXISTS "parent_link_invitation_parent_idx"
  ON "parent_link_invitation" ("parent_user_id", "status", "created_at");

CREATE INDEX IF NOT EXISTS "parent_link_invitation_approver_idx"
  ON "parent_link_invitation" ("intended_approver_user_id", "status", "expires_at");

CREATE INDEX IF NOT EXISTS "parent_student_link_verification_idx"
  ON "parent_student_link" ("verification_status", "status");
