-- 0078: Consolidate practitioner profile fields onto avs_profiles and introduce
-- structured practitioner availability rules and exceptions.
-- Strictly additive & idempotent (safe to re-run without losing existing data).

ALTER TABLE "avs_profiles"
  ADD COLUMN IF NOT EXISTS "persona_membership_id" text REFERENCES "persona_membership"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "qualification" text,
  ADD COLUMN IF NOT EXISTS "sub_specialties" text[],
  ADD COLUMN IF NOT EXISTS "languages" text[] DEFAULT ARRAY['fr', 'ar']::text[],
  ADD COLUMN IF NOT EXISTS "practice_structure" text;

CREATE UNIQUE INDEX IF NOT EXISTS "avs_profiles_persona_membership_unique"
  ON "avs_profiles" ("persona_membership_id")
  WHERE "persona_membership_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "avs_profiles_user_directory_idx"
  ON "avs_profiles" ("user_id", "directory_type");

-- 1a. Backfill existing AVS rows in avs_profiles from deprecated avs_profile
UPDATE "avs_profiles" AS ap
SET
  "persona_membership_id" = CASE
    WHEN ap."persona_membership_id" IS NOT NULL THEN ap."persona_membership_id"
    WHEN NOT EXISTS (
      SELECT 1 FROM "avs_profiles" AS other
      WHERE other."persona_membership_id" = pm."id" AND other."id" <> ap."id"
    ) THEN pm."id"
    ELSE NULL
  END,
  "qualification" = COALESCE(NULLIF(ap."qualification", ''), src."qualification"),
  "intervention_domains" = COALESCE(ap."intervention_domains", src."intervention_domains"),
  "experience_years" = COALESCE(ap."experience_years", src."experience_years"),
  "updated_at" = NOW()
FROM "avs_profile" AS src
INNER JOIN "persona_membership" AS pm
  ON pm."id" = src."persona_membership_id"
  AND pm."persona" = 'AVS'
WHERE ap."user_id" = pm."user_id"
  AND ap."directory_type" = 'AVS';

-- 1b. Insert missing avs_profiles rows for AVS persona profiles that only existed in avs_profile
INSERT INTO "avs_profiles" (
  "id",
  "user_id",
  "persona_membership_id",
  "display_name",
  "slug",
  "directory_type",
  "category",
  "city_fr",
  "city_ar",
  "governorate_fr",
  "governorate_ar",
  "specialty_fr",
  "specialty_ar",
  "availability_fr",
  "availability_ar",
  "qualification",
  "experience_years",
  "intervention_domains",
  "phone",
  "email",
  "certified",
  "visible",
  "verification_status",
  "created_at",
  "updated_at"
)
SELECT
  gen_random_uuid()::text,
  pm."user_id",
  pm."id",
  COALESCE(NULLIF(trim(u."name"), ''), 'Accompagnant AVS'),
  'avs-' || left(pm."user_id", 8) || '-' || left(pm."id", 6),
  'AVS',
  'AVS',
  COALESCE(NULLIF(up."city", ''), 'Tunis'),
  COALESCE(NULLIF(up."city", ''), 'تونس'),
  COALESCE(NULLIF(up."governorate", ''), 'Tunis'),
  COALESCE(NULLIF(up."governorate", ''), 'تونس'),
  'Accompagnant de Vie Scolaire (AVS)',
  'مرافق حياة مدرسية',
  'Disponible (Sur rendez-vous)',
  'متاح (بموعد مسبق)',
  src."qualification",
  COALESCE(src."experience_years", 3),
  src."intervention_domains",
  COALESCE(up."phone_number", u."phone"),
  u."email",
  false,
  false,
  'PENDING_TRAINING',
  src."created_at",
  NOW()
FROM "avs_profile" AS src
INNER JOIN "persona_membership" AS pm
  ON pm."id" = src."persona_membership_id"
  AND pm."persona" = 'AVS'
INNER JOIN "user" AS u
  ON u."id" = pm."user_id"
LEFT JOIN "user_profile" AS up
  ON up."user_id" = pm."user_id"
WHERE NOT EXISTS (
  SELECT 1 FROM "avs_profiles" AS ap
  WHERE ap."user_id" = pm."user_id" AND ap."directory_type" = 'AVS'
)
AND NOT EXISTS (
  SELECT 1 FROM "avs_profiles" AS ap2
  WHERE ap2."persona_membership_id" = pm."id"
);

-- 2a. Backfill existing SPECIALIST rows in avs_profiles from deprecated specialist_profile
UPDATE "avs_profiles" AS ap
SET
  "persona_membership_id" = CASE
    WHEN ap."persona_membership_id" IS NOT NULL THEN ap."persona_membership_id"
    WHEN NOT EXISTS (
      SELECT 1 FROM "avs_profiles" AS other
      WHERE other."persona_membership_id" = pm."id" AND other."id" <> ap."id"
    ) THEN pm."id"
    ELSE NULL
  END,
  "qualification" = COALESCE(NULLIF(ap."qualification", ''), src."qualification"),
  "sub_specialties" = COALESCE(ap."sub_specialties", src."sub_specialties"),
  "languages" = COALESCE(ap."languages", src."languages", ARRAY['fr', 'ar']::text[]),
  "practice_structure" = COALESCE(NULLIF(ap."practice_structure", ''), src."practice_structure"),
  "license_or_order_number" = COALESCE(NULLIF(ap."license_or_order_number", ''), src."license_number"),
  "workplace_name" = COALESCE(NULLIF(ap."workplace_name", ''), src."practice_structure"),
  "workplace_address" = COALESCE(NULLIF(ap."workplace_address", ''), src."address"),
  "bio_fr" = COALESCE(NULLIF(ap."bio_fr", ''), src."bio_fr", ''),
  "bio_ar" = COALESCE(NULLIF(ap."bio_ar", ''), src."bio_ar", ''),
  "image" = COALESCE(NULLIF(ap."image", ''), src."avatar_url"),
  "intervention_domains" = COALESCE(ap."intervention_domains", src."intervention_domains"),
  "specialty_fr" = COALESCE(NULLIF(ap."specialty_fr", ''), src."specialty", 'Spécialiste'),
  "specialty_ar" = COALESCE(NULLIF(ap."specialty_ar", ''), src."specialty", 'أخصائي'),
  "experience_years" = COALESCE(ap."experience_years", src."experience_years"),
  "updated_at" = NOW()
FROM "specialist_profile" AS src
INNER JOIN "persona_membership" AS pm
  ON pm."id" = src."persona_membership_id"
  AND pm."persona" = 'SPECIALIST'
WHERE ap."user_id" = pm."user_id"
  AND ap."directory_type" = 'SPECIALIST';

-- 2b. Insert missing avs_profiles rows for SPECIALIST persona profiles that only existed in specialist_profile
INSERT INTO "avs_profiles" (
  "id",
  "user_id",
  "persona_membership_id",
  "display_name",
  "slug",
  "directory_type",
  "category",
  "city_fr",
  "city_ar",
  "governorate_fr",
  "governorate_ar",
  "specialty_fr",
  "specialty_ar",
  "availability_fr",
  "availability_ar",
  "qualification",
  "sub_specialties",
  "languages",
  "practice_structure",
  "license_or_order_number",
  "workplace_name",
  "workplace_address",
  "bio_fr",
  "bio_ar",
  "image",
  "experience_years",
  "intervention_domains",
  "phone",
  "email",
  "accepted_modalities",
  "certified",
  "visible",
  "verification_status",
  "created_at",
  "updated_at"
)
SELECT
  gen_random_uuid()::text,
  pm."user_id",
  pm."id",
  COALESCE(NULLIF(trim(u."name"), ''), 'Spécialiste ANEI'),
  'specialist-' || left(pm."user_id", 8) || '-' || left(pm."id", 6),
  'SPECIALIST',
  COALESCE(NULLIF(upper(src."specialty"), ''), 'ORTHOPHONIE'),
  COALESCE(NULLIF(src."city", ''), NULLIF(up."city", ''), 'Tunis'),
  COALESCE(NULLIF(src."city", ''), NULLIF(up."city", ''), 'تونس'),
  COALESCE(NULLIF(src."governorate", ''), NULLIF(up."governorate", ''), 'Tunis'),
  COALESCE(NULLIF(src."governorate", ''), NULLIF(up."governorate", ''), 'تونس'),
  COALESCE(NULLIF(src."specialty", ''), 'Spécialiste'),
  COALESCE(NULLIF(src."specialty", ''), 'أخصائي'),
  'Disponible (Sur rendez-vous)',
  'متاح (بموعد مسبق)',
  src."qualification",
  src."sub_specialties",
  COALESCE(src."languages", ARRAY['fr', 'ar']::text[]),
  src."practice_structure",
  src."license_number",
  src."practice_structure",
  src."address",
  COALESCE(src."bio_fr", ''),
  COALESCE(src."bio_ar", ''),
  src."avatar_url",
  COALESCE(src."experience_years", 3),
  src."intervention_domains",
  COALESCE(up."phone_number", u."phone"),
  u."email",
  CASE
    WHEN src."consultation_modes" @> ARRAY['IN_PERSON', 'ONLINE']::text[] THEN 'BOTH'
    WHEN src."consultation_modes" @> ARRAY['ONLINE']::text[] THEN 'ONLINE_ONLY'
    WHEN src."consultation_modes" @> ARRAY['IN_PERSON']::text[] THEN 'IN_PERSON_ONLY'
    ELSE 'BOTH'
  END,
  false,
  false,
  'PENDING_TRAINING',
  src."created_at",
  NOW()
FROM "specialist_profile" AS src
INNER JOIN "persona_membership" AS pm
  ON pm."id" = src."persona_membership_id"
  AND pm."persona" = 'SPECIALIST'
INNER JOIN "user" AS u
  ON u."id" = pm."user_id"
LEFT JOIN "user_profile" AS up
  ON up."user_id" = pm."user_id"
WHERE NOT EXISTS (
  SELECT 1 FROM "avs_profiles" AS ap
  WHERE ap."user_id" = pm."user_id" AND ap."directory_type" = 'SPECIALIST'
)
AND NOT EXISTS (
  SELECT 1 FROM "avs_profiles" AS ap2
  WHERE ap2."persona_membership_id" = pm."id"
);

-- 3. Structured practitioner availability rules & exceptions
CREATE TABLE IF NOT EXISTS "practitioner_availability_rule" (
  "id" text PRIMARY KEY NOT NULL,
  "practitioner_profile_id" text NOT NULL REFERENCES "avs_profiles"("id") ON DELETE CASCADE,
  "weekday" integer NOT NULL,
  "start_minute" integer NOT NULL,
  "end_minute" integer NOT NULL,
  "slot_minutes" integer NOT NULL DEFAULT 45,
  "modality" text NOT NULL DEFAULT 'IN_PERSON',
  "timezone" text NOT NULL DEFAULT 'Africa/Tunis',
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "practitioner_avail_rule_weekday_check" CHECK ("weekday" BETWEEN 0 AND 6),
  CONSTRAINT "practitioner_avail_rule_minutes_check" CHECK ("start_minute" >= 0 AND "end_minute" <= 1440 AND "end_minute" > "start_minute"),
  CONSTRAINT "practitioner_avail_rule_slot_minutes_check" CHECK ("slot_minutes" BETWEEN 15 AND 240),
  CONSTRAINT "practitioner_avail_rule_modality_check" CHECK ("modality" IN ('ONLINE', 'IN_PERSON', 'HOME', 'SCHOOL')),
  CONSTRAINT "practitioner_avail_rule_timezone_check" CHECK ("timezone" = 'Africa/Tunis')
);

CREATE INDEX IF NOT EXISTS "practitioner_avail_rule_profile_idx"
  ON "practitioner_availability_rule" ("practitioner_profile_id", "active", "weekday");

CREATE UNIQUE INDEX IF NOT EXISTS "practitioner_avail_rule_unique"
  ON "practitioner_availability_rule" ("practitioner_profile_id", "weekday", "modality", "start_minute", "end_minute")
  WHERE "active" = true;

CREATE TABLE IF NOT EXISTS "practitioner_availability_exception" (
  "id" text PRIMARY KEY NOT NULL,
  "practitioner_profile_id" text NOT NULL REFERENCES "avs_profiles"("id") ON DELETE CASCADE,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "all_day" boolean NOT NULL DEFAULT true,
  "start_minute" integer,
  "end_minute" integer,
  "reason" text NOT NULL DEFAULT 'UNAVAILABLE',
  "modality" text,
  "label_fr" text,
  "label_ar" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "practitioner_avail_exc_dates_check" CHECK ("end_date" >= "start_date"),
  CONSTRAINT "practitioner_avail_exc_reason_check" CHECK ("reason" IN ('HOLIDAY', 'UNAVAILABLE', 'EXTRA')),
  CONSTRAINT "practitioner_avail_exc_modality_check" CHECK ("modality" IS NULL OR "modality" IN ('ONLINE', 'IN_PERSON', 'HOME', 'SCHOOL')),
  CONSTRAINT "practitioner_avail_exc_minutes_check" CHECK (
    ("all_day" = true AND "start_minute" IS NULL AND "end_minute" IS NULL)
    OR ("all_day" = false AND "start_minute" IS NOT NULL AND "end_minute" IS NOT NULL AND "start_minute" >= 0 AND "end_minute" <= 1440 AND "end_minute" > "start_minute")
  )
);

CREATE INDEX IF NOT EXISTS "practitioner_avail_exc_profile_dates_idx"
  ON "practitioner_availability_exception" ("practitioner_profile_id", "start_date", "end_date");

-- 4. Idempotent backfill from avs_profiles.weekly_schedule into practitioner_availability_rule
-- Merges contiguous/overlapping slots per weekday into clean non-overlapping ranges.
WITH eligible_profiles AS (
  SELECT
    ap."id" AS profile_id,
    ap."accepted_modalities",
    CASE
      WHEN ap."directory_type" = 'SPECIALIST'
        THEN GREATEST(15, LEAST(240, COALESCE(ap."consultation_duration_minutes", 45)))
      ELSE 60
    END AS slot_minutes,
    ap."weekly_schedule"
  FROM "avs_profiles" AS ap
  WHERE ap."availability_status_label" <> 'UNAVAILABLE'
    AND ap."weekly_schedule" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM "practitioner_availability_rule" AS existing
      WHERE existing."practitioner_profile_id" = ap."id"
    )
),
raw_slots AS (
  SELECT
    ep."profile_id",
    ep."accepted_modalities",
    ep."slot_minutes",
    day_entry."key"::int AS weekday,
    (split_part(slot_text, ':', 1)::int * 60 + split_part(slot_text, ':', 2)::int) AS start_min,
    LEAST(
      1440,
      (split_part(slot_text, ':', 1)::int * 60 + split_part(slot_text, ':', 2)::int) + ep."slot_minutes"
    ) AS end_min
  FROM eligible_profiles AS ep
  CROSS JOIN LATERAL jsonb_each(ep."weekly_schedule") AS day_entry
  CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(day_entry."value"->'slots', '[]'::jsonb)) AS slot_text
  WHERE day_entry."key" ~ '^[0-6]$'
    AND COALESCE((day_entry."value"->>'enabled')::boolean, false) = true
    AND slot_text ~ '^\d{1,2}:\d{2}$'
),
valid_slots AS (
  SELECT DISTINCT
    "profile_id",
    "accepted_modalities",
    "slot_minutes",
    "weekday",
    "start_min",
    "end_min"
  FROM raw_slots
  WHERE "start_min" >= 0 AND "start_min" < 1440 AND "end_min" > "start_min"
),
ordered_with_prev AS (
  SELECT
    *,
    MAX("end_min") OVER (
      PARTITION BY "profile_id", "weekday"
      ORDER BY "start_min", "end_min"
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
    ) AS prev_max_end
  FROM valid_slots
),
island_groups AS (
  SELECT
    *,
    SUM(CASE WHEN "prev_max_end" IS NULL OR "start_min" > "prev_max_end" THEN 1 ELSE 0 END) OVER (
      PARTITION BY "profile_id", "weekday"
      ORDER BY "start_min", "end_min"
    ) AS island_id
  FROM ordered_with_prev
),
merged_ranges AS (
  SELECT
    "profile_id",
    "accepted_modalities",
    "slot_minutes",
    "weekday",
    MIN("start_min") AS start_minute,
    MAX("end_min") AS end_minute
  FROM island_groups
  GROUP BY "profile_id", "accepted_modalities", "slot_minutes", "weekday", "island_id"
),
expanded_modalities AS (
  SELECT
    mr."profile_id",
    mr."weekday",
    mr."start_minute",
    mr."end_minute",
    mr."slot_minutes",
    m."modality"
  FROM merged_ranges AS mr
  CROSS JOIN LATERAL (
    SELECT 'IN_PERSON'::text AS modality
    WHERE mr."accepted_modalities" IS NULL OR mr."accepted_modalities" IN ('BOTH', 'IN_PERSON_ONLY')
    UNION ALL
    SELECT 'ONLINE'::text AS modality
    WHERE mr."accepted_modalities" IS NULL OR mr."accepted_modalities" IN ('BOTH', 'ONLINE_ONLY')
  ) AS m
)
INSERT INTO "practitioner_availability_rule" (
  "id",
  "practitioner_profile_id",
  "weekday",
  "start_minute",
  "end_minute",
  "slot_minutes",
  "modality",
  "timezone",
  "active"
)
SELECT
  gen_random_uuid()::text,
  em."profile_id",
  em."weekday",
  em."start_minute",
  em."end_minute",
  em."slot_minutes",
  em."modality",
  'Africa/Tunis',
  true
FROM expanded_modalities AS em
ON CONFLICT DO NOTHING;
