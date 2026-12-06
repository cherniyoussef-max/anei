# Phase 05 — Admin Analytics & Operations Reporting Integrity Hardening

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 04 Accepted Implementation SHA:** `cab77469cc1753aa3fa2a17b06006487e0c6faf2` (Phase 04 report commit: `8cd8340cd91b743e7339933a8f3a2d61ef52a824`)
- **Tested Phase 05 Implementation SHA:** `eac09fbcf6418a5300a437b87c5c6da89ad8fbc5`
- **Isolated Databases:** Disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` on `pgvector/pgvector:0.8.6-pg17` (all 69 migrations `0000`–`0067` applied from empty; dropped after verification; shared DB untouched)
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data:rw,size=64m` on `127.0.0.1:9100` (bucket `anei-phase05-test`, removed on teardown)

---

## 1. Summary of Phase 05 Changes

1. **Removed Runtime DDL & Silent/Synthetic Metric Fallbacks (`src/modules/admin/queries/admin-analytics.ts`)**
   - Removed `ensureAvsBookingColumns()` (`ALTER TABLE "avs_booking_requests" ...`) from runtime dashboard reads (`avs_booking_requests` schema columns are already owned by migrations `0041`/`0045`/`0053`/`0057`).
   - Removed all silent PostgreSQL `try/catch` and `.catch(() => ({ rows: [] }))` fallbacks across `computeAdminOverview`, `computeAdminGrowth`, `computeAdminDistributions`, and `computeAdminOnboardingAnalytics` so database errors propagate cleanly and never poison Redis or in-memory caches with fake `0`s or empty arrays.
   - Removed the fabricated `{ source: "DIRECT", count: 1 }` row when `user_onboarding_analytics` has zero rows (`acquisitionSources` now returns `[]` cleanly when empty).
   - Added `loadAdminDashboardSnapshot(period)` returning explicit per-section health (`{ status: "ok", data } | { status: "degraded", errorName }`) plus `degradedSections` across `overview`, `growth`, `distributions`, and `onboarding`, alongside test seam `setAdminAnalyticsDbExecutorForTests`.

2. **Removed `0::int` Placeholder & Hardened Operations Cache (`src/modules/admin/queries/admin-operations.ts`, `src/app/[locale]/admin/learning/page.tsx`)**
   - Replaced `0::int amount from enrollments` in `getLearningOperations()` with real persisted certificate counts `(select count(*)::int from certificates) as certificates` (`LearningOperationsMetrics`).
   - Hardened `withOperationsCache` against malformed JSON cache entries (`admin.operations_cache_corrupt` logs only `error.name`, never the cached payload) while preserving Redis outage degradation and DB error propagation.
   - Updated `/[locale]/admin/learning` to display all four persisted metrics (`Inscriptions`, `Terminées`, `Progression moyenne`, `Certificats délivrés` in FR & AR).

3. **Explicit Degraded-State UI & Mobile 375px Card Containment (`src/app/[locale]/admin/page.tsx`, `src/modules/admin/components/AdminInfoBanner.tsx`, `src/modules/admin/components/AdminActionCard.tsx`)**
   - Replaced `.catch(() => fallbackOverview)` / `.catch(() => [])` in `/[locale]/admin` with `loadAdminDashboardSnapshot(period)`.
   - Added `variant="info" | "warning" | "error"` (`role="alert"` on error/warning) to `AdminInfoBanner`; when any dashboard section fails, `/[locale]/admin` renders an explicit bilingual alert naming degraded sections and renders `Indisponible` / `غير متاح` instead of synthetic zero KPI cards or misleading `"connectée en temps réel"` status text.
   - Fixed category/pathology percentage progress bar widths so `0` counts render `0%` width rather than minimum `5%`/`10%` bars.
   - Fixed CSS grid `min-width: auto` card clipping observed during Playwright visual inspection at `375px` (`AdminActionCard`: added `min-w-0 w-full` and `flex-wrap` on the title/badge row).

4. **Phase 01–04 Invariants Preserved**
   - Kept all Phase 01–04 family-access boundaries, revocation, appointment ownership (`appointment.student_user_id`), RAG revision safety, FR/AR batching, and full-corpus SQL retrieval regressions green.

---

## 2. Verification Results

All checks below ran cleanly **after** the final implementation and test edit (commit `eac09fbcf6418a5300a437b87c5c6da89ad8fbc5`).

### A. Static, Verification, Unit, Security-Test, Audit, Dependency Audit, and Build Checks
- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`, exit `0`)
- `npm run verify` — **PASSED** (`Repository verification passed. 69 migrations found.`, exit `0`)
- `npm run check` — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors)
  - `npm run test:unit` (`tsx --conditions=react-server --test tests/unit/**/*.test.ts`) — **400 passed, 0 failed, 0 skipped** (includes new no-DDL/no-placeholder/no-fake-fallback assertions in `tests/unit/admin-query-contract.test.ts`)
  - `npm run test:security` (`tsx --conditions=react-server --test tests/security/**/*.test.ts`) — **77 passed, 0 failed, 0 skipped**
  - `npm run security:audit` (`tsx scripts/security-audit.ts`) — **PASSED** (`Security audit passed across 834 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`Standalone runtime prepared with public and .next/static assets.`)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` pre-existing `moderate` advisories in `hono` / `@hono/node-server` / `fast-uri` / `ip-address`)

### B. Full PostgreSQL Integration Suite (`anei_v4_baseline_test`, `0000`–`0067`)
- Command: `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration`
- Result: **352 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`126548.45ms`)
  - Includes new `tests/integration/admin-analytics-integrity.test.ts` verifying real persisted DB counts without synthetic onboarding rows, explicit error propagation & non-poisoning cache behavior under full and partial PostgreSQL failures via `loadAdminDashboardSnapshot`, and corrupt Redis cache resilience in `getLearningOperations()`.
  - Keeps all Phase 01–04 integration suites green (`ai-core.test.ts`, `family-link-lifecycle.test.ts`, `family-link-verified-policy.test.ts`, `parent-children-flow.test.ts`, `care-relationships.test.ts`, `crm.test.ts`, `appointments.test.ts`, `migrations-safety.test.ts`, `admin-cache-corruption.test.ts`, etc.).

### C. Real-HTTP Playwright E2E & Browser Visual Verification (`anei_v4_baseline_test` + ephemeral `anei-phase05-minio`)
- Command:
  `npx playwright test tests/e2e/family-link-verification.spec.ts tests/e2e/admin-reporting-integrity.spec.ts --project=chromium --reporter=list`
- Result: **5 passed, 0 failed, 0 skipped** (`15.4s`) — covers:
  - Phase 01–03 `family-link-verification.spec.ts` (`4/4` passing: verified links, revocation, care access, CRM contact ownership & `/parent`, `/parent/enfants`, care-team API).
  - Phase 05 `admin-reporting-integrity.spec.ts`: `/fr/admin` (`1440x900` & `375x812` with `scrollWidth <= clientWidth` and first-card right-edge `<= 375`), `/ar/admin` (`1440x900`, `dir="rtl"`), `/fr/admin/learning` (`4` persisted KPI cards including `Certificats délivrés`), and `/ar/admin/learning` (`375x812`, `dir="rtl"`, `4` cards).
- Visual screenshot inspection (`screenshots/phase-05/`): verified desktop FR (`1440px`), RTL desktop AR (`1440px`), learning workspace (`1440px`), and re-verified fixed mobile FR (`375px`) after addressing `AdminActionCard` wrapping/grid width clipping.
- Ephemeral container (`anei-phase05-minio`), disposable DB (`anei_v4_baseline_test`), `test-results/`, and `playwright-report/` cleaned up after verification.

---

## 3. Unverified Checks & Remaining Scope (Stopped Before Phase 06)

- **Checks NOT RUN:**
  - Live browser SSR rendering of `/fr/admin` while PostgreSQL is actively failing (`degraded` alert banner state verified at the data-loader + TypeScript/SSR build levels and in `admin-analytics-integrity.test.ts`; live browser HTTP render under simulated partial DB outage was not run via Playwright).
  - Non-Phase-01/05 Playwright E2E specs (`public.spec.ts`, `contact-and-escrow-workflow.spec.ts`, `course-authoring-pipeline.spec.ts`, `admin-console-redesign.spec.ts`), live remote GitHub Actions CI run, third-party provider calls (OpenAI, Flouci, Meta WhatsApp, Cloudflare Stream, SMTP), and `k6` load testing.
- **Remaining backlog outside Phase 05 (stopped before Phase 06):**
  - P1 LMS lesson completion telemetry hardening (`PUT /api/progress`) and non-family Playwright E2E regression fixes (`public.spec.ts`, `contact-and-escrow-workflow.spec.ts`, `course-authoring-pipeline.spec.ts`).
  - P1 AVS online booking settlement (`PENDING_PAYMENT` / Flouci escrow) pending owner merchant credentials & escrow policy sign-off.
  - Remaining `5` moderate advisories (`hono`, `@hono/node-server`, `fast-uri`, `ip-address`) and owner-gated `LEGACY_UNREVIEWED` expiration policy.
