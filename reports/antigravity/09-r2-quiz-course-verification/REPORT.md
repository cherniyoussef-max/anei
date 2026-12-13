# Phase 09 Report — R2 Media Lifecycle, Atomic First-Publish, Strict Duration & Course Verification

- **Branch:** `feat/r2-quiz-course-experience`
- **Accepted Phase 08 Baseline:**
  - Implementation SHA: `11432707f8cf0d06805851ada60f381aa5584796` (`test(integration): isolate full-e2e-runner regression in temporary fixture workspace without .next build`)
  - Report SHA: `88a27f2349cdb17cf46d7b1489b251e0be6270c0` (`docs(reports): record clean-checkout pre-build integration proof and Phase 08 verification`)
- **Prior Feature Branch History Audited (`1143270` → `0252d7a`):**
  1. `6c62381` (`feat(learning,storage): add R2 presigned PUT media pipeline and interactive flip revision cards`)
  2. `1bbffc0b3789b115e04389b03a6d2b12e92a1ab9` (`fix(storage): disable AWS SDK flexible CRC32 checksums for R2 presigned PUT`)
  3. `a11c7f6159ae04f889bd2542021eebab6231aac0` (`feat(media,learning): harden R2 video lifecycle, trusted duration, and FR/AR flip recall verification`)
  4. `a8bc50548d77bc553d049d4eb2aa27ddf33ad354` (`docs(reports): record Phase 09 R2 lifecycle, trusted duration, and FR/AR flip recall verification` — superseded)
  5. `fce7a3552627b36b239e2859a809f6862747d1cb` (`fix(media,learning): enforce immutable R2 publish, strict MP4 duration, and staged video replacement`)
  6. `0252d7a34c61020eba0be7f8fb74cc629c9f4f47` (`docs(reports): update Phase 09 report with corrective fixes, exact results, and evidence paths` — superseded)
- **Current Phase 09 Tested Implementation SHA:** `06f87da22840ef5e551cb60b062799e9945947d3` (`fix(media): hold per-asset FOR UPDATE lock before R2 final publish and test concurrent completions`)
- **Report Commit:** Committed in a dedicated commit on `feat/r2-quiz-course-experience` immediately after `06f87da22840ef5e551cb60b062799e9945947d3` (the `HEAD` commit touching only this report).
- **Phase Boundary:** Stopped before Phase 10 for independent review.
- **Live Cloudflare R2 / Stream Staging Status:** **NOT RUN** (no live Cloudflare R2/Stream credentials authorized in this phase; all checks ran against disposable local PostgreSQL, disposable Docker MinIO, disposable Docker Redis, local SMTP capture, and CI's in-process S3-compatible server).

---

## 1. Phase 09 Findings Addressed (Including Atomic Concurrent Completion Fix atop `fce7a35`)

1. **Atomic First-Publish Lock Against Concurrent R2 Completion Race (`src/server/media/cloudflare-stream.ts`, `src/server/storage/index.ts`, `src/app/api/admin/media/video/[assetId]/complete/route.ts`):**
   - **Root Cause Fixed:** `fce7a35` inspected `finalKey` absence and called unconditional `CopyObject` before acquiring `video_assets FOR UPDATE`, allowing two concurrent completion requests to both observe `finalKey` absent and both copy.
   - **Storage Probe Finding:** Probed `CopyObjectCommand` with destination `IfNoneMatch: "*"` against `minio/minio:RELEASE.2025-09-07T16-13-09Z`; MinIO ignored destination `IfNoneMatch: "*"` and allowed a second copy overwrite, whereas `CopySourceIfMatch` on source ETag enforced HTTP `412 PreconditionFailed`.
   - **Fix Applied:**
     - `completeR2VideoUpload` now enters `db.transaction` immediately and acquires `SELECT ... FROM video_assets WHERE id = $1 AND provider = 'CLOUDFLARE_R2' FOR UPDATE` **before** any object-storage inspection or `CopyObject` call.
     - Only one completion for an asset can inspect/publish `finalKey` at a time. Concurrent completions block on `FOR UPDATE`, immediately observe `locked.status === "READY"` upon unblocking, delete any replayed `staging/` object outside the transaction, and return `{ idempotentReplay: true }` without invoking `CopyObject`.
     - `headPrivateObjectMetadata` returns the object's `ETag`, and `copyPrivateObject` sends `CopySourceIfMatch` (`stagingMeta.etag`, mapped to HTTP `409 STAGING_OBJECT_MODIFIED` on `412`), blocking TOCTOU `PUT` replays between staging inspection and `CopyObject`.
     - If object storage `CopyObject` succeeds cleanly and the DB transaction later fails/rolls back (leaving `video_assets.status === "UPLOADING"` while `finalKey` already exists), a subsequent retry acquires `FOR UPDATE`, sees `existingFinalMeta.exists`, verifies `finalKey` directly without copying or overwriting from any replayed `staging/` bytes, commits `READY`, and cleans up `staging/`.
   - **Deterministic Regressions Verified (`tests/integration/r2-video-pipeline.test.ts`):**
     - Concurrent completion barrier during `CopyObject` with competing same-length MP4s (`19s` vs `7s` vs `31s`) + still-valid presigned `PUT` replays (during lock hold and post-completion) + entitled learner playback byte-for-byte check (`19s`).
     - Storage `CopyObject` succeeds followed by simulated PostgreSQL transaction failure (`BEFORE UPDATE` trigger rollback) -> `PUT` replay (`11s`) -> retry preserves originally copied `29s` bytes (`retryAfterFailCopyCalls === 0`).
     - Pre-copy barrier with mid-flight `PUT` replay (`CopySourceIfMatch` aborts stale copy with `STAGING_OBJECT_MODIFIED`, queued completion publishes `7s` bytes/duration consistently).

2. **Completed R2 Video Immutability Against 5-Minute Presigned `PUT` Replay (`src/server/storage/index.ts`, `src/server/media/cloudflare-stream.ts`, `src/app/api/admin/media/video/[assetId]/status/route.ts`):**
   - Presigned `PUT` URLs remain scoped to `staging/course/YYYY-MM-DD/<uuid>.mp4`; learner playback and `/api/admin/media/video/[assetId]/status` expose only verified `course/...` keys after `READY`.

3. **Strict MP4 Container Duration Inspection Without Client Fallback (`src/server/media/mp4-duration.ts`, `src/server/media/cloudflare-stream.ts`, `complete/route.ts`, `AdminCloudflareVideoUploader.tsx`):**
   - Structural ISO BMFF walker (`parseMp4DurationSeconds`, `inspectRemoteMp4DurationSeconds`) resolves `moov` -> `mvhd` anywhere in the object (head, middle gap outside first-64KB/last-256KB samples, tail, or `> 4 MB` `moov`) via bounded `Range` reads.
   - Missing/invalid duration (`malformed`, `timescale = 0`, `duration = 0`) throws `INVALID_VIDEO_METADATA` (HTTP `422`) and leaves the asset `UPLOADING`.

4. **Staged Video Replacements & Trailing Blank Line Cleanup (`AdminLessonRow.tsx`, `AdminStreamVideoUploader.tsx`, `AdminCloudflareVideoUploader.tsx`, `src/server/storage/index.ts`):**
   - `deferLessonAttachment` keeps persisted `lessons` row and previous `video_assets` link untouched until `"Enregistrer"`; `"Annuler"` preserves old video/duration/link; saving atomically swaps and unlinks. `git diff --check` is clean.

---

## 2. Files Changed vs Accepted Phase 08 Baseline (`11432707..06f87da`, excluding report)

26 files changed (`3133` insertions, `86` deletions):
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

## 3. Reproducible Verification Results (All Run Against `06f87da` Tree)

| Check | Exact Command / Environment | Result & Exact Counts |
| --- | --- | --- |
| Diff hygiene | `git diff --check 11432707f8cf0d06805851ada60f381aa5584796` | PASS (exit `0`, clean) |
| Focused R2 (Disposable PG + MinIO) | Ephemeral PostgreSQL DB (`anei_r2_*`) + `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`TEST_S3_ENDPOINT=http://127.0.0.1:<port>`): `npx tsx --conditions=react-server --test tests/integration/r2-video-pipeline.test.ts` | PASS (`1` passed, `0` failed, `0` skipped, `1999.83ms`) |
| Dependencies | `npm run deps:check` | PASS (`next: 16.5.0`, `react: 19.2.8`, `sharp: 0.35.6`, `postcss: 8.5.26`, `drizzle-kit: 0.31.10`, `eslint: 9.39.5`) |
| Typecheck | `npm run typecheck` | PASS (`tsc --noEmit`, exit `0`) |
| Lint | `npm run lint` | PASS (`0` errors, `4` pre-existing unused-var warnings in `lesson-media.ts`, `brand-logo.spec.ts`, `admin-analytics-integrity.test.ts`) |
| Unit & Security | `npm run test` | PASS (`test:unit`: `407` passed, `0` failed, `0` skipped; `test:security`: `77` passed, `0` failed, `0` skipped) |
| Full Integration | `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei" npm run test:integration` | PASS (`365` passed, `0` failed, `0` skipped) |
| Security Audit | `npm run security:audit` | PASS (`837` source files, `190` mutating routes) |
| Build | `npm run build` | PASS (`418/418` static pages, standalone prepared, exit `0`) |
| Combined Check | `npm run check` | PASS (`typecheck`, `lint` `0` errors / `4` warnings, `test:unit` `407/407`, `test:security` `77/77`, `security:audit`, `build`) |
| Full E2E (`chromium`) | `ANEI_P09_SCREENSHOT_DIR=... ANEI_E2E_JSON_DIR=/tmp/anei-p09-e2e-json npm run test:e2e:full` | PASS (`passed=103`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=103`, `durationMs=202746`) |
| Full E2E (`mobile-chromium`) | Same runner (`--project mobile-chromium` pass) | PASS (`passed=103`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=103`, `durationMs=204426`) |
| Degraded Reporting E2E | `npm run test:e2e:reporting-degraded` | PASS (`1` passed in `10.2s`, `0` skipped) |
| Live Cloudflare R2/Stream Staging | — | **NOT RUN** (requires authorized Cloudflare R2/Stream staging credentials) |

---

## 4. Visual Verification Evidence (FR/AR Desktop & Mobile Screenshots)

Captured during the verified Phase 09 E2E run on `06f87da` and visually inspected via `view_file`:

- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-fr-chromium.png` (Desktop `1440px`, FR `dir="ltr"`): Video player, `#lesson-recall` flip-card deck (`1 / 2 comprises`, card indicators, `Recto · Question`), post-video validation quiz, notes, Q&A, and assessments panel render cleanly with zero horizontal overflow.
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-ar-rtl-chromium.png` (Desktop `1440px`, AR `dir="rtl"`): Full RTL layout mirroring, Arabic navigation/tabs, `#lesson-recall` flip cards (`0 / 2 مفهومة`, `الوجه الأمامي · سؤال`, mirrored prev/next arrows), and `prefers-reduced-motion: reduce`.
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-fr-mobile-chromium.png` (Mobile `375px`, FR `dir="ltr"`): Clean single-column vertical flow, readable button sizing, scrollable tabs, and zero horizontal overflow.
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-ar-rtl-mobile-chromium.png` (Mobile `375px`, AR `dir="rtl"`): Clean RTL mobile stacking, Arabic typography, and zero horizontal overflow.

---

## 5. Remaining Limitations

- **Live Cloudflare R2 / Cloudflare Stream Staging (`NOT RUN`):** Disposable MinIO (`RELEASE.2025-09-07T16-13-09Z`) and the in-process S3 stub verify SigV4 presigned `PUT` (`Content-Length` + `Content-Type` pinning), per-asset `FOR UPDATE` serialized first-write publish, `CopySourceIfMatch`, staging cleanup, `Range` inspection, and `206` signed `<video>` playback, but do not exercise live Cloudflare R2 bucket CORS propagation, TLS endpoints, scoped Cloudflare API token IAM permissions, or `ENABLE_CLOUDFLARE_STREAM=true` HLS webhook flows.
- **Database Transaction Duration Under `FOR UPDATE`:** While `completeR2VideoUpload` holds the per-asset row lock across storage `HEAD`/`Range`/`CopyObject` I/O (~10–200ms in local/staging tests), only concurrent completion requests targeting that same `video_assets.id` wait on that lock; unrelated lessons/users are unaffected, and downstream R2 outages are bounded by AWS SDK timeouts.
- **Uncommitted/Aborted Staged Assets:** Canceling an in-progress lesson replacement leaves any completed replacement `video_assets` row unattached (`lesson_id = null`) and excluded from lesson playback; aborted `UPLOADING` staging objects wait for a bucket lifecycle rule or background sweep.
