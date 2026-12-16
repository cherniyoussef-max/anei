-- Phase 14 / Phase 1 Foundations: Admin staff roles (VERIFICATION, FINANCE, SUPPORT, CONTENT)
CREATE TABLE IF NOT EXISTS "admin_staff_role" (
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "role" text NOT NULL,
  "granted_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "granted_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "admin_staff_role_pkey" PRIMARY KEY ("user_id", "role"),
  CONSTRAINT "admin_staff_role_role_check" CHECK ("role" IN ('VERIFICATION', 'FINANCE', 'SUPPORT', 'CONTENT'))
);

CREATE INDEX IF NOT EXISTS "admin_staff_role_role_idx"
  ON "admin_staff_role" ("role");

-- Idempotent backfill: every existing ADMIN user gets all four roles so current behaviour is unchanged.
-- SUPER_ADMIN needs no rows.
INSERT INTO "admin_staff_role" ("user_id", "role", "granted_by", "granted_at")
SELECT
  u."id",
  r."role",
  NULL,
  now()
FROM "user" u
CROSS JOIN (
  VALUES ('VERIFICATION'), ('FINANCE'), ('SUPPORT'), ('CONTENT')
) AS r("role")
WHERE u."role" = 'ADMIN'
ON CONFLICT ("user_id", "role") DO NOTHING;
