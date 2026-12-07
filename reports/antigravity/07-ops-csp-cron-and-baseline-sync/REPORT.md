# Phase 07 — Operational, Media CSP, Cron Recovery & Documentation Hardening

- **Branch:** `baseline_and_release_readiness` (`main` untouched; `redesign-v4` untouched)
- **Starting Phase 06 Accepted Implementation SHA:** `d1d3aa5f499e598276252942954a778715d6bf05` (Phase 06 report commit: `9640298cf786e9557d8e2ef8a5443f63aaa28a98`)
- **Final Tested Phase 07 Implementation SHA:** `4632bc9e9e231267fbf44eeaba0d7e09cb6f9561` (hardening follow-up over `44ff5a4decc090cc78727d210c30f0fa2bac2fa8`)
- **Isolated Databases:**
  - Integration, backup/restore drill, desktop Chromium (9 specs), & `mobile-chromium` (5 specs): disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` migrated from empty via `npm run db:migrate` (all 71 migrations `0000`–`0069`) + `npm run db:seed`, and dropped on teardown (`0` leftover disposable databases verified).
  - Restore drill target: ephemeral `anei_restore_drill_20261207105629_4b12e851` created, parity-checked (rows, `pg_constraint`, and `pg_indexes`), and dropped automatically by `scripts/db-backup-restore-drill.sh` (plus isolated disposable DBs created and cleaned up by `tests/integration/backup-restore-drill.test.ts`).
  - Outage E2E: dedicated per-run `anei_p05_degraded_<utc_ts>_<hex>` created and dropped automatically by `scripts/run-admin-reporting-degraded-e2e.sh`.
- **Isolated Storage & Loopback SMTP (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`--tmpfs /data:size=128m`) on `127.0.0.1:9010` (bucket `anei-e2e-bucket`) and loopback `tests/e2e/fixtures/contact-smtp.mjs` on `127.0.0.1:2527`, removed on teardown.

---

## 1. Summary of Phase 07 Changes (`4632bc9e9e231267fbf44eeaba0d7e09cb6f9561`)

1. **YouTube Privacy-Enhanced Embed CSP Fix (`src/proxy.ts`, `tests/security/security-headers.test.ts`)**
   - [`YoutubePlayer`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/components/learning/YoutubePlayer.tsx) embeds course preview/lesson videos via `https://www.youtube-nocookie.com/embed/...`, which was blocked by [`proxy`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/proxy.ts) CSP `frame-src`.
   - Added `https://www.youtube-nocookie.com` explicitly to `frameSources` in `src/proxy.ts` while preserving strict `frame-ancestors 'none'`, `object-src 'none'`, and nonce-scoped scripts.
   - Updated `tests/security/security-headers.test.ts` to verify explicit `frame-src` allowlist origins (`youtube-nocookie.com`, `iframe.videodelivery.net`, `*.cloudflarestream.com`, `meet.jit.si`), absence of wildcards, and exact match with `YoutubePlayer.tsx`.

2. **Contact Cron Outbox Recovery & Parallel Worker Coverage (`tests/integration/contact-cron.test.ts`)**
   - Added real-PostgreSQL + ephemeral-loopback-SMTP integration coverage for `GET /api/cron/contact-email` (`src/app/api/cron/contact-email/route.ts`):
     - Verifies invalid `CRON_SECRET` bearer tokens return `401` and leave `outbox_event` untouched.
     - Verifies an authorized cron sweep drains 4 queued `CONTACT_EMAIL_SEND` rows across 4 parallel `runOutboxCycle({ eventType: "CONTACT_EMAIL_SEND", batchSize: 1 })` workers with zero duplicate claims or deliveries, followed by an idle sweep (`{ claimed: 0, succeeded: 0 }`).
     - Verifies transient SMTP `451` deferral transitions the outbox row back to `PENDING` (`attempts: 1`, `last_error_code` recorded), honors exponential backoff during immediate re-sweeps (`claimed: 0`), and succeeds cleanly once the retry window opens.

3. **Deterministic Unit Security Test (`tests/unit/cloudflare-video-pipeline.test.ts`)**
   - Eliminated the probabilistic ~1.6% hex tamper flaw (`signature.replace(/a/g, "b")`) on line 47 by switching to deterministic first-nibble mutation (`tamperedSig`).

4. **Hardened Local Backup & Isolated Restore Drill (`scripts/db-backup-restore-drill.sh`, `tests/integration/backup-restore-drill.test.ts`, `docs/BACKUP_AND_RECOVERY.md`)**
   - Enforced strict nonzero failure propagation via `pg_restore --exit-on-error --no-owner --no-acl` (removing `|| true` and error-suppression `grep` filters) so **any** nonzero `pg_restore` exit fails the drill and prints captured `pg_restore.stderr`, even if table row counts match.
   - Pre-resolves extensions from `pg_restore --list` against target `pg_extension` / `pg_available_extensions` before restoring, omitting already-installed `EXTENSION` / `COMMENT - EXTENSION` TOC entries via `--use-list` while verifying all expected extensions remain present post-restore.
   - Stores dumps, TOC lists, and `pg_restore.stderr` inside a private `0700` per-run temporary directory (`mktemp -d`, matching `0700` container staging directory in Docker mode), sets `CREATED_TARGET_DB=1` strictly after `CREATE DATABASE` succeeds, and restricts `cleanup()` drops exclusively to that run's validated `anei_restore_drill_<ts>_<hex>` database.
   - Expanded post-restore verification beyond row counts (`_anei_schema_migrations`, `user`, `courses`, `lessons`, `enrollments`, `lesson_progress`, `knowledge_document`) to check `pg_constraint` count parity + 6 representative constraints and `pg_indexes` count parity + 4 representative indexes.
   - Added automated regression `tests/integration/backup-restore-drill.test.ts` covering both nonzero `pg_restore` exit after actual data load (confirming drill failure, own temp-dir/DB cleanup, and preservation of an unrelated sibling DB) and populated restore parity including constraints and indexes.

5. **Migration 0065 Test Schema-Leak Fix (`tests/integration/family-link-verified-policy.test.ts`)**
   - Scenario 2 of the migration 0065 regression cloned `public.appointment` into `populatedSchema` without copying `"appointment_student_idx"` while `search_path` included `public`, causing `0065` rollback's unqualified `DROP INDEX IF EXISTS "appointment_student_idx"` to drop `public.appointment_student_idx` during `npm run test:integration` (caught by the drill's new index parity verification). Created `"appointment_student_idx"` inside `populatedSchema` prior to rollback so `public.appointment_student_idx` remains untouched.

6. **Bilingual Load Script & Repository State Synchronization (`tests/load/k6-smoke.js`, `docs/CURRENT_STATE.md`)**
   - Expanded `tests/load/k6-smoke.js` beyond `/fr`-only pages to cover `/api/health`, `/ar`, `/ar/formations`, `/fr/avs`, `/ar/avs`, `/fr/specialistes`, `/ar/specialistes`, and `/ar/bibliotheque`.
   - Synchronized `docs/CURRENT_STATE.md` to match the verified repository state (71 migrations `0000`–`0069`, committed `package-lock.json`, Phase 01–07 hardening controls, and remaining owner-gated launch prerequisites).

---

## 2. Verification Results (All Observed After `4632bc9e9e231267fbf44eeaba0d7e09cb6f9561` Source Edits)

### A. Static, Verification, Unit, Security-Test, Audit, Dependency Audit, and Build Checks
- `npm run deps:check` — **PASSED** (exit `0`)
- `npm run verify` — **PASSED** (`Repository verification passed. 71 migrations found.`, exit `0`)
- `npm run check` — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors, `5` pre-existing warnings in unrelated files)
  - `npm run test:unit` (`tsx --conditions=react-server --test tests/unit/**/*.test.ts`) — **401 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`3099.01ms`)
  - `npm run test:security` (`tsx --conditions=react-server --test tests/security/**/*.test.ts`) — **77 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`33470.34ms`)
  - `npm run security:audit` (`tsx scripts/security-audit.ts`) — **PASSED** (`Security audit passed across 835 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`Standalone runtime prepared with public and .next/static assets.`)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` pre-existing `moderate` advisories in `hono` via `@modelcontextprotocol/sdk` and `ip-address`)

### B. PostgreSQL Integration Suite & Backup/Restore Drill Outcomes (`anei_v4_baseline_test`, `0000`–`0069`)
- `env -u REDIS_URL -u TEST_DATABASE_URL DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run db:migrate` — **PASSED** (all 71 SQL migrations `0000`–`0069` applied cleanly from empty DB)
- `env -u REDIS_URL TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration` — **361 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`126825.56ms`), including:
  - `tests/integration/backup-restore-drill.test.ts` (`3058.47ms`):
    - **Failure outcome (nonzero `pg_restore` after data load):** injected a `pg_restore` wrapper that executes real data restoration (so row counts match) and exits with code `1`; confirmed the drill exits nonzero (`!== 0`), retains `pg_restore.stderr` diagnostics in output, removes its own private temp dir and `anei_restore_drill_*` database, and preserves an unrelated sibling database (`anei_drill_guard_*`).
    - **Populated parity outcome (isolated test DB):** verified `pg_restore` passes with matched row counts, constraints, and indexes, and cleans up its temporary dir and restore database.
  - All Phase 01–06 regressions (`family-link-verified-policy.test.ts` with `public.appointment_student_idx` preserved, playback recovery, event deduplication, server-confirmed completion, `PUT /api/progress` `403`/`503` separation) plus `contact-cron.test.ts`.
- **Live Populated Backup & Restore Drill on Disposable Migrated+Seeded PostgreSQL (`bash scripts/db-backup-restore-drill.sh "postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test"` after `npm run db:seed`):**
  - **PASSED** — `target=anei_restore_drill_20261207105629_4b12e851`, `workDir=/tmp/anei-restore-drill.WWfe69`, `dumpBytes=482585`, `rtoMs=1812`, `mode=docker`, `parity=[_anei_schema_migrations=71 user=57 courses=18 lessons=20 enrollments=8 lesson_progress=6 knowledge_document=1 constraints=540 verifiedConstraints=6 indexes=450 verifiedIndexes=4]`, temporary drill DB and private `0700` directories dropped cleanly.

### C. Playwright E2E Verification (Desktop Chromium, Mobile Chromium & Isolated Outage)
1. **9-Spec Desktop Chromium Suite (`public`, `contact-delivery`, `contact-and-escrow-workflow`, `specialist-booking-pipeline`, `course-authoring-pipeline`, `course-room`, `lesson-progress-telemetry`, `family-link-verification`, `admin-reporting-integrity`):**
   - Result: **37 passed, 0 failed, 0 skipped** (`42.6s`)
2. **5-Spec `mobile-chromium` Suite (`public`, `contact-delivery`, `course-room`, `lesson-progress-telemetry`, `admin-reporting-integrity`, against freshly migrated/seeded `anei_v4_baseline_test` + clean server & SMTP capture fixture):**
   - Result: **29 passed, 0 failed, 0 skipped** (`24.9s`)
   - *Note:* When `mobile-chromium` initially reused the post-desktop `anei_v4_baseline_test` DB, `public.spec.ts:198` hit PostgreSQL per-account login protection on shared `learner@anei.local` (`28 passed, 1 failed`); running `mobile-chromium` against a freshly seeded disposable DB and clean server/SMTP process passed `29/29`.
3. **Default-Suite Exclusion & Dedicated Isolated Outage E2E Command:**
   - `npx playwright test --list | grep "admin-reporting"` — listed only `admin-reporting-integrity.spec.ts` (`chromium` & `mobile-chromium`); `admin-reporting-degraded.spec.ts` remained excluded.
   - `npm run test:e2e:reporting-degraded` — **1 passed, 0 failed** (`9.7s`, disposable DB dropped cleanly).
   - Post-cleanup checks confirmed **0** leftover `anei_v4_baseline_test`, `anei_p05_degraded_*`, `anei_restore_drill_*`, or `anei_drill_*` databases and **0** leftover test MinIO containers.

---

## 3. Unverified Checks & Remaining Scope (Stopped Before Phase 08)

- **Known Full-Suite E2E Drift (Observed via baseline `npx playwright test --project=chromium` probe on `d1d3aa5`, before Phase 08 triage):**
  - Running the full 30-spec default `playwright.config.ts` suite concurrently returned `60 passed, 30 failed, 1 skipped, 12 did not run` (`2.9m`).
  - Observed failure clusters across the remaining un-migrated specs: strict-mode locator drift on `LoginWizard` (`getByLabel("Mot de passe")` matching both password input and toggle button in `persona-dashboards-redesign.spec.ts`, `student-dashboard-redesign.spec.ts`, `verify-email-and-channels.spec.ts`), stale pre-v4 auth/logo/directory/admin selectors (`brand-logo.spec.ts`, `auth-journey.spec.ts`, `forgot-password.spec.ts`, `reset-password.spec.ts`, `verify-email-and-channels.spec.ts`, `avs-directory.spec.ts`, `admin-sidebar-scroll-and-search.spec.ts`, `admin-support-and-creation.spec.ts`, `admin-editor.spec.ts`, `student-mentor-banner-qa.spec.ts`), and parallel login rate-limiting collisions against shared seed accounts (`public.spec.ts:233`, `contact-and-escrow-workflow.spec.ts:54`, `assessment-experience.spec.ts:95`, `inclusive-dashboard-routes.spec.ts`, `learning-experience-upgrade.spec.ts`).
  - Re-baselining or retiring those remaining legacy specs so full CI `npm run test:e2e` passes end-to-end is queued for Phase 08.
- **Other Checks Not Run in This Pass:**
  - `k6` execution (`tests/load/k6-smoke.js` updated; `k6` binary is not installed on this host).
  - Live external provider sandboxes/credentials (Google OAuth interactive flow, Flouci live merchant APIs, Cloudflare Stream API, Meta WhatsApp Cloud API, OpenAI API, production SMTP relay) and remote GitHub Actions CI run.
  - Owner-gated product/compliance prerequisites: AVS online `PLATFORM_ESCROW` settlement rules/credentials, admin MFA enrollment UX, managed PITR off-site restore test, and remediation/acceptance of the 5 moderate transitive advisories.
