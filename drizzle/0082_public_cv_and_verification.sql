-- Phase 2 / Agent 17: Public CV, 30-day slug redirect history, and certificate verification codes / revocation

-- 1. Certificates: unguessable verification_code (128-bit CSPRNG hex) + optional revocation timestamp/reason
ALTER TABLE "certificates"
  ADD COLUMN IF NOT EXISTS "verification_code" text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  ADD COLUMN IF NOT EXISTS "revoked_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "revoked_reason" text;

UPDATE "certificates"
SET "verification_code" = replace(gen_random_uuid()::text, '-', '')
WHERE "verification_code" IS NULL OR "verification_code" = '';

CREATE UNIQUE INDEX IF NOT EXISTS "certificate_verification_code_unique"
  ON "certificates" ("verification_code");

-- 2. Public CV (1-1 with user, disabled and noindex by default)
CREATE TABLE IF NOT EXISTS "public_cv" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "enabled" boolean NOT NULL DEFAULT false,
  "indexing_enabled" boolean NOT NULL DEFAULT false,
  "slug" text,
  "headline_fr" text NOT NULL DEFAULT '',
  "headline_ar" text NOT NULL DEFAULT '',
  "about_fr" text NOT NULL DEFAULT '',
  "about_ar" text NOT NULL DEFAULT '',
  "skills" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "show_certificates" boolean NOT NULL DEFAULT true,
  "show_tracks" boolean NOT NULL DEFAULT true,
  "show_level" boolean NOT NULL DEFAULT true,
  "selected_certificate_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "public_cv_slug_format_check" CHECK (
    "slug" IS NULL OR (
      char_length("slug") >= 3 AND
      char_length("slug") <= 40 AND
      "slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    )
  ),
  CONSTRAINT "public_cv_headline_fr_len_check" CHECK (char_length("headline_fr") <= 140),
  CONSTRAINT "public_cv_headline_ar_len_check" CHECK (char_length("headline_ar") <= 140),
  CONSTRAINT "public_cv_about_fr_len_check" CHECK (char_length("about_fr") <= 600),
  CONSTRAINT "public_cv_about_ar_len_check" CHECK (char_length("about_ar") <= 600),
  CONSTRAINT "public_cv_skills_array_check" CHECK (
    jsonb_typeof("skills") = 'array' AND jsonb_array_length("skills") <= 15
  ),
  CONSTRAINT "public_cv_selected_certs_array_check" CHECK (
    jsonb_typeof("selected_certificate_ids") = 'array'
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "public_cv_user_unique"
  ON "public_cv" ("user_id");

CREATE UNIQUE INDEX IF NOT EXISTS "public_cv_slug_unique"
  ON "public_cv" ("slug")
  WHERE "slug" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "public_cv_enabled_indexing_idx"
  ON "public_cv" ("enabled", "indexing_enabled")
  WHERE "enabled" = true;

-- 3. 30-day redirect history when a user changes their public CV slug
CREATE TABLE IF NOT EXISTS "public_cv_slug_redirect" (
  "id" text PRIMARY KEY,
  "old_slug" text NOT NULL,
  "public_cv_id" text NOT NULL REFERENCES "public_cv"("id") ON DELETE CASCADE,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "public_cv_slug_redirect_old_slug_unique"
  ON "public_cv_slug_redirect" ("old_slug");

CREATE INDEX IF NOT EXISTS "public_cv_slug_redirect_cv_idx"
  ON "public_cv_slug_redirect" ("public_cv_id");

CREATE INDEX IF NOT EXISTS "public_cv_slug_redirect_expires_idx"
  ON "public_cv_slug_redirect" ("expires_at");
