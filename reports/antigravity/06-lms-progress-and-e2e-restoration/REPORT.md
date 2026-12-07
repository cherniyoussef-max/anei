# Phase 06 — LMS Progress Telemetry Hardening & E2E Baseline Restoration

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 05 Accepted Implementation SHA:** `2ec12688973aa3d9ddbd2658f7b57eab09a0d3ea` (Phase 05 report commit: `ed59ec46b48588962e1013865fa06493b6773a31`)
- **Prior Phase 06 Commits (superseded):**
  - `e74e32d514c1e6e8af76a97894b92d03f3e2f962` (report `85e39692989578dfca2daf5c3c8eba84d4a7ac3d`)
  - `2393bf96d35cafae15b83286448ac060af394d45` (report `faa2ffc80d7d838488a5c8c1f121d7091b8a0ce3`)
  - `57a39678eeaf0bc133ce4676ffc12d5a74546378` (report `d99098a23a878866dbf934739a7bc5f3f17374e2`)
  - `2cd5b34b06913a2a33dfae15087a948117fb2f6b` (report `86cbebf2c08dca760c6c843c9e1377fc33f2b124`)
- **Final Tested Phase 06 Implementation SHA:** `d1d3aa5f499e598276252942954a778715d6bf05`
- **Isolated Databases:**
  - Integration & 7-spec Playwright E2E: disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` on `pgvector/pgvector:0.8.6-pg17` (all 71 migrations `0000`–`0069` applied from empty + `npm run db:seed` for E2E; dropped after verification; shared DB untouched).
  - Outage E2E: dedicated disposable per-run `anei_p05_degraded_<utc_ts>_<hex>` created and dropped automatically by `scripts/run-admin-reporting-degraded-e2e.sh` (zero leftover databases verified).
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:latest` (`--tmpfs /data:size=128m`) on `127.0.0.1:9100` (bucket `anei-media`, removed on teardown).

---

## 1. Summary of Final Phase 06 Changes (through `d1d3aa5f499e598276252942954a778715d6bf05`)

1. **Frequency-Invariant Cumulative Server Playback Budget, Multi-Batch Outage Window, Route Error Separation & Idempotent Retries (`drizzle/0068_lesson_progress_playback_telemetry.sql`, `drizzle/0069_lesson_progress_event_idempotency.sql`, `src/server/db/schema.ts`, `src/app/api/progress/route.ts`, `src/server/services/progress.ts`)**
   - `0068_lesson_progress_playback_telemetry.sql` adds `resume_seconds`, `watched_budget_ms`, `playback_active`, and `last_telemetry_at` on `lesson_progress` with non-negative CHECK constraints (`lesson_progress_resume_nonnegative`, `lesson_progress_budget_nonnegative`). It preserves historical `resume_seconds` across both incomplete and completed lessons while seeding `watched_budget_ms` **only** on already-completed (`completed = true`) rows so unverified historical playback/seek positions alone never trigger completions, points, or certificates.
   - `0069_lesson_progress_event_idempotency.sql` adds `lesson_progress_events` (`UNIQUE (enrollment_id, lesson_id, event_id)`) to make retried telemetry payloads idempotent even when an HTTP response is dropped after PostgreSQL commit, and repairs any pre-existing incomplete row with `last_telemetry_at IS NULL` and `watched_budget_ms > 0` back to `watched_budget_ms = 0`.
   - `updateLessonProgress` enforces a frequency-invariant cumulative millisecond playback budget (`Math.floor(effectiveDtMs * 2.1)` with `MAX_HEARTBEAT_GAP_MS = 45_000` and `MAX_OUTAGE_PLAY_CATCHUP_MS = 15_000`), resolves trusted duration (`lessons.durationSeconds > 0` or `READY` `video_assets.durationSeconds`), enforces `UNTIMED_VIDEO_MIN_WATCH_SECONDS = 30` alongside explicit completion on untimed videos, preserves manual completion on non-video/YouTube lessons (`!hasVideo`), allows idempotent retries against both `"active"` and `"completed"` enrollments while preserving existing `completedAt`, persists/replays `eventId` entries in `lesson_progress_events` (`idempotentReplay: true`), advances `lastTelemetryAt` proportionally across consecutive 50-event drain batches (`isFullDrainBatch`), and throws `LessonAccessDeniedError` when an enrollment/lesson is not accessible to the caller.
   - `PUT /api/progress` uses `mapProgressRouteError` to separate access denials (`LessonAccessDeniedError` -> `403 { error: "FORBIDDEN" }`) and validation errors (`400 { error: "INVALID_INPUT" }`) from operational/database failures (`503 { error: "PROGRESS_STORAGE_UNAVAILABLE" }`), logging only structured `{ lessonId, pgCode, errorName }` metadata server-side without exposing internal details in responses.

2. **FIFO 50-Event Batch Draining, Non-Retryable 4xx Recovery UI & Server-Confirmed Feedback (`src/components/learning/lesson-playback-telemetry.ts`, `src/components/learning/VideoLessonPlayer.tsx`, `src/components/learning/StreamLessonPlayer.tsx`, `src/components/learning/MarkLessonCompleteButton.tsx`, `src/app/[locale]/(learner)/apprendre/[slug]/page.tsx`)**
   - `LessonPlaybackTelemetry` drains queued events strictly FIFO within `MAX_TELEMETRY_BATCH_SIZE = 50` (matching `/api/progress` `events.max(50)`), preserves `eventId`s across retries, removes **only** acknowledged events (`pendingEvents.splice(0, sentCount)` after `200 OK`), continues automatic retries across retryable `5xx` responses (including `503 PROGRESS_STORAGE_UNAVAILABLE`), and halts automatic background retries on non-retryable `4xx` responses (`status >= 400 && status < 500 && status !== 408 && status !== 429`) while exposing `errorInfo`, `retryManual()`, and `discardBlockedBatch()`.
   - `VideoLessonPlayer.tsx` and `StreamLessonPlayer.tsx` render a bilingual/localized `role="alert"` recovery banner on non-retryable `4xx` responses (`data-testid="progress-non-retryable-alert"` / `stream-progress-non-retryable-alert`) offering explicit `"Réessayer la sauvegarde"` and `"Ignorer et continuer"` controls (plus a `/${locale}/connexion` link on `401`), while keeping `"Leçon terminée"`, `"Leçon validée"`, confetti, `router.refresh()`, `CourseCompletionModal`, and `PostVideoQuizPanel` completion copy strictly gated on server confirmation.

3. **Integration & Chromium E2E Coverage (`tests/integration/progress-telemetry-integrity.test.ts`, `tests/e2e/course-authoring-pipeline.spec.ts`, `tests/e2e/lesson-progress-telemetry.spec.ts`)**
   - `progress-telemetry-integrity.test.ts` covers cold unstarted spoofing denial, seeking vs watch separation, 60-call burst invariance, duplicate saves, 2h pauses & orphaned caps, `1×–2×` heartbeats and 5s short videos, `READY` `video_assets` fallback, 30s untimed video enforcement, manual text completion, `eventId` retry idempotency after lost response (including on course completion), migration `0068`/`0069` historical incomplete/completed rows, **65-event** FIFO batch draining across `50` + `15` batches with outage carry-window budget, and route error separation (`403` vs `503` without leakage) + `LessonPlaybackTelemetry` automatic retry against a transient PostgreSQL trigger fault on `lesson_progress`.
   - `lesson-progress-telemetry.spec.ts` covers real-HTTP `PUT /api/progress` enforcement (`401`, `400`, `403` unauthorized lesson access, burst immunity, untimed rejection), seek + post-video quiz without premature completion, pause + reload resume restoration, `pause -> 503 failure -> resume -> natural end`, lost HTTP commit response replay (`playbackDeltaSeconds`), queuing **> 50 events** during an outage (`pause` + 52 seeks) -> connection restoration -> FIFO `<= 50` drain with partial `503` retry preservation -> single interval credit -> server-confirmed completion, non-retryable `400` retry halt + visible manual retry & dismiss recovery, and a real PostgreSQL trigger write fault on `lesson_progress` verifying real `PUT /api/progress` `503 PROGRESS_STORAGE_UNAVAILABLE` (zero internal leakage), automatic Chromium retry retaining the exact original `eventId`, and single credit per event after storage recovery.

---

## 2. Verification Results (All Observed After Final Code Snapshot `d1d3aa5f499e598276252942954a778715d6bf05`)

### A. Static, Verification, Unit, Security-Test, Audit, Dependency Audit, and Build Checks
- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`, exit `0`)
- `npm run verify` — **PASSED** (`Repository verification passed. 71 migrations found.`, exit `0`)
- `npm run check` — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors, `5` pre-existing warnings in unrelated files)
  - `npm run test:unit` (`tsx --conditions=react-server --test tests/unit/**/*.test.ts`) — **401 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`2841.92ms`)
  - `npm run test:security` (`tsx --conditions=react-server --test tests/security/**/*.test.ts`) — **77 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`32364.45ms`)
  - `npm run security:audit` (`tsx scripts/security-audit.ts`) — **PASSED** (`Security audit passed across 835 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`Standalone runtime prepared with public and .next/static assets.`)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` pre-existing `moderate` advisories in `hono`, `@hono/node-server`, `fast-uri`, `@modelcontextprotocol/sdk`, `ip-address`)

### B. Full PostgreSQL Integration Suite (`anei_v4_baseline_test`, `0000`–`0069`)
- Command (`REDIS_URL` unset):
  `env -u REDIS_URL TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration`
- Result: **359 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`126497.99ms`)

### C. Playwright E2E Verification
1. **7-Spec Chromium E2E Suite (against seeded disposable `anei_v4_baseline_test` + ephemeral MinIO `--tmpfs /data:size=128m` + standalone `npm run start:local`):**
   - Command:
     `npx playwright test tests/e2e/public.spec.ts tests/e2e/contact-and-escrow-workflow.spec.ts tests/e2e/course-authoring-pipeline.spec.ts tests/e2e/course-room.spec.ts tests/e2e/lesson-progress-telemetry.spec.ts tests/e2e/family-link-verification.spec.ts tests/e2e/admin-reporting-integrity.spec.ts --project=chromium --reporter=list`
   - Result: **32 passed, 0 failed, 0 skipped** (`44.2s`)
2. **Default-Suite Exclusion & Dedicated Isolated Outage E2E Command:**
   - `npx playwright test --list | grep "admin-reporting"` — listed only `admin-reporting-integrity.spec.ts` (`chromium` & `mobile-chromium`); `admin-reporting-degraded.spec.ts` remained excluded.
   - `npm run test:e2e:reporting-degraded` — **1 passed, 0 failed** (`9.4s`, applied `0000`–`0069`, dropped disposable DB on teardown).
   - Verified post-cleanup: **0** leftover `anei_v4_baseline_test` or `anei_p05_degraded_%` databases and **0** leftover test MinIO containers.

---

## 3. Unverified Checks & Remaining Scope (Stopped Before Phase 07)

- **Checks NOT RUN in this pass:**
  - Remaining default Playwright E2E specs outside the 7-spec + isolated-outage run (`about-page.spec.ts`, `admin-connectivity-audit.spec.ts`, `admin-console-redesign.spec.ts`, `admin-editor.spec.ts`, `admin-sidebar-scroll-and-search.spec.ts`, `admin-support-and-creation.spec.ts`, `assessment-experience.spec.ts`, `auth-journey.spec.ts`, `avs-directory-redesign.spec.ts`, `avs-directory.spec.ts`, `brand-logo.spec.ts`, `contact-delivery.spec.ts`, `forgot-password.spec.ts`, `home-hero-cta.spec.ts`, `inclusive-dashboard-routes.spec.ts`, `learning-experience-upgrade.spec.ts`, `persona-dashboards-redesign.spec.ts`, `reset-password.spec.ts`, `signup-role-selection.spec.ts`, `specialist-booking-pipeline.spec.ts`, `specialist-directory.spec.ts`, `student-dashboard-redesign.spec.ts`, `student-mentor-banner-qa.spec.ts`, `verify-email-and-channels.spec.ts`) and the standalone `mobile-chromium` project (`course-authoring-pipeline.spec.ts` exercises its own `375×820` touch mobile viewport internally).
  - Google OAuth interactive login tests in `public.spec.ts` exited early because `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are unset in this isolated environment.
  - Remote GitHub Actions CI run, live third-party provider APIs (OpenAI, Flouci, Meta WhatsApp, Cloudflare Stream, Google OAuth, external SMTP), and `k6` load testing.
- **Remaining backlog outside Phase 06 (stopped before Phase 07):**
  - P1 AVS online booking settlement (`PENDING_PAYMENT` / Flouci escrow) pending owner merchant credentials & escrow legal rules.
  - Unscoped `runOutboxCycle` concurrency hardening in `tests/integration/automation.test.ts` and stale migration counts in `docs/CURRENT_STATE.md`.
  - Pre-existing `cloudflare-video-pipeline.test.ts:47` probabilistic check, 5 moderate dependency advisories, and owner-gated `LEGACY_UNREVIEWED` expiration policy.
