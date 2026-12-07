# Phase 08 — Full Default Playwright Suite Triage & Re-baselining

- **Branch:** `baseline_and_release_readiness` (`main` untouched; `redesign-v4` untouched)
- **Starting Phase 07 Accepted Implementation SHA:** `4632bc9e9e231267fbf44eeaba0d7e09cb6f9561` (Phase 07 report commit: `94b4fbe`)
- **Final Tested Phase 08 Implementation SHA:** `dd47c1749a6ee934c5a78775abf4663731857be8`
- **Production Runtime Mode (`start:local`):** Each Playwright run (`chromium` desktop and `mobile-chromium` mobile) executed against its own freshly migrated (`npm run db:migrate`, 71 migrations `0000`–`0069`) and seeded (`npm run db:seed`) disposable PostgreSQL database (`anei_p08_verify_chromium_<ts>` and `anei_p08_verify_mobile_chromium_<ts>`), flushed Redis state, a fresh `tests/e2e/fixtures/contact-smtp.mjs` capture instance (`127.0.0.1:2527`, `CONTACT_EMAIL=support@example.test`), and an ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`--tmpfs /data`) bucket (`anei-media-p08` on `127.0.0.1:19000`), all torn down on exit.
- **Integration & Outage Environments:**
  - `npm run test:integration` ran against disposable `postgresql://anei:anei@127.0.0.1:5432/anei_p08_integration_test` (`env -u REDIS_URL`) and dropped it on exit.
  - `npm run test:e2e:reporting-degraded` ran via `scripts/run-admin-reporting-degraded-e2e.sh` against isolated `anei_p05_degraded_<ts>_<hex>` and dropped it on exit.

---

## 1. Exact Desktop & Mobile Playwright Counts (Baseline vs Final)

### Baseline Probe (Before Phase 08 Re-baselining)
- **Desktop (`chromium`):** `60` passed, `31` failed, `12` skipped, `0` did not run (`103` total entries before Phase 08 fixture consolidation)
- **Mobile (`mobile-chromium`):** `55` passed, `36` failed, `12` skipped, `0` did not run

### Final Post-Fix Verification (`dd47c1749a6ee934c5a78775abf4663731857be8`, Fresh Disposable State per Project)
- **Discovery Check (`npx playwright test --list --project=chromium`):** `102 tests in 31 files` (`admin-reporting-degraded.spec.ts` remains excluded via `playwright.config.ts` `testIgnore`)
- **Desktop (`chromium`):**
  - **Passed:** `102`
  - **Failed:** `0`
  - **Skipped:** `0`
  - **Did Not Run:** `0`
  - **Flaky:** `0`
  - **Duration:** `76.2s`
- **Mobile (`mobile-chromium`):**
  - **Passed:** `102`
  - **Failed:** `0`
  - **Skipped:** `0`
  - **Did Not Run:** `0`
  - **Flaky:** `0`
  - **Duration:** `85.1s`
- **Isolated Outage E2E (`npm run test:e2e:reporting-degraded`):**
  - **Passed:** `1` (`0` failed, `0` skipped, `8.9s`)
  - Verified `admin-reporting-degraded.spec.ts` remains excluded from `npx playwright test --list` and only `admin-reporting-integrity.spec.ts` appears in default discovery.

---

## 2. Root Causes Triaged & Fixes Applied (`dd47c1749a6ee934c5a78775abf4663731857be8`)

1. **Isolated Per-Test Auth Fixture (`tests/e2e/fixtures/isolated-auth.ts`):**
   - `src/app/api/auth/[...all]/route.ts` enforces per-`(clientIp, canonicalEmail)` login brute-force throttling (`5` attempts per `900s`), which caused parallel E2E files sharing `admin@anei.local`, `learner@anei.local`, `parent@anei.local`, and `avs@anei.local` to collide with HTTP `429`.
   - Added [`createIsolatedUser`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L20-L139), [`assureCurrentTestSession`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L141-L162), [`signInWithIsolatedUser`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L164-L188), and [`createIsolatedPasswordResetToken`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L190-L205) so each test clones an isolated user with unique email (`anei.local` or `example.test` for SMTP capture), active `persona_membership`, optional enrollments, and scoped cleanup without weakening `src/` rate limits, Better Auth, or RBAC.
   - Updated [`signInWithIsolatedUser`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L164-L188) to await the Better Auth session cookie plus `LoginWizard` inline Step 2 (`[data-login-step="2"]`) or post-login navigation, removing the stale `/[locale]/verification-channel` redirect assumption.

2. **Persona Authorization Alignment (`inclusive-dashboard-routes.spec.ts`, `persona-dashboards-redesign.spec.ts`):**
   - [`requireActivePersona`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/auth/session.ts#L199-L214) intentionally enforces matching active personas (`TEACHER`, `ORGANIZATION`, `SPECIALIST`) and redirects `ADMIN`/`SUPER_ADMIN` to `/[locale]/admin`.
   - Updated `inclusive-dashboard-routes.spec.ts` and `persona-dashboards-redesign.spec.ts` to authenticate isolated active `TEACHER`, `SPECIALIST`, `ORGANIZATION`, `PARENT`, and `AVS` accounts when testing their respective workspaces while keeping server-side persona gating intact.

3. **Auth Journey, Recovery & Channel Security Specs (`auth-journey.spec.ts`, `forgot-password.spec.ts`, `reset-password.spec.ts`, `verify-email-and-channels.spec.ts`):**
   - Aligned selectors with `AuthShell`, [`AuthWizardProgress`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/components/auth/AuthWizardProgress.tsx#L17-L80) (`المرحلة X من 2` in Arabic), `VerifyEmailPendingForm`, `ForgotPasswordWizard` (link-based anti-enumeration flow), and `ResetPasswordWizard` (real `password_reset_tokens` DB records).
   - Navigated explicitly to `/[locale]/verification-channel` after Step 1 login (`{ assureSession: false }`) and used `emailDomain: "example.test"` so `contact-smtp.mjs` tests real OTP SMTP delivery.

4. **Admin & Public Catalog Selectors (`admin-connectivity-audit.spec.ts`, `admin-console-redesign.spec.ts`, `admin-editor.spec.ts`, `admin-sidebar-scroll-and-search.spec.ts`, `admin-support-and-creation.spec.ts`, `brand-logo.spec.ts`, `avs-directory.spec.ts`):**
   - Updated strict password selectors (`#login-password-input`), `AdminShell` mobile drawer ARIA controls (`button[aria-controls="admin-navigation-drawer"]`), course creation link (`/admin/courses/new`), resource summary (`Ajouter une ressource`), native `<dialog>` AVS booking modal, and removed stale `.ah-hero-logo-intro` / `.admin-search-input` assumptions while preserving desktop/mobile RTL, drawer focus, and permission assertions.
   - Replaced all hardcoded external screenshot paths across specs with Playwright `testInfo.outputPath(...)`.

5. **Learning Experience, Assessment, Telemetry & Self-Contained TSA Seed (`assessment-experience.spec.ts`, `contact-and-escrow-workflow.spec.ts`, `course-room.spec.ts`, `learning-experience-upgrade.spec.ts`, `lesson-progress-telemetry.spec.ts`, `student-dashboard-redesign.spec.ts`, `student-mentor-banner-qa.spec.ts`, `scripts/seed-autism-course.ts`):**
   - Updated learner dashboard KPI assertions to `"Indicateurs de progression"` / `"Progression générale"` and Arabic course-room headings (`"النص المزامن"`, `"تدرّب بعد الفيديو"`).
   - Added idempotent TSA course + learning-upgrade seeding in `learning-experience-upgrade.spec.ts` `beforeAll` and hardened [`seedAutismData`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/scripts/seed-autism-course.ts#L892-L923) against PostgreSQL FK `23503` races when concurrent E2E cleanups delete transient users.
   - Bounded the 20-request `PUT /api/progress` burst assertion in [`lesson-progress-telemetry.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/lesson-progress-telemetry.spec.ts#L116-L136) against measured `burstElapsedSec * 2.1 + 2` (`< 30s` against `300s` requested) so parallel worker contention never causes a `5s` vs `6s` false flake while enforcing the exact Phase 06 server playback-rate ceiling.

---

## 3. Non-E2E Verification Gates (Run After Final Edits)

- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`)
- `npm run verify` — **PASSED** (exit `0`)
- `npm run check` — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED**
  - `npm run lint` (`eslint .`) — **PASSED**
  - `npm run test:unit` — **401 passed, 0 failed** (`7` suites)
  - `npm run test:security` — **77 passed, 0 failed**
  - `npm run security:audit` — **PASSED** (`Security audit passed across 835 source files and 189 mutating routes.`)
  - `npm run build` — **PASSED** (`Standalone runtime prepared with public and .next/static assets.`)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` pre-existing `moderate` advisories in `hono`/`@hono/node-server`/`fast-uri`/`ip-address`)
- `env -u REDIS_URL DATABASE_URL=... TEST_DATABASE_URL=... npm run test:integration` — **361 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`126714.25ms`, disposable DB dropped cleanly; **0** leftover `anei_p08_*` / `anei_p05_degraded_*` / `anei_restore_drill_*` databases and **0** leftover test MinIO containers verified).

---

## 4. Remaining Blockers & External Scope Limits (Stopped Before Phase 09)

- **Default E2E Suite Blockers:** None (`0` failing and `0` skipped tests in both `chromium` and `mobile-chromium` when executed against freshly seeded PostgreSQL + Redis + MinIO `--tmpfs` + loopback `contact-smtp.mjs` + `CONTACT_EMAIL=support@example.test` + `ANEI_SPECIALIST_TEST_DATABASE_URL`).
- **Environment Prerequisites for Standalone E2E Execution:** Running `specialist-booking-pipeline.spec.ts`, `family-link-verification.spec.ts`, and `contact-delivery.spec.ts` without environment skips requires explicit local loopback vars (`ANEI_SPECIALIST_TEST_DATABASE_URL`, `STORAGE_PROVIDER=s3-compatible` with S3/MinIO bucket & credentials, `CONTACT_TEST_SMTP_CAPTURE_DIR` with `contact-smtp.mjs`, and `CONTACT_EMAIL` ending in `@example.test`).
- **External / Unverified in Local Run:** Interactive Google OAuth consent, live Flouci merchant webhooks, Cloudflare Stream uploads, Meta WhatsApp Cloud API delivery, OpenAI tool calls, `k6` load testing, and remote GitHub Actions CI.
