# Phase 06 — LMS Progress Telemetry Hardening & E2E Baseline Restoration

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 05 Accepted Implementation SHA:** `2ec12688973aa3d9ddbd2658f7b57eab09a0d3ea` (Phase 05 report commit: `ed59ec46b48588962e1013865fa06493b6773a31`)
- **Prior Phase 06 Implementation SHA (superseded):** `e74e32d514c1e6e8af76a97894b92d03f3e2f962` (report commit: `85e39692989578dfca2daf5c3c8eba84d4a7ac3d`)
- **Corrected Tested Phase 06 Implementation SHA:** `2393bf96d35cafae15b83286448ac060af394d45`
- **Isolated Databases:**
  - Integration & 7-spec Playwright E2E: disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` on `pgvector/pgvector:0.8.6-pg17` (all 70 migrations `0000`–`0068` applied from empty + `npm run db:seed` and `npm run db:bootstrap-public` for E2E; dropped after verification; shared DB untouched).
  - Outage E2E: dedicated disposable per-run `anei_p05_degraded_<utc_ts>_<hex>` created and dropped automatically by `scripts/run-admin-reporting-degraded-e2e.sh` (zero leftover databases verified).
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`--tmpfs /data:size=128m`) on `127.0.0.1:9100` (bucket `anei-media-test`, removed on teardown).

---

## 1. Summary of Phase 06 Correction Changes (on `2393bf96d35cafae15b83286448ac060af394d45`)

1. **Frequency-Invariant Cumulative Server Playback Budget & Trusted Duration (`drizzle/0068_lesson_progress_playback_telemetry.sql`, `src/server/db/schema.ts`, `src/app/api/progress/route.ts`, `src/server/services/progress.ts`)**
   - Added additive migration `0068_lesson_progress_playback_telemetry.sql` introducing `resume_seconds`, `watched_budget_ms`, `playback_active`, and `last_telemetry_at` on `lesson_progress` with safe backfill and non-negative CHECK constraints (`lesson_progress_resume_nonnegative`, `lesson_progress_budget_nonnegative`).
   - Replaced the per-request `+ 2` buffer in `updateLessonProgress` with a cumulative millisecond server budget capped at `Math.floor(effectiveDtMs * 2.1)` (`PLAYBACK_RATE_MULTIPLIER = 2.1`) where `effectiveDtMs = Math.min(rawDtMs, 45_000)` (`MAX_HEARTBEAT_GAP_MS = 45_000`), bounded only during active playback (`playbackActive === true` after `"play"`). Because $\sum \lfloor 2.1 \cdot dt_i \rfloor \le \lfloor 2.1 \cdot \sum dt_i \rfloor$, splitting playback across high-frequency request bursts cannot increase credited watch time.
   - Handled key playback regimes explicitly:
     - **Short videos** (e.g., 5s at `1×` and `2×`): exact millisecond `Math.ceil(targetDuration * 900)` threshold (`4500ms` for 5s) completes cleanly on `"play"` -> `"ended"`.
     - **Duplicate saves**: zero/non-positive delta requests earn `0ms` while advancing `lastTelemetryAt` so idle time cannot be banked.
     - **Long pauses**: `"pause"` and `"ended"` set `playbackActive = false` (2h pause earns `0ms`), and orphaned active tabs are bounded per interval by `MAX_HEARTBEAT_GAP_MS = 45_000`.
     - **Seeking vs watching separation**: `"seek"` updates `resume_seconds` independently with `0ms` watch credit; `updateLessonProgress` returns server-accepted `{ watchedSeconds, resumeSeconds, acceptedBudgetMs, playbackActive, percent, lessonCompleted, courseCompleted, certificateCode }`.
     - **Trusted duration & untimed video policy**: resolves `targetDuration` from `lessons.durationSeconds > 0` or ready `videoAssets.durationSeconds` (`status = 'READY'`); when neither exists (`targetDuration === 0`) on a video lesson, completion requires both explicit completion (`ended`/`complete`/`completed: true`) AND at least `UNTIMED_VIDEO_MIN_WATCH_SECONDS = 30` cumulative budget.
     - **Manual text/YouTube completion preserved**: `!hasVideo` retains explicit `MarkLessonCompleteButton` manual completion (`watchedSeconds: 1, completed: true`).

2. **Client Telemetry Queuing, Separate Resume Position & Server-Confirmed Completion Feedback (`src/components/learning/lesson-playback-telemetry.ts`, `src/components/learning/VideoLessonPlayer.tsx`, `src/components/learning/StreamLessonPlayer.tsx`, `src/components/learning/MarkLessonCompleteButton.tsx`, `src/app/[locale]/(learner)/apprendre/[slug]/page.tsx`)**
   - Added shared `LessonPlaybackTelemetry` helper serializing all `PUT /api/progress` mutations per player instance so `"play"`, `"seek"`, `"heartbeat"`, `"pause"`, and `"ended"` always commit in causal order, accumulating only continuous un-seeked `<video>` playback increments.
   - Passed `initialSeconds={activeProgress?.resumeSeconds ?? 0}` and `initialWatchedSeconds={activeProgress?.watchedSeconds ?? 0}` from `apprendre/[slug]/page.tsx` and implemented hydration-safe initial resume restoration (`readyState >= 1` + `loadedmetadata` listener) in both `VideoLessonPlayer.tsx` and `StreamLessonPlayer.tsx`.
   - Gated `"Leçon validée"`, `"Leçon terminée"`, `confetti`, `router.refresh()`, `CourseCompletionModal`, and `PostVideoQuizPanel` completion copy strictly on server confirmation (`result.lessonCompleted` / `result.courseCompleted`), while preserving unrestricted seeking and post-video quizzes even when cumulative watch time is insufficient.

3. **Endpoint, Integration & Real-Browser E2E Coverage (`tests/integration/progress-telemetry-integrity.test.ts`, `tests/e2e/course-authoring-pipeline.spec.ts`, `tests/e2e/lesson-progress-telemetry.spec.ts`)**
   - Expanded `progress-telemetry-integrity.test.ts` to cover unstarted cold requests, seeking vs watch separation, 60-call burst invariance, duplicate saves, 2-hour pauses and orphaned gaps, `1×–2×` heartbeats and 5s short videos, `READY` `video_assets` duration resolution, 30s untimed video enforcement, manual text completion, and `LESSON_COMPLETE`/`COURSE_COMPLETE` points and certificates.
   - Updated `course-authoring-pipeline.spec.ts` to assert that seeking to `0:02` on Lesson 1 updates `resume_seconds = 5` with `watched_seconds < 5` and `completed = false` (no `"Leçon terminée"` badge) before replaying `0:00` to reach server-confirmed completion.
   - Added `tests/e2e/lesson-progress-telemetry.spec.ts` verifying `PUT /api/progress` over real HTTP (`401` unauthenticated, 20-call burst invariance, untimed `1s` spoof denial, manual text completion) and Chromium playback (`seek` -> post-video quiz preserved without premature completion -> `pause` -> page reload resuming at `resume_seconds` -> natural end -> `LESSON_COMPLETE`, `COURSE_COMPLETE`, and rendered `ANEI-...` certificate).

---

## 2. Verification Results (All Executed After Final Code & Test Edits on `2393bf96d35cafae15b83286448ac060af394d45`)

### A. Static, Verification, Unit, Security-Test, Audit, Dependency Audit, and Build Checks
- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`, exit `0`)
- `npm run verify` — **PASSED** (`Repository verification passed. 70 migrations found.`, exit `0`)
- `npm run check` — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors, `5` pre-existing warnings in unrelated files)
  - `npm run test:unit` (`tsx --conditions=react-server --test tests/unit/**/*.test.ts`) — **401 passed, 0 failed, 0 cancelled, 0 skipped** (`3820.25ms`)
  - `npm run test:security` (`tsx --conditions=react-server --test tests/security/**/*.test.ts`) — **77 passed, 0 failed, 0 cancelled, 0 skipped** (`33444.99ms`)
  - `npm run security:audit` (`tsx scripts/security-audit.ts`) — **PASSED** (`Security audit passed across 835 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`Standalone runtime prepared with public and .next/static assets.`)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` pre-existing `moderate` advisories in `hono`, `@hono/node-server`, `fast-uri`, `@modelcontextprotocol/sdk`, `ip-address`)

### B. Full PostgreSQL Integration Suite (`anei_v4_baseline_test`, `0000`–`0068`)
- Command (`REDIS_URL` unset):
  `env -u REDIS_URL TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration`
- Result: **355 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`126410.53ms`)

### C. Playwright E2E Verification
1. **7-Spec Chromium E2E Suite (against disposable `anei_v4_baseline_test` + ephemeral MinIO `--tmpfs /data:size=128m` + standalone `npm run start:local`):**
   - Command:
     `npx playwright test tests/e2e/public.spec.ts tests/e2e/contact-and-escrow-workflow.spec.ts tests/e2e/course-authoring-pipeline.spec.ts tests/e2e/course-room.spec.ts tests/e2e/lesson-progress-telemetry.spec.ts tests/e2e/family-link-verification.spec.ts tests/e2e/admin-reporting-integrity.spec.ts --project=chromium --workers=1`
   - Result: **28 passed, 0 failed, 0 skipped** (`1.6m`)
2. **Default-Suite Exclusion & Dedicated Isolated Outage E2E Command:**
   - `npx playwright test --list --project=chromium | (! grep -q "admin-reporting-degraded.spec.ts")` — **PASSED** (`EXCLUDED_OK`)
   - `npm run test:e2e:reporting-degraded` — **1 passed, 0 failed** (`10.0s`, applied `0000`–`0068`, dropped disposable DB on teardown).
   - Verified post-cleanup: **0** leftover `anei_v4_baseline_test` or `anei_p05_degraded_%` databases and **0** leftover test MinIO containers.

---

## 3. Unverified Checks & Remaining Scope (Stopped Before Phase 07)

- **Checks NOT RUN in this correction pass:**
  - Remaining default Playwright E2E specs outside the 7-spec + isolated-outage run (`about-page.spec.ts`, `admin-connectivity-audit.spec.ts`, `admin-console-redesign.spec.ts`, `admin-editor.spec.ts`, `admin-sidebar-scroll-and-search.spec.ts`, `admin-support-and-creation.spec.ts`, `assessment-experience.spec.ts`, `auth-journey.spec.ts`, `avs-directory-redesign.spec.ts`, `avs-directory.spec.ts`, `brand-logo.spec.ts`, `contact-delivery.spec.ts`, `forgot-password.spec.ts`, `home-hero-cta.spec.ts`, `inclusive-dashboard-routes.spec.ts`, `learning-experience-upgrade.spec.ts`, `persona-dashboards-redesign.spec.ts`, `reset-password.spec.ts`, `signup-role-selection.spec.ts`, `specialist-booking-pipeline.spec.ts`, `specialist-directory.spec.ts`, `student-dashboard-redesign.spec.ts`, `student-mentor-banner-qa.spec.ts`, `verify-email-and-channels.spec.ts`) and the `mobile-chromium` Playwright project (note: `course-authoring-pipeline.spec.ts` exercises its own `375×820` touch mobile viewport internally).
  - Note: Google OAuth interactive tests in `public.spec.ts` exited early because `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are intentionally unset in this isolated environment.
  - Remote GitHub Actions CI run, live third-party provider APIs (OpenAI, Flouci, Meta WhatsApp, Cloudflare Stream, Google OAuth, external SMTP), and `k6` load testing.
- **Remaining backlog outside Phase 06 (stopped before Phase 07):**
  - P1 AVS online booking settlement (`PENDING_PAYMENT` / Flouci escrow) pending owner merchant credentials & escrow legal rules.
  - Unscoped `runOutboxCycle` concurrency hardening in `tests/integration/automation.test.ts` and stale migration counts in `docs/CURRENT_STATE.md`.
  - Pre-existing `cloudflare-video-pipeline.test.ts:47` probabilistic check, 5 moderate dependency advisories, and owner-gated `LEGACY_UNREVIEWED` expiration policy.
