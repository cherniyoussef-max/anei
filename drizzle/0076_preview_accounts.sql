ALTER TABLE "user"
ADD COLUMN IF NOT EXISTS "is_preview_account" boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "user_is_preview_account_idx"
ON "user" ("is_preview_account")
WHERE "is_preview_account" = true;
