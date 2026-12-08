# Phase 09 Report — R2 Media Lifecycle, Immutability, Strict Duration & Course Verification

- **Branch:** `feat/r2-quiz-course-experience`
- **Accepted Phase 08 Baseline:**
  - Implementation SHA: `11432707f8cf0d06805851ada60f381aa5584796` (`test(integration): isolate full-e2e-runner regression in temporary fixture workspace without .next build`)
  - Report SHA: `88a27f2349cdb17cf46d7b1489b251e0be6270c0` (`docs(reports): record clean-checkout pre-build integration proof and Phase 08 verification`)
- **Prior Feature Branch History Audited (`1143270` → `a11c7f6`):**
  1. `6c62381` (`feat(learning,storage): add R2 presigned PUT media pipeline and interactive flip revision cards`)
  2. `1bbffc0b3789b115e04389b03a6d2b12e92a1ab9` (`fix(storage): disable AWS SDK flexible CRC32 checksums for R2 presigned PUT`)
  3. `a11c7f6159ae04f889bd2542021eebab6231aac0` (`feat(media,learning): harden R2 video lifecycle, trusted duration, and FR/AR flip recall verification`)
  4. `a8bc50548d77bc553d049d4eb2aa27ddf33ad354` (`docs(reports): record Phase 09 R2 lifecycle, trusted duration, and FR/AR flip recall verification` — superseded by this report)
- **Current Phase 09 Tested Implementation SHA:** `fce7a3552627b36b239e2859a809f6862747d1cb` (`fix(media,learning): enforce immutable R2 publish, strict MP4 duration, and staged video replacement`)
- **Report Commit:** Committed in a dedicated commit on `feat/r2-quiz-course-experience` immediately after `fce7a3552627b36b239e2859a809f6862747d1cb` (the `HEAD` commit touching only this report).
- **Phase Boundary:** Stopped before Phase 10 for independent review.
- **Live Cloudflare R2 / Stream Staging Status:** **NOT RUN** (no live Cloudflare R2/Stream credentials authorized in this phase; all checks ran against disposable local PostgreSQL, Docker MinIO, Docker Redis, local SMTP capture, and an in-process S3-compatible server for CI portability).

---

## 1. Phase 09 Findings Addressed (Corrections atop `a11c7f6`)

1. **Completed R2 Video Immutability Against 5-Minute Presigned `PUT` Replay (`src/server/storage/index.ts`, `src/server/media/cloudflare-stream.ts`, `src/app/api/admin/media/video/[assetId]/status/route.ts`):**
   - `signedPutUploadUrl` now supports `staging: true` (`staging/course/YYYY-MM-DD/<uuid>.mp4`). `createDirectUploadSession` issues presigned `PUT` URLs strictly scoped to the `staging/` key rather than the final playback key.
   - `completeR2VideoUpload` validates the staging object, copies it first-write-only (`copyPrivateObject`) to a server-controlled immutable final key (`course/YYYY-MM-DD/<uuid>.mp4`), re-verifies the copied final object before committing `READY` (`playbackHlsUrl = finalKey`), and deletes the `staging/` object (`deletePrivateObject`).
   - If the asset is already `READY` (or if an interrupted retry finds `finalKey` already published), `completeR2VideoUpload` never overwrites `finalKey` from `staging/`, cleans up any replayed `staging/` object, and returns `idempotentReplay: true` with `finalKey`.
   - `/api/admin/media/video/[assetId]/status` returns `playbackHlsUrl: null` until `isReady === true` so unverified staging keys are never exposed as playable media.
   - Verified in both integration (`tests/integration/r2-video-pipeline.test.ts`) and browser E2E (`tests/e2e/r2-quiz-course-experience.spec.ts`) by completing an upload, reusing the still-valid original `PUT` URL with same-length different bytes, retrying `/complete`, confirming staging cleanup, and proving learner `<video>` playback still serves the exact original bytes.

2. **Strict MP4 Container Duration Inspection Without Client Fallback (`src/server/media/mp4-duration.ts`, `src/server/media/cloudflare-stream.ts`, `src/app/api/admin/media/video/[assetId]/complete/route.ts`, `src/components/admin/AdminCloudflareVideoUploader.tsx`):**
   - Replaced brute-force byte scanning and head/tail-only reads with structural ISO BMFF walking (`parseMp4DurationSeconds` and `inspectRemoteMp4DurationSeconds`) starting at offset `0` (`ftyp` / `styp` / `moov`), walking top-level boxes via bounded 16-byte `Range` hops to locate `moov` -> `mvhd` (v0 and v1) even when metadata sits strictly outside the first-64KB and last-256KB samples or inside `> 4 MB` `moov` containers.
   - Removed the silent fallback to client-supplied `durationSeconds` in `completeR2VideoUpload`. When container duration is missing or invalid (malformed MP4, truncated boxes, zero timescale, zero duration, invalid `mvhd` version), `completeR2VideoUpload` throws `INVALID_VIDEO_METADATA` (mapped to HTTP `422` in `complete/route.ts` and localized error feedback in `AdminCloudflareVideoUploader.tsx`), leaving `video_assets.status === "UPLOADING"` with no final object published.
   - Verified in unit (`tests/unit/mp4-duration.test.ts`), integration, and E2E suites.

3. **Staged Video Replacements Before Explicit Save (`src/components/admin/AdminLessonRow.tsx`, `src/components/admin/AdminStreamVideoUploader.tsx`, `src/components/admin/AdminCloudflareVideoUploader.tsx`):**
   - Added `deferLessonAttachment` (`true` on `AdminLessonRow`'s `AdminStreamVideoUploader`), so replacing a video during lesson editing sends `lessonId: null` to `/api/admin/media/video/upload-url`. Uploading and completing a replacement video produces an unattached `READY` asset (`lesson_id = null`) without altering the persisted `lessons` row or existing linked `video_assets` row before the admin clicks `"Enregistrer"`.
   - Verified in E2E (`tests/e2e/r2-quiz-course-experience.spec.ts`): beginning replacement -> verifying DB before save/cancel -> clicking `"Annuler"` leaves the old lesson URL, duration (`5s`), old `video_assets.lesson_id`, and learner playback active; reopening `"Modifier"`, uploading a replacement MP4, and clicking `"Enregistrer"` (`PATCH /api/admin/lessons/[id]`) atomically switches `lessons.video_url` & `duration_seconds` to the new asset and unlinks (`lesson_id = null`) the old asset.

4. **Trailing Blank Line Cleanup (`src/server/storage/index.ts`):**
   - Removed the trailing blank line at EOF; `git diff --check 11432707f8cf0d06805851ada60f381aa5584796..fce7a3552627b36b239e2859a809f6862747d1cb` exits `0` with no whitespace or EOF diagnostics.

---

## 2. Files Changed vs Accepted Phase 08 Baseline (`11432707..fce7a355`, excluding report)

26 files changed (`2748` insertions, `86` deletions):
- `scripts/run-full-e2e.sh`
- `src/app/[locale]/(learner)/apprendre/[slug]/course-room.css`
- `src/app/[locale]/(learner)/apprendre/[slug]/page.tsx`
- `src/app/api/admin/lessons/[id]/route.ts`
- `src/app/api/admin/lessons/route.ts`
- `src/app/api/admin/media/video/[assetId]/complete/route.ts`
- `src/app/api/admin/media/video/[assetId]/status/route.ts`
- `src/app/api/admin/media/video/upload-url/route.ts`
- `src/app/api/admin/storage/presign-upload/route.ts`
- `src/components/admin/AdminCloudflareVideoUploader.tsx`
- `src/components/admin/AdminLessonRow.tsx`
- `src/components/admin/AdminObjectUpload.tsx`
- `src/components/admin/AdminStreamVideoUploader.tsx`
- `src/components/learning/LessonRecall.tsx`
- `src/components/learning/LessonValidationQuiz.tsx`
- `src/proxy.ts`
- `src/server/media/cloudflare-stream.ts`
- `src/server/media/mp4-duration.ts`
- `src/server/services/progress.ts`
- `src/server/storage/index.ts`
- `tests/e2e/course-authoring-pipeline.spec.ts`
- `tests/e2e/r2-quiz-course-experience.spec.ts`
- `tests/integration/r2-video-pipeline.test.ts`
- `tests/integration/storage-authorization.test.ts`
- `tests/unit/mp4-duration.test.ts`
- `tests/unit/storage-route-contracts.test.ts`

---

## 3. Reproducible Verification Results (All Run After Final Code Edit)

| Check | Exact Command | Result & Exact Counts |
| --- | --- | --- |
| Diff hygiene | `git diff --check 11432707f8cf0d06805851ada60f381aa5584796` | PASS (exit `0`, clean) |
| Dependencies | `npm run deps:check` | PASS (`next@16.5.0`, `react@19.2.8`, `sharp@0.35.6`, `postcss@8.5.26`, `drizzle-kit@0.31.10`, `eslint@9.39.5`) |
| Typecheck | `npm run typecheck` | PASS (`tsc --noEmit`, exit `0`) |
| Lint | `npm run lint` | PASS (`0` errors, `4` pre-existing warnings in untouched files) |
| Unit & Security | `npm run test` | PASS (`test:unit`: `407` passed, `0` failed, `0` skipped; `test:security`: `77` passed, `0` failed, `0` skipped) |
| Integration | `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei" npm run test:integration` | PASS (`365` passed, `0` failed, `0` skipped) |
| Security Audit | `npm run security:audit` | PASS (exit `0`) |
| Build | `npm run build` | PASS (standalone build exit `0`) |
| Combined Check | `npm run check` | PASS (`typecheck`, `lint` `0` errors/`4` warnings, `test:unit` `407/407`, `test:security` `77/77`) |
| Full E2E (`chromium`) | `ANEI_P09_SCREENSHOT_DIR=... ANEI_E2E_JSON_DIR=/tmp/anei-p09-e2e-json npm run test:e2e:full` | PASS (`passed=103`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=103`, `durationMs=212698`) |
| Full E2E (`mobile-chromium`) | Same runner (`--project mobile-chromium` pass) | PASS (`passed=103`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=103`, `durationMs=222623`) |
| Degraded Reporting E2E | `npm run test:e2e:reporting-degraded` | PASS (`1` passed in `9.6s`) |
| Live Cloudflare R2/Stream Staging | — | **NOT RUN** (requires authorized Cloudflare R2/Stream staging account/buckets/secrets) |

---

## 4. Visual Verification Evidence (FR/AR Desktop & Mobile Screenshots)

Captured during the verified Phase 09 E2E run and visually inspected via `view_file`:

- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-fr-chromium.png` (Desktop `1440px`, FR `dir="ltr"`): Video player, `#lesson-recall` interactive flip-card deck (`1 / 2 comprises`, card indicators, `Recto · Question`), post-video validation quiz, notes, Q&A, and assessments panel render cleanly with zero horizontal overflow.
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-ar-rtl-chromium.png` (Desktop `1440px`, AR `dir="rtl"`): Full RTL layout mirroring, Arabic navigation/tabs, `#lesson-recall` flip cards (`0 / 2 مفهومة`, `الوجه الأمامي · سؤال`, mirrored prev/next arrows), and `prefers-reduced-motion: reduce` verified (`transitionDuration <= 0.001s`).
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-fr-mobile-chromium.png` (Mobile `375px`, FR `dir="ltr"`): Clean single-column vertical flow, 28px+ recall dot hit targets, readable button sizing, and zero horizontal overflow.
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-ar-rtl-mobile-chromium.png` (Mobile `375px`, AR `dir="rtl"`): Clean RTL mobile stacking, Arabic typography, and zero horizontal overflow.

---

## 5. Remaining Limitations

- **Live Cloudflare R2 / Cloudflare Stream Staging (`NOT RUN`):** Loopback MinIO (`S3Client` + Docker MinIO) proves SigV4 presigned `PUT`, staging->final `CopyObject`/`DeleteObject`, byte-length checks, `Range` inspection, and `206` signed `<video>` playback, but does not exercise live Cloudflare R2 bucket CORS propagation, R2 TLS endpoints, scoped Cloudflare API token IAM permissions, or `ENABLE_CLOUDFLARE_STREAM=true` HLS encoding webhooks and Stream signed tokens.
- **Uncommitted/Aborted Staged Assets:** Canceling an in-progress replacement leaves any already-completed replacement `video_assets` row unattached (`lesson_id = null`) and safe from lesson playback; any uncompleted `UPLOADING` staging object remains only in `staging/` until an admin lifecycle/GC job sweeps expired `UPLOADING` objects.
- **WebKit / Real Hardware Networks:** Verified in Chromium (`1440×900`) and mobile Pixel 7 emulation (`375×820`); Safari/WebKit H.264/HLS quirks and mobile cellular throttling remain to be checked in staging/device QA.
