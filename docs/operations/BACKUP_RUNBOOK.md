# Backup & Recovery Runbook (Owner Guide)

This guide explains how to protect the ANEI PostgreSQL database before changes, how to recover cleanly into a **new** database if something goes wrong, and how to test recovery every quarter.

> Never overwrite or reset the live production database directly when testing or restoring a backup. Always restore into a **new** branch or database, verify it first, and switch the app only after checks pass.

---

## 1. Before every production migration

Always take a manual snapshot/branch right before running `npm run db:migrate` (or any schema/data script) against production.

### Option A: Neon Console (clicks)
1. Sign in to the Neon Console and open the **ANEI production project**.
2. Go to **Branches** in the left sidebar.
3. Click **Create branch**.
4. Choose:
   - **Parent branch:** `main` (or your production branch)
   - **Include data up to:** **Current point in time** (`Head`)
   - **Branch name:** `pre-migration-YYYYMMDD-HHMM` (for example `pre-migration-20261218-0400`)
5. Wait until the branch status shows **Ready** before running the migration.
6. After the migration succeeds and `/api/health` is green, keep the pre-migration branch until your release window is verified, then delete it if you are near your free-tier branch limit.

### Option B: Neon CLI (`neonctl`)
```bash
# Authenticate once on your operator machine (never store API keys in Git)
neonctl auth

# Create an instant point-in-time branch from production before migrating
neonctl branches create \
  --project-id <your-neon-project-id> \
  --parent main \
  --name "pre-migration-$(date -u +%Y%m%d-%H%M)"
```

### Option C: Logical backup (`pg_dump`) for off-site archival
If you also want a local encrypted archive copy (or use a non-Neon PostgreSQL host):
```bash
# Export using custom format (replace <PROD_DATABASE_URL> from your password manager/Vercel env)
pg_dump --format=custom --no-owner --no-acl --file="anei-pre-migration-$(date -u +%Y%m%d-%H%M).dump" "<PROD_DATABASE_URL>"
```
Store any `.dump` file in an encrypted private location (never in the repository, never in a public bucket).

---

## 2. How to restore to a new database (Point-in-Time Recovery)

If a bad migration, accidental deletion, or data corruption happens:

### Step 1: Create a new restored branch/database at the safe timestamp
**In Neon Console:**
1. Open the ANEI project in Neon Console → **Branches** → **Create branch** (or **Restore** → **Restore to new branch**).
2. Select the production branch (`main`) as parent.
3. Under **History / Point-in-time**, pick the exact date & time **just before** the incident or migration.
4. Name the new branch `recovery-YYYYMMDD-HHMM` and create it.
5. Copy the new branch's **Connection string** (pooled connection string for Vercel runtime).

*(Or with `neonctl`:)*
```bash
neonctl branches create \
  --project-id <your-neon-project-id> \
  --parent main \
  --name "recovery-$(date -u +%Y%m%d-%H%M)" \
  --timestamp "YYYY-MM-DDTHH:MM:SSZ"
```

*(If restoring from a `pg_dump` file instead of Neon PITR:)*
Create a brand-new empty PostgreSQL database, install `vector` if needed, and run:
```bash
pg_restore --exit-on-error --no-owner --no-acl --dbname="<NEW_DATABASE_URL>" anei-backup.dump
```

### Step 2: Verify the restored database BEFORE switching production
Run read-only checks against the **new** connection string (`<NEW_DATABASE_URL>`):
1. Check schema migrations table and core row counts:
   ```bash
   psql "<NEW_DATABASE_URL>" -c 'SELECT id, applied_at FROM "_anei_schema_migrations" ORDER BY applied_at DESC LIMIT 10;'
   psql "<NEW_DATABASE_URL>" -c 'SELECT (SELECT count(*) FROM "user") AS users, (SELECT count(*) FROM "courses") AS courses, (SELECT count(*) FROM "enrollments") AS enrollments, (SELECT count(*) FROM "appointment") AS appointments;'
   ```
2. Check that critical constraints and indexes exist (`_anei_schema_migrations`, `parent_student_link`, `lesson_progress`, `knowledge_chunk`).
3. Confirm the last known good records (for example latest users/enrollments/payments before the incident timestamp) are present.

### Step 3: Switch the app only after checks pass
1. In **Vercel → Project → Settings → Environment Variables**, update `DATABASE_URL` (Production) to the verified `<NEW_DATABASE_URL>`.
2. Trigger a **Redeploy** (or deploy) in Vercel so serverless functions pick up the new `DATABASE_URL`.
3. Immediately check `GET https://<your-domain>/api/health` and confirm:
   - HTTP `200`
   - `"ok": true` and `"database": true`
4. Sign in and spot-check public pages (`/fr`, `/ar`), learner dashboard, and admin console.
5. Keep the old broken branch/database read-only for post-mortem inspection before deleting it later.

---

## 3. Quarterly restore drill checklist

Run a restore drill at least **once every quarter** (every 3 months) and record the results:

- [ ] **Local automated drill** (against a seeded local/loopback database, never production):
  ```bash
  bash scripts/db-backup-restore-drill.sh "$DATABASE_URL"
  ```
  Verify it prints `Backup & restore drill passed`, `verifiedConstraints=6`, `verifiedIndexes=4`, and cleans up its temp directory and drill database.
- [ ] **Managed PITR drill** (Neon):
  - Create a temporary branch from `main` at a timestamp from the past 24 hours.
  - Run the read-only row count and `_anei_schema_migrations` verification queries from Section 2 Step 2.
  - Record **RPO** (how recent the point-in-time recovery window is) and **RTO** (how many minutes from starting the branch restore until verification queries pass).
  - Delete the temporary drill branch when finished.
- [ ] **Verify uptime & error monitoring**:
  - Confirm `.github/workflows/uptime.yml` is enabled and `ANEI_PRODUCTION_URL` GitHub variable points to the live HTTPS URL.
  - Confirm `SENTRY_DSN` is set in Vercel Production and test error scrubbing remains active (`sendDefaultPii: false`, no replay).
- [ ] **Record sign-off**: log the drill date, operator, RPO, RTO, and any follow-up actions in your internal operations log.
