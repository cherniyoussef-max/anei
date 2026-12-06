# Phase 05 — Admin Analytics & Operations Reporting Integrity Hardening

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 04 Accepted Implementation SHA:** `cab77469cc1753aa3fa2a17b06006487e0c6faf2` (Phase 04 report commit: `8cd8340cd91b743e7339933a8f3a2d61ef52a824`)
- **Previous Phase 05 Checkpoint SHA:** `eac09fbcf6418a5300a437b87c5c6da89ad8fbc5` (checkpoint report commit: `5dddfbac7521766ff632df5b106cc8b9a67b3795`)
- **Final Tested Phase 05 Implementation SHA:** `40a1ed6c2e27727e3d735a96149a7494d4834d3f`
- **Isolated Databases:** Disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` on `pgvector/pgvector:0.8.6-pg17` (all 69 migrations `0000`–`0067` applied from empty; dropped after verification; shared DB untouched)
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data:rw,size=64m` on `127.0.0.1:9100` (bucket `anei-test-bucket`, removed on teardown)

---

## 1. Summary of Phase 05 Changes

1. **Removed Runtime DDL, Synthetic/Zero Fallbacks, and Versioned + Validated Reporting Caches (`src/modules/admin/queries/admin-operations.ts`, `src/modules/admin/queries/admin-analytics.ts`)**
   - Versioned all reporting cache keys to `v2`:
     - Operations cache keys: `admin:ops:v2:learning`, `admin:ops:v2:courses`, `admin:ops:v2:commerce`, `admin:ops:v2:content`.
     - Dashboard cache keys: `admin:overview:v2:${period}`, `admin:growth:v2:${period}`, `admin:distributions:v2`, `admin:onboarding:v2:analytics`, `admin:marketing:v2:analytics`.
   - Added strict runtime payload validators in `withOperationsCache` and `withDashboardCache` (`isLearningOperationsMetrics`, `isMetricRow`, `isContentCounts`, `isAdminOverviewPayload`, `isAdminGrowthPayload`, `isAdminDistributionsPayload`, `isOnboardingAnalyticsPayload`, `isMarketingAnalyticsPayload`) so both L1 memory-cache entries and parsed Redis JSON entries reject old learning payloads (`{ total, secondary, tertiary, amount }`), JSON `null`, wrong periods, or missing required fields—logging `admin.operations_cache_invalid` / `admin.dashboard_cache_invalid` (without leaking raw cached payloads) and falling back cleanly to live PostgreSQL computation without producing blank or invented metrics.
   - Replaced `0::int amount` in `getLearningOperations()` with persisted certificate counts (`certificates`) and added `loadLearningOperationsSnapshot()` (`{ status: "ok", data } | { status: "degraded", errorName }`) while keeping `getLearningOperations()` throwing on direct calls.
   - Kept runtime DDL (`ensureAvsBookingColumns()`) and `.catch(() => ...)` / fake `{ source: "DIRECT", count: 1 }` onboarding fallbacks completely removed.

2. **Bilingual Unavailable State on `/[locale]/admin/learning` & Overview Partial-Failure Alert (`src/modules/admin/components/AdminMetricWorkspace.tsx`, `src/app/[locale]/admin/learning/page.tsx`, `src/app/[locale]/admin/page.tsx`)**
   - Added optional `alert?: string` prop on `AdminMetricWorkspace` rendering `<AdminInfoBanner variant="error" className="mb-4">{alert}</AdminInfoBanner>`.
   - Updated `/[locale]/admin/learning` (`force-dynamic`) to use `loadLearningOperationsSnapshot()`: on PostgreSQL error it displays an explicit bilingual FR/AR alert (`Impossible de charger les indicateurs pédagogiques depuis PostgreSQL...` / `تعذّر تحميل مؤشرات التعلّم من قاعدة البيانات...`) and `Indisponible` / `غير متاح` across all four KPI cards rather than fake zeroes or crashing; when PostgreSQL succeeds on an empty dataset, it continues rendering genuine `0` / `0%` values with zero error alerts.
   - Kept `/[locale]/admin` overview partial-failure handling via `loadAdminDashboardSnapshot(period)` so failing sections render an explicit bilingual alert and `Indisponible` / `غير متاح` while authentication and unaffected reporting panels continue rendering live PostgreSQL data.

3. **Unspecified Governorate & Acquisition Source Reporting (`src/modules/admin/queries/admin-analytics.ts`, `src/app/[locale]/admin/page.tsx`)**
   - Replaced SQL `'Tunis'` defaults on missing governorates in `computeAdminDistributions()` (`avs_profiles.governorate_fr`) and `computeAdminOnboardingAnalytics()` (`user_onboarding_analytics.governorate`, `user_profile.governorate`, `avs_profiles.governorate_fr`) with `'Non renseigné'`.
   - Replaced SQL `'DIRECT'` default on missing `user_onboarding_analytics.acquisition_source` with `'UNSPECIFIED'` mapped to `"Non renseigné"` in `sourceLabels`, localized as `"غير محدد"` in Arabic on `/[locale]/admin`.
   - Recorded `'Tunis'` and `'DIRECT'` values continue counting only recorded rows, cleanly separated from missing/unspecified values.

4. **Phase 01–04 Invariants Preserved**
   - Preserved all Phase 01–04 family-access boundaries, revocation, appointment ownership (`appointment.student_user_id`), RAG revision safety, FR/AR batching, and full-corpus SQL retrieval regressions.

---

## 2. Verification Results

All static, build, unit, security, audit, and Playwright E2E checks below ran cleanly **after** the final edit (`40a1ed6c2e27727e3d735a96149a7494d4834d3f`); `npm run test:integration` ran cleanly on the final production and integration test code (`tests/e2e/admin-reporting-degraded.spec.ts` was the only file edited afterward for the `#__next-route-announcer__` locator).

### A. Static, Verification, Unit, Security-Test, Audit, Dependency Audit, and Build Checks
- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`, exit `0`)
- `npm run verify` — **PASSED** (`Repository verification passed. 69 migrations found.`, exit `0`)
- `npm run check` — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors)
  - `npm run test:unit` (`tsx --conditions=react-server --test tests/unit/**/*.test.ts`) — **400 passed, 0 failed, 0 cancelled, 0 skipped** (includes `tests/unit/admin-query-contract.test.ts` verifying `v2` cache keys, invalid-cache logging, no `'Tunis'`/`'DIRECT'` SQL fallback on missing values, and `loadLearningOperationsSnapshot` usage; note an intermediate run prior to re-run hit a 1.6% pre-existing probabilistic edge case in `tests/unit/cloudflare-video-pipeline.test.ts:47` when a generated SHA-256 hex digest contained zero `'a'` characters for `.replace(/a/g, "b")`, and the final clean run passed `400/400`)
  - `npm run test:security` (`tsx --conditions=react-server --test tests/security/**/*.test.ts`) — **77 passed, 0 failed, 0 cancelled, 0 skipped**
  - `npm run security:audit` (`tsx scripts/security-audit.ts`) — **PASSED** (`Security audit passed across 834 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`Standalone runtime prepared with public and .next/static assets.`)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` pre-existing `moderate` advisories in `hono`, `@hono/node-server`, `fast-uri`, `@modelcontextprotocol/sdk`, `ip-address`)

### B. Full PostgreSQL Integration Suite (`anei_v4_baseline_test`, `0000`–`0067`)
- Command (run with `REDIS_URL` unset so `ioredis` sockets do not hold subprocesses open):
  `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration`
- Result: **354 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`126276.59ms`)
  - Includes `tests/integration/admin-analytics-integrity.test.ts` verifying `v2` cache keys, rejection + PostgreSQL fallback for old learning payloads (`{ total, secondary, tertiary, amount }`), JSON `null`, and missing required fields without blank/invented metrics, `loadLearningOperationsSnapshot()` degradation, and separated `'Tunis'` / `'DIRECT'` vs missing (`'Non renseigné'` / `'UNSPECIFIED'`) reporting.
  - Preserves all Phase 01–04 integration suites (`admin-cache-corruption.test.ts`, `ai-core.test.ts`, `family-link-lifecycle.test.ts`, `family-link-verified-policy.test.ts`, `parent-children-flow.test.ts`, `care-relationships.test.ts`, `crm.test.ts`, `appointments.test.ts`, `migrations-safety.test.ts`, etc.).

### C. Two-Stage Isolated Chromium Playwright E2E & Visual Verification (`anei_v4_baseline_test` + ephemeral `anei-phase05-minio`)
- **Stage 1 (Isolated `--workers=1` before warm cache / populated fixtures):**
  - Command: `npx playwright test tests/e2e/admin-reporting-degraded.spec.ts --project=chromium --workers=1 --reporter=list`
  - Result: **1 passed, 0 failed** (`10.9s`) — verifies in live Chromium:
    - Temporarily renaming `enrollments`: `/fr/admin/learning` (`1440x900`) and `/ar/admin/learning` (`375x812`, `dir="rtl"`) display bilingual unavailable alerts and `Indisponible` / `غير متاح` across all 4 cards while admin authentication stays active.
    - Restored empty DB: `/fr/admin/learning` shows genuine `0, 0, 0%, 0` and `/fr/admin?period=7d` renders PostgreSQL status with `0` error alerts.
    - Temporarily renaming `avs_booking_requests`: `/fr/admin?period=90d` (`1440x900`) and `/ar/admin?period=365d` (`1440x900`, `dir="rtl"`) render the explicit partial-failure alert (`Indicateurs clés` / `المؤشرات الرئيسية`) and `Indisponible` / `غير متاح` KPIs while auth and unaffected analytics sections remain operational.
- **Stage 2 (Restarted fresh standalone server, populated DB & MinIO object storage):**
  - Command: `npx playwright test tests/e2e/family-link-verification.spec.ts tests/e2e/admin-reporting-integrity.spec.ts --project=chromium --reporter=list`
  - Result: **5 passed, 0 failed** (`14.5s`) — covers:
    - Phase 01–03 `family-link-verification.spec.ts` (`4/4` passing).
    - Phase 05 `admin-reporting-integrity.spec.ts` (`1/1` passing): seeds recorded `'Tunis'` + `'DIRECT'` alongside missing (`''` governorate, `null` acquisition_source) and verifies both `"Tunis"` and `"Non renseigné"` (`"غير محدد"` on `/ar/admin`), `375px` mobile card containment without horizontal overflow, and `/fr/admin/learning` / `/ar/admin/learning` persisted KPIs.
- **Visual screenshot inspection (`screenshots/phase-05/`):** Inspected `admin_learning_degraded_fr_1440.png`, `admin_learning_degraded_ar_375.png`, `admin_overview_partial_outage_fr_1440.png`, `admin_overview_partial_outage_ar_1440.png`, `admin_overview_fr_1440.png`, and `admin_overview_ar_1440.png` directly — confirming crisp contrast, RTL alignment, mobile fit, and clean unaffected panels.
- Ephemeral `anei-phase05-minio`, disposable DB `anei_v4_baseline_test`, `test-results/`, and `playwright-report/` were removed after verification.

---

## 3. Unverified Checks & Remaining Scope (Stopped Before Phase 06)

- **Checks NOT RUN:**
  - Non-Phase-01/05 Playwright E2E specs (`public.spec.ts`, `contact-and-escrow-workflow.spec.ts`, `course-authoring-pipeline.spec.ts`, `admin-console-redesign.spec.ts`), live remote GitHub Actions CI workflow, third-party provider APIs (OpenAI, Flouci, Meta WhatsApp, Cloudflare Stream, external SMTP), and `k6` load testing.
  - Note on `npm run test:integration` environment: executed with `REDIS_URL` unset (exercising the in-memory + fail-open Redis-outage paths for live DB integration tests, while corrupted/stale/null Redis payload handling was tested in `admin-cache-corruption.test.ts` and `admin-analytics-integrity.test.ts` via deterministic Redis test doubles).
- **Remaining backlog outside Phase 05 (stopped before Phase 06):**
  - P1 LMS lesson completion telemetry hardening (`PUT /api/progress`) and non-family Playwright E2E regression fixes (`public.spec.ts`, `contact-and-escrow-workflow.spec.ts`, `course-authoring-pipeline.spec.ts`).
  - P1 AVS online booking settlement (`PENDING_PAYMENT` / Flouci escrow) pending owner merchant credentials & escrow policy sign-off.
  - Pre-existing `cloudflare-video-pipeline.test.ts:47` probabilistic `.replace(/a/g, "b")` mutation check, remaining `5` moderate advisories (`hono`, `@hono/node-server`, `fast-uri`, `@modelcontextprotocol/sdk`, `ip-address`), and owner-gated `LEGACY_UNREVIEWED` expiration policy.
