# Phase 06 — LMS Progress Telemetry Hardening & E2E Baseline Restoration

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 05 Accepted Implementation SHA:** `2ec12688973aa3d9ddbd2658f7b57eab09a0d3ea` (Phase 05 report commit: `ed59ec46b48588962e1013865fa06493b6773a31`)
- **Tested Phase 06 Implementation SHA:** `e74e32d514c1e6e8af76a97894b92d03f3e2f962`
- **Isolated Databases:**
  - Integration & default-suite E2E: disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` on `pgvector/pgvector:0.8.6-pg17` (all 69 migrations `0000`–`0067` applied from empty + `npm run db:seed` for E2E; dropped after verification; shared DB untouched).
  - Outage E2E: dedicated disposable per-run `anei_p05_degraded_<utc_ts>_<hex>` created and dropped automatically by `scripts/run-admin-reporting-degraded-e2e.sh` (zero leftover databases verified).
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data:rw,size=64m` on `127.0.0.1:9100` (bucket `anei-test-bucket`, removed on teardown).

---

## 1. Summary of Phase 06 Changes

1. **Server-Side Video Watch Telemetry Bounds (`src/server/services/progress.ts`, `tests/integration/progress-telemetry-integrity.test.ts`)**
   - Hardened `updateLessonProgress` against single-request watch-time spoofing on video lessons (`hasVideo && targetDuration > 0`):
     - Bounds accepted progress advancement by real elapsed wall-clock time since `previous.updatedAt` (or `enrollment.enrolledAt` for the initial request) at up to `2.0×` playback speed (`Math.ceil(elapsedSeconds * 2.0) + 2`).
     - Caps the initial unauthenticated-history progress ping (`!previous && targetDuration >= 30`) at `Math.max(20, Math.floor(targetDuration * 0.5))`, ensuring a single forged request (`watchedSeconds = targetDuration`) never crosses the `90%` (`Math.ceil(targetDuration * 0.9)`) completion threshold, awards points, completes the course, or mints an `ANEI-...` certificate even long after enrollment.
     - For uploaded/stream video lessons with `durationSeconds = 0`, requires `watchedSeconds > 0` alongside `completed: true` (`0`-second watch spoofing cannot complete a video lesson), while preserving `MarkLessonCompleteButton` (`watchedSeconds: 1, completed: true`) on non-video/text/YouTube lessons.
     - Returns server-accepted `watchedSeconds` in the response payload.

2. **Video Completion Rounding & Second-Lesson E2E Playback Timing (`src/components/learning/VideoLessonPlayer.tsx`, `tests/e2e/course-authoring-pipeline.spec.ts`)**
   - Updated `saveProgress` in `VideoLessonPlayer.tsx` so natural video completion (`markCompleted || video.current?.ended`) rounds fractional sub-second playback (`Math.round`) instead of floor-truncating `4.99s` to `4s` below a `5s` (`90% = 5`) completion target.
   - Increased the Lesson 2 (`durationSeconds: 5` against `public/demo/inclusion-intro.mp4`, measured `5.000000s` via `ffprobe`) completion poll timeout in `tests/e2e/course-authoring-pipeline.spec.ts` from the 5s default to `15_000ms` so real 5s HTML5 playback plus `/api/progress` persistence finishes cleanly.

3. **Seeded Demo Learner Persona Fix & Restored Public/Admin E2E Selectors (`scripts/seed.ts`, `src/components/auth/LoginWizard.tsx`, `tests/e2e/public.spec.ts`, `tests/e2e/contact-and-escrow-workflow.spec.ts`)**
   - Fixed `scripts/seed.ts` (`profileType: "teacher"` -> `"learner"`, plus active primary `STUDENT` `persona_membership` upsert for `learner@anei.local`), resolving the streamed `/fr/pending-review` redirect on `/fr/dashboard` that aborted subsequent `/fr/dashboard/formations` navigation with `net::ERR_ABORTED`.
   - Added `data-testid="google-sign-in"` on the Google button in `LoginWizard.tsx` when `googleConfigured` is true.
   - Aligned `tests/e2e/public.spec.ts` and `tests/e2e/contact-and-escrow-workflow.spec.ts` with the redesigned `MobileMenu` trigger (`.mobile-menu-wrap button[aria-controls="public-mobile-menu"]`), Arabic `LoginWizard` heading/labels (`تسجيل الدخول إلى حسابك`, `البريد الإلكتروني`, `كلمة المرور`), conditional Google provider controls, exact password field matching (`{ exact: true }` to avoid matching `"Afficher le mot de passe"`), and Step 2 inline OTP / `/fr/verification-channel` flow while keeping all security, focus, RTL, mobile containment, and RBAC assertions intact.

4. **Phase 01–05 Regressions & Outage Spec Isolation Preserved**
   - Kept `tests/e2e/admin-reporting-degraded.spec.ts` excluded from `playwright.config.ts` and runnable only through `npm run test:e2e:reporting-degraded`.

---

## 2. Verification Results

### A. Static, Verification, Unit, Security-Test, Audit, Dependency Audit, and Build Checks (on `e74e32d514c1e6e8af76a97894b92d03f3e2f962`)
- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`, exit `0`)
- `npm run verify` — **PASSED** (`Repository verification passed. 69 migrations found.`, exit `0`)
- `npm run check` — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors)
  - `npm run test:unit` (`tsx --conditions=react-server --test tests/unit/**/*.test.ts`) — **401 passed, 0 failed, 0 cancelled, 0 skipped**
  - `npm run test:security` (`tsx --conditions=react-server --test tests/security/**/*.test.ts`) — **77 passed, 0 failed, 0 cancelled, 0 skipped**
  - `npm run security:audit` (`tsx scripts/security-audit.ts`) — **PASSED** (`Security audit passed across 834 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`Standalone runtime prepared with public and .next/static assets.`)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` pre-existing `moderate` advisories in `hono`, `@hono/node-server`, `fast-uri`, `@modelcontextprotocol/sdk`, `ip-address`)

### B. Full PostgreSQL Integration Suite (`anei_v4_baseline_test`, `0000`–`0067`)
- Command (`REDIS_URL` unset; executed after final `src/server/services/progress.ts` & `tests/integration/progress-telemetry-integrity.test.ts` edits):
  `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration`
- Result: **355 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`126328.41ms`)
  - Includes new `tests/integration/progress-telemetry-integrity.test.ts` verifying instantaneous 300s watch-time spoofing block, Day-N 1-shot 50% cap (`<= 120s` on 240s video), progressive elapsed completion, `0`-duration video rejection, and text-lesson completion parity alongside all Phase 01–05 integration suites.

### C. Playwright E2E Verification (on `e74e32d514c1e6e8af76a97894b92d03f3e2f962`)
1. **Repaired Baseline + Phase 01–05 Parallel Chromium E2E Suite (6 specs against `db:migrate && db:seed` + ephemeral MinIO):**
   - Command: `npx playwright test tests/e2e/public.spec.ts tests/e2e/contact-and-escrow-workflow.spec.ts tests/e2e/course-authoring-pipeline.spec.ts tests/e2e/course-room.spec.ts tests/e2e/family-link-verification.spec.ts tests/e2e/admin-reporting-integrity.spec.ts --project=chromium --reporter=list`
   - Result: **27 passed, 0 failed, 0 skipped** (`38.7s`) — restores all 10 previously failing tests across `public.spec.ts`, `contact-and-escrow-workflow.spec.ts`, and `course-authoring-pipeline.spec.ts` (`37.1s`) while keeping `course-room.spec.ts` (`2/2`), `family-link-verification.spec.ts` (`4/4`), and `admin-reporting-integrity.spec.ts` (`1/1`) green.
2. **Default-Suite Exclusion & Dedicated Isolated Outage E2E Command:**
   - `npx playwright test --list --project=chromium | (! grep -q "admin-reporting-degraded.spec.ts")` — **PASSED** (outage spec excluded from default suite).
   - `PHASE05_SCREENSHOT_DIR=".../screenshots/phase-05" npm run test:e2e:reporting-degraded` — **1 passed, 0 failed** (`9.9s`), with **0** `anei_p05_degraded_%` leftover databases verified afterward.

---

## 3. Unverified Checks & Remaining Scope (Stopped Before Phase 07)

- **Checks NOT RUN:**
  - Remaining default Playwright E2E specs outside the 6-spec + isolated-outage run (`about-page.spec.ts`, `admin-connectivity-audit.spec.ts`, `admin-console-redesign.spec.ts`, `admin-editor.spec.ts`, `admin-sidebar-scroll-and-search.spec.ts`, `admin-support-and-creation.spec.ts`, `assessment-experience.spec.ts`, `auth-journey.spec.ts`, `avs-directory-redesign.spec.ts`, `avs-directory.spec.ts`, `brand-logo.spec.ts`, `contact-delivery.spec.ts`, `forgot-password.spec.ts`, `home-hero-cta.spec.ts`, `inclusive-dashboard-routes.spec.ts`, `learning-experience-upgrade.spec.ts`, `persona-dashboards-redesign.spec.ts`, `reset-password.spec.ts`, `signup-role-selection.spec.ts`, `specialist-booking-pipeline.spec.ts`, `specialist-directory.spec.ts`, `student-dashboard-redesign.spec.ts`, `student-mentor-banner-qa.spec.ts`, `verify-email-and-channels.spec.ts`) and `mobile-chromium` project.
  - Note: Google OAuth interactive tests in `public.spec.ts` (`Google login exposes loading and safe error fallbacks` and `Better Auth accepts safe locale callbacks...`) exited early because `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are intentionally unset in this isolated environment.
  - `npm run test:integration` was executed after final production/integration code edits and was not re-run solely for `scripts/seed.ts` (not imported by `test:integration`).
  - Remote GitHub Actions CI run, live third-party provider APIs (OpenAI, Flouci, Meta WhatsApp, Cloudflare Stream, Google OAuth, external SMTP), and `k6` load testing.
- **Remaining backlog outside Phase 06 (stopped before Phase 07):**
  - P1 AVS online booking settlement (`PENDING_PAYMENT` / Flouci escrow) pending owner merchant credentials & escrow legal rules.
  - Unscoped `runOutboxCycle` concurrency hardening in `tests/integration/automation.test.ts` and stale migration counts in `docs/CURRENT_STATE.md`.
  - Pre-existing `cloudflare-video-pipeline.test.ts:47` probabilistic `.replace(/a/g, "b")` check, 5 moderate dependency advisories (`hono`, `@hono/node-server`, `fast-uri`, `@modelcontextprotocol/sdk`, `ip-address`), and owner-gated `LEGACY_UNREVIEWED` expiration policy.
