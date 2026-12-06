# Phase 05 — Admin Analytics & Operations Reporting Integrity Hardening

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 04 Accepted Implementation SHA:** `cab77469cc1753aa3fa2a17b06006487e0c6faf2` (Phase 04 report commit: `8cd8340cd91b743e7339933a8f3a2d61ef52a824`)
- **Prior Phase 05 Checkpoints:** `eac09fbcf6418a5300a437b87c5c6da89ad8fbc5` (report `5dddfbac7521766ff632df5b106cc8b9a67b3795`), `40a1ed6c2e27727e3d735a96149a7494d4834d3f` (report `528cf01f3d8b7f788d7e7d50a7ed9f948e38905f`)
- **Final Tested Phase 05 Implementation SHA:** `2ec12688973aa3d9ddbd2658f7b57eab09a0d3ea`
- **Isolated Databases:**
  - Outage E2E: dedicated disposable per-run `anei_p05_degraded_<utc_ts>_<hex>` created & dropped automatically by `scripts/run-admin-reporting-degraded-e2e.sh` on `pgvector/pgvector:0.8.6-pg17` (zero leftover databases verified).
  - Default parallel E2E: disposable `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` (all 69 migrations `0000`–`0067` applied from empty; dropped after verification; shared DB untouched).
- **Isolated Object Storage (Default Parallel E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data:rw,size=64m` on `127.0.0.1:9100` (bucket `anei-test-bucket`, removed on teardown).

---

## 1. Summary of Phase 05 Changes

1. **Removed Runtime DDL, Synthetic/Zero Fallbacks, and Versioned + Validated Reporting Caches (`src/modules/admin/queries/admin-operations.ts`, `src/modules/admin/queries/admin-analytics.ts`)**
   - Versioned reporting cache keys to `v2` (`admin:ops:v2:{learning,courses,commerce,content}`, `admin:overview:v2:${period}`, `admin:growth:v2:${period}`, `admin:distributions:v2`, `admin:onboarding:v2:analytics`, `admin:marketing:v2:analytics`).
   - Added strict runtime payload validators in `withOperationsCache` and `withDashboardCache` so both memory and Redis entries reject legacy learning payloads (`{ total, secondary, tertiary, amount }`), JSON `null`, wrong period payloads, and missing required fields—logging `admin.operations_cache_invalid` / `admin.dashboard_cache_invalid` without payload leakage and falling back cleanly to PostgreSQL.
   - Replaced `0::int amount` in `getLearningOperations()` with persisted certificate counts (`certificates`), added `loadLearningOperationsSnapshot()`, and kept runtime DDL (`ensureAvsBookingColumns()`) and `.catch(() => ...)` / synthetic onboarding fallbacks removed.

2. **Bilingual Unavailable State on `/[locale]/admin/learning` & Overview Partial-Failure Alert (`src/modules/admin/components/AdminMetricWorkspace.tsx`, `src/app/[locale]/admin/learning/page.tsx`, `src/app/[locale]/admin/page.tsx`)**
   - Updated `/[locale]/admin/learning` (`force-dynamic`) to render explicit FR/AR alerts (`role="alert"`) and `Indisponible` / `غير متاح` cards when PostgreSQL fails, while rendering genuine `0` / `0%` counts when healthy and empty.
   - Kept `/[locale]/admin` partial-outage alerts and `Indisponible` / `غير متاح` KPI fallbacks via `loadAdminDashboardSnapshot(period)` while auth and unaffected analytics sections remain operational.

3. **Unspecified Governorate & Acquisition Source Reporting (`src/modules/admin/queries/admin-analytics.ts`, `src/app/[locale]/admin/page.tsx`)**
   - Replaced SQL `'Tunis'` defaults on missing governorates with `'Non renseigné'` and replaced SQL `'DIRECT'` default on missing `acquisition_source` with `'UNSPECIFIED'` mapped to `"Non renseigné"` (`"غير محدد"` in Arabic UI).

4. **Outage E2E Suite Exclusion, Dedicated Isolated Runner, and Pre-DDL Ownership Verification (`playwright.config.ts`, `playwright.degraded.config.ts`, `scripts/run-admin-reporting-degraded-e2e.sh`, `package.json`, `tests/e2e/admin-reporting-degraded.spec.ts`, `tests/unit/admin-query-contract.test.ts`)**
   - Excluded `tests/e2e/admin-reporting-degraded.spec.ts` from the default parallel E2E suite in `playwright.config.ts` (`testIgnore: ["**/admin-reporting-degraded.spec.ts"]`).
   - Added `npm run test:e2e:reporting-degraded` (`scripts/run-admin-reporting-degraded-e2e.sh`) + `playwright.degraded.config.ts`: provisions a fresh disposable DB (`anei_p05_degraded_<utc_ts>_<hex>`), applies migrations `0000`–`0067`, stamps single-row run ownership in `"_anei_e2e_degraded_run_ownership"`, launches an isolated standalone `npm run start:local` app instance on a free ephemeral localhost port (`!= 3000`) pointed at that DB, executes `admin-reporting-degraded.spec.ts` with `DATABASE_URL` and `TEST_DATABASE_URL` unset, and drops the disposable DB on `EXIT`.
   - Removed `import "dotenv/config"` and `DATABASE_URL` / `TEST_DATABASE_URL` fallbacks from `tests/e2e/admin-reporting-degraded.spec.ts`, added fail-closed `requireIsolatedExecutionConfig` and `verifyIsolatedRunDatabaseOwnership` (checking `current_database()`, `"_anei_e2e_degraded_run_ownership"`, and clean empty tables before any fixture write or `ALTER TABLE`, plus `assureCurrentTestSession` row persistence check), and added unit contract assertions in `tests/unit/admin-query-contract.test.ts`.

---

## 2. Verification Results

### A. Static, Verification, Unit, Security-Test, Audit, Dependency Audit, and Build Checks (on `2ec12688973aa3d9ddbd2658f7b57eab09a0d3ea`)
- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`, exit `0`)
- `npm run verify` — **PASSED** (`Repository verification passed. 69 migrations found.`, exit `0`)
- `npm run check` — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors)
  - `npm run test:unit` (`tsx --conditions=react-server --test tests/unit/**/*.test.ts`) — **401 passed, 0 failed, 0 cancelled, 0 skipped** (includes new degraded-E2E isolation & DB-ownership contract test in `tests/unit/admin-query-contract.test.ts`)
  - `npm run test:security` (`tsx --conditions=react-server --test tests/security/**/*.test.ts`) — **77 passed, 0 failed, 0 cancelled, 0 skipped**
  - `npm run security:audit` (`tsx scripts/security-audit.ts`) — **PASSED** (`Security audit passed across 834 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`Standalone runtime prepared with public and .next/static assets.`)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` pre-existing `moderate` advisories in `hono`, `@hono/node-server`, `fast-uri`, `@modelcontextprotocol/sdk`, `ip-address`)

### B. Full PostgreSQL Integration Suite (unchanged `src/` & `tests/integration/` since `40a1ed6c2e27727e3d735a96149a7494d4834d3f`)
- Command (`REDIS_URL` unset): `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration`
- Result: **354 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`126276.59ms`)

### C. Outage E2E Exclusion, Fail-Closed Guards, & Isolated Execution (on `2ec12688973aa3d9ddbd2658f7b57eab09a0d3ea`)
1. **Default Suite Exclusion & Ordinary-Run Rejection Proofs:**
   - `npx playwright test --list --project=chromium`: listed 99 tests (`100` lines); confirmed `admin-reporting-degraded.spec.ts` is excluded.
   - `npx playwright test tests/e2e/admin-reporting-degraded.spec.ts --project=chromium`: failed with `Error: No tests found.` (cannot execute in default suite).
   - Direct config override without runner (`DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/postgres" PLAYWRIGHT_BASE_URL="http://localhost:3199" npx playwright test --config=playwright.degraded.config.ts --project=chromium`): failed closed immediately with `Error: Refusing to run destructive reporting outage spec outside isolated runner (npm run test:e2e:reporting-degraded).` before any DB connection, write, or DDL.
   - Spoofed `PHASE05_DEGRADED_ISOLATED=1` targeting temporary DB missing `_anei_e2e_degraded_run_ownership`: failed closed (`relation "_anei_e2e_degraded_run_ownership" does not exist`) with `0` non-system users written and `0` DDL executed.
2. **Dedicated Isolated Outage Command:**
   - Command: `PHASE05_SCREENSHOT_DIR=".../screenshots/phase-05" npm run test:e2e:reporting-degraded`
   - Result: **1 passed, 0 failed** (`9.9s`) — provisioned disposable DB, applied `0000`–`0067`, verified run ownership before fixture writes/DDL, launched dedicated standalone server on ephemeral port, passed FR (`/fr/admin/learning` `1440x900`) and AR (`/ar/admin/learning` `375x812` RTL) unavailable states, restored empty DB genuine zeroes (`0, 0, 0%, 0` on `/fr/admin/learning` & `/fr/admin?period=7d`), partial overview failure (`/fr/admin?period=90d` & `/ar/admin?period=365d`), and left **0** `anei_p05_degraded_%` databases in PostgreSQL.
3. **Default Parallel Chromium Playwright E2E Suite (excluding outage spec):**
   - Command: `npx playwright test tests/e2e/family-link-verification.spec.ts tests/e2e/admin-reporting-integrity.spec.ts --project=chromium --reporter=list`
   - Result: **5 passed, 0 failed** (`13.7s`) — verified Phase 01–03 `family-link-verification.spec.ts` (`4/4`) and Phase 05 `admin-reporting-integrity.spec.ts` (`1/1`: recorded `Tunis` / `DIRECT` vs missing `Non renseigné` / `غير محدد`, `375px` containment, and learning metrics).

---

## 3. Unverified Checks & Remaining Scope (Stopped Before Phase 06)

- **Checks NOT RUN:**
  - `npm run test:integration` was not re-executed specifically after adding `playwright.degraded.config.ts` / `scripts/run-admin-reporting-degraded-e2e.sh` because no `src/`, migration, or integration test files changed after `40a1ed6c2e27727e3d735a96149a7494d4834d3f`.
  - Non-Phase-01/05 Playwright E2E specs (`public.spec.ts`, `contact-and-escrow-workflow.spec.ts`, `course-authoring-pipeline.spec.ts`, `admin-console-redesign.spec.ts`), remote GitHub Actions CI, third-party provider live APIs (OpenAI, Flouci, Meta WhatsApp, Cloudflare Stream, external SMTP), and `k6` load testing.
  - Note on `npm run test:integration` environment: executed with `REDIS_URL` unset; Redis payload validation/corruption paths are covered via deterministic Redis test doubles in `admin-cache-corruption.test.ts` and `admin-analytics-integrity.test.ts`.
- **Remaining backlog outside Phase 05 (stopped before Phase 06):**
  - P1 LMS lesson completion telemetry hardening (`PUT /api/progress`) and non-family Playwright E2E regression fixes (`public.spec.ts`, `contact-and-escrow-workflow.spec.ts`, `course-authoring-pipeline.spec.ts`).
  - P1 AVS online booking settlement (`PENDING_PAYMENT` / Flouci escrow) pending owner merchant credentials & escrow policy sign-off.
  - Pre-existing `cloudflare-video-pipeline.test.ts:47` probabilistic `.replace(/a/g, "b")` mutation check, remaining `5` moderate advisories (`hono`, `@hono/node-server`, `fast-uri`, `@modelcontextprotocol/sdk`, `ip-address`), and owner-gated `LEGACY_UNREVIEWED` expiration policy.
