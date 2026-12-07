# Phase 07 — Operational, Media CSP, Cron Recovery & Documentation Hardening

- **Branch:** `baseline_and_release_readiness` (`main` untouched; `redesign-v4` untouched)
- **Starting Phase 06 Accepted Implementation SHA:** `d1d3aa5f499e598276252942954a778715d6bf05` (Phase 06 report commit: `9640298cf786e9557d8e2ef8a5443f63aaa28a98`)
- **Final Tested Phase 07 Implementation SHA:** `44ff5a4decc090cc78727d210c30f0fa2bac2fa8`
- **Isolated Databases:**
  - Integration, backup/restore drill, desktop Chromium (9 specs), & `mobile-chromium` (5 specs): disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` migrated from empty via `npm run db:migrate` (all 71 migrations `0000`–`0069`) + `npm run db:seed`, and dropped on teardown (zero leftover databases verified).
  - Restore drill target: ephemeral `anei_restore_drill_20261207101708_5c24ed43` created, parity-checked, and dropped automatically by `scripts/db-backup-restore-drill.sh`.
  - Outage E2E: dedicated per-run `anei_p05_degraded_<utc_ts>_<hex>` created and dropped automatically by `scripts/run-admin-reporting-degraded-e2e.sh`.
- **Isolated Storage & Loopback SMTP (E2E):** Ephemeral `minio/minio:latest` (`--tmpfs /data:size=128m`) on `127.0.0.1:9100` (bucket `anei-media`) and loopback `tests/e2e/fixtures/contact-smtp.mjs` on `127.0.0.1:2527`, removed on teardown.

---

## 1. Summary of Phase 07 Changes (`44ff5a4decc090cc78727d210c30f0fa2bac2fa8`)

1. **YouTube Privacy-Enhanced Embed CSP Fix (`src/proxy.ts`, `tests/security/security-headers.test.ts`)**
   - [`YoutubePlayer`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/components/learning/YoutubePlayer.tsx) embeds course preview/lesson videos via `https://www.youtube-nocookie.com/embed/...`, which was blocked by [`proxy`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/proxy.ts) CSP `frame-src`.
   - Added `https://www.youtube-nocookie.com` explicitly to `frameSources` in `src/proxy.ts` while preserving strict `frame-ancestors 'none'`, `object-src 'none'`, and nonce-scoped scripts.
   - Updated `tests/security/security-headers.test.ts` to verify explicit `frame-src` allowlist origins (`youtube-nocookie.com`, `iframe.videodelivery.net`, `*.cloudflarestream.com`, `meet.jit.si`), absence of wildcards, and exact match with `YoutubePlayer.tsx`.

2. **Contact Cron Outbox Recovery & Parallel Worker Coverage (`tests/integration/contact-cron.test.ts`)**
   - Added real-PostgreSQL + ephemeral-loopback-SMTP integration coverage for `GET /api/cron/contact-email` (`src/app/api/cron/contact-email/route.ts`):
     - Verifies invalid `CRON_SECRET` bearer tokens return `401` and leave `outbox_event` untouched.
     - Verifies an authorized cron sweep drains 4 queued `CONTACT_EMAIL_SEND` rows across the 4 parallel `runOutboxCycle({ eventType: "CONTACT_EMAIL_SEND", batchSize: 1 })` workers with zero duplicate claims or deliveries, followed by an idle sweep (`{ claimed: 0, succeeded: 0 }`).
     - Verifies transient SMTP `451` deferral transitions the outbox row back to `PENDING` (`attempts: 1`, `last_error_code` recorded), honors exponential backoff during immediate re-sweeps (`claimed: 0`), and succeeds cleanly once the retry window opens.

3. **Deterministic Unit Security Test (`tests/unit/cloudflare-video-pipeline.test.ts`)**
   - Eliminated the probabilistic ~1.6% hex tamper flaw (`signature.replace(/a/g, "b")`) on line 47 by switching to deterministic first-nibble mutation (`tamperedSig`).

4. **Automated Local Backup & Isolated Restore Drill (`scripts/db-backup-restore-drill.sh`, `docs/BACKUP_AND_RECOVERY.md`)**
   - Implemented non-destructive backup/restore verification for loopback PostgreSQL instances (using host `pg_dump`/`pg_restore`/`psql` when major version matches server, or falling back cleanly to `docker exec anei-postgres` when host `pg_dump` is older than server PostgreSQL 17).
   - Verifies custom-format `pg_dump`, isolated `anei_restore_drill_*` creation, `vector` extension readiness, full `pg_restore`, row-count parity across `_anei_schema_migrations`, `user`, `courses`, `lessons`, `enrollments`, `lesson_progress`, and `knowledge_document`, and measured RTO before cleanup.
   - Documented usage in `docs/BACKUP_AND_RECOVERY.md`.

5. **Bilingual Load Script & Repository State Synchronization (`tests/load/k6-smoke.js`, `docs/CURRENT_STATE.md`)**
   - Expanded `tests/load/k6-smoke.js` beyond `/fr`-only pages to cover `/api/health`, `/ar`, `/ar/formations`, `/fr/avs`, `/ar/avs`, `/fr/specialistes`, `/ar/specialistes`, and `/ar/bibliotheque`.
   - Synchronized `docs/CURRENT_STATE.md` to match the verified repository state (71 migrations `0000`–`0069`, committed `package-lock.json`, Phase 01–07 hardening controls, and remaining owner-gated launch prerequisites).

---

## 2. Verification Results (All Observed After `44ff5a4decc090cc78727d210c30f0fa2bac2fa8` Source Edits)

### A. Static, Verification, Unit, Security-Test, Audit, Dependency Audit, and Build Checks
- `npm run deps:check` — **PASSED** (exit `0`)
- `npm run verify` — **PASSED** (`Repository verification passed. 71 migrations found.`, exit `0`)
- `npm run check` — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors, `5` pre-existing warnings in unrelated files)
  - `npm run test:unit` (`tsx --conditions=react-server --test tests/unit/**/*.test.ts`) — **401 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`4567.49ms`)
  - `npm run test:security` (`tsx --conditions=react-server --test tests/security/**/*.test.ts`) — **77 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`33975.72ms`)
  - `npm run security:audit` (`tsx scripts/security-audit.ts`) — **PASSED** (`Security audit passed across 835 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`Standalone runtime prepared with public and .next/static assets.`)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` pre-existing `moderate` advisories in `hono`, `@hono/node-server`, `fast-uri`, `@modelcontextprotocol/sdk`, `ip-address`)

### B. PostgreSQL Integration Suite & Backup/Restore Drill (`anei_v4_baseline_test`, `0000`–`0069`)
- `env -u REDIS_URL -u TEST_DATABASE_URL DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run db:migrate` — **PASSED** (all 71 SQL migrations `0000`–`0069` applied cleanly from empty DB)
- `env -u REDIS_URL TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration` — **360 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`126856.49ms`), including all Phase 01–06 regressions (playback recovery, event deduplication, server-confirmed completion, `PUT /api/progress` `403`/`503` separation) plus new `contact-cron.test.ts`
- `bash scripts/db-backup-restore-drill.sh "postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test"` (after `npm run db:seed`) — **PASSED** (`dumpBytes=482226`, `rtoMs=1503`, `mode=docker`, `parity=[_anei_schema_migrations=71 user=57 courses=18 lessons=20 enrollments=8 lesson_progress=6 knowledge_document=1]`, temporary drill DB dropped)

### C. Playwright E2E Verification (Desktop Chromium, Mobile Chromium & Isolated Outage)
1. **9-Spec Desktop Chromium Suite (`public`, `contact-delivery`, `contact-and-escrow-workflow`, `specialist-booking-pipeline`, `course-authoring-pipeline`, `course-room`, `lesson-progress-telemetry`, `family-link-verification`, `admin-reporting-integrity`):**
   - Result: **37 passed, 0 failed, 0 skipped** (`45.7s`)
2. **5-Spec `mobile-chromium` Suite (`public`, `contact-delivery`, `course-room`, `lesson-progress-telemetry`, `admin-reporting-integrity`, against fresh isolated server + SMTP capture fixture):**
   - Result: **29 passed, 0 failed, 0 skipped** (`24.7s`)
   - *Note:* When `mobile-chromium` was initially run immediately after `chromium` against the same `contact-smtp.mjs` + server process without resetting process state, `contact-delivery.spec.ts` and `public.spec.ts:198` hit `contact-smtp.mjs`'s single-run `temporaryFailures === 0` counter and `127.0.0.1` login rate limiting (`27 passed, 2 failed`); running `mobile-chromium` against a clean server/SMTP process passed `29/29`.
3. **Default-Suite Exclusion & Dedicated Isolated Outage E2E Command:**
   - `npx playwright test --list | grep "admin-reporting"` — listed only `admin-reporting-integrity.spec.ts` (`chromium` & `mobile-chromium`); `admin-reporting-degraded.spec.ts` remained excluded.
   - `npm run test:e2e:reporting-degraded` — **1 passed, 0 failed** (`9.5s`, disposable DB dropped cleanly).
   - Post-cleanup check confirmed **0** leftover `anei_v4_baseline_test`, `anei_p05_degraded_*`, or `anei_restore_drill_*` databases.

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
