# Phase 09 Report — R2 Media Lifecycle, Finite Timeouts, Atomic First-Publish & Course Verification

- **Branch:** `feat/r2-quiz-course-experience`
- **Accepted Phase 08 Baseline:**
  - Implementation SHA: `11432707f8cf0d06805851ada60f381aa5584796` (`test(integration): isolate full-e2e-runner regression in temporary fixture workspace without .next build`)
  - Report SHA: `88a27f2349cdb17cf46d7b1489b251e0be6270c0` (`docs(reports): record clean-checkout pre-build integration proof and Phase 08 verification`)
- **Prior Feature Branch History Audited (`1143270` → `9c44891`):**
  1. `6c62381` (`feat(learning,storage): add R2 presigned PUT media pipeline and interactive flip revision cards`)
  2. `1bbffc0b3789b115e04389b03a6d2b12e92a1ab9` (`fix(storage): disable AWS SDK flexible CRC32 checksums for R2 presigned PUT`)
  3. `a11c7f6159ae04f889bd2542021eebab6231aac0` (`feat(media,learning): harden R2 video lifecycle, trusted duration, and FR/AR flip recall verification`)
  4. `a8bc50548d77bc553d049d4eb2aa27ddf33ad354` (`docs(reports): record Phase 09 R2 lifecycle, trusted duration, and FR/AR flip recall verification` — superseded)
  5. `fce7a3552627b36b239e2859a809f6862747d1cb` (`fix(media,learning): enforce immutable R2 publish, strict MP4 duration, and staged video replacement`)
  6. `0252d7a34c61020eba0be7f8fb74cc629c9f4f47` (`docs(reports): update Phase 09 report with corrective fixes, exact results, and evidence paths` — superseded)
  7. `06f87da22840ef5e551cb60b062799e9945947d3` (`fix(media): hold per-asset FOR UPDATE lock before R2 final publish and test concurrent completions`)
  8. `9c44891f17f43347f03d3dcd90855842d3139418` (`docs(reports): update Phase 09 report with atomic FOR UPDATE lock fix, MinIO proof, and E2E results` — superseded; incorrectly stated AWS SDK timeouts bounded the lock window)
- **Current Phase 09 Tested Implementation SHA:** `df08ac5213c50737309ed19bb7f079365f80a486` (`fix(storage,media): enforce finite S3 timeouts and AbortSignal cancellation under FOR UPDATE lock`)
- **Report Commit:** Committed in a dedicated commit on `feat/r2-quiz-course-experience` immediately after `df08ac5213c50737309ed19bb7f079365f80a486` (the `HEAD` commit touching only this report).
- **Phase Boundary:** Stopped before Phase 10 for independent review.
- **Live Cloudflare R2 / Stream Staging Status:** **NOT RUN** (no live Cloudflare R2/Stream credentials authorized in this phase; all checks ran against disposable local PostgreSQL, disposable Docker MinIO, disposable Docker Redis, local SMTP capture, and in-process S3-compatible stubs).

---

## 1. Phase 09 Findings Addressed (Including Explicit Storage Timeout Hardening atop `06f87da`)

1. **Finite, Explicit S3 Timeouts & Abort Cancellation Under PostgreSQL `FOR UPDATE` (`src/server/storage/index.ts`, `src/server/media/cloudflare-stream.ts`, `src/app/api/admin/media/video/[assetId]/complete/route.ts`):**
   - **Correction to Prior Claim:** Inspection of `@smithy/node-http-handler` showed default `connectionTimeout = 0`, `socketTimeout = 0`, `requestTimeout = 0`, `throwOnRequestTimeout = false` (warnings only), and `S3Client` `maxAttempts = 3`. Previously `src/server/storage/index.ts` configured none of these, so a stalled R2 request could hold the `video_assets FOR UPDATE` lock indefinitely.
   - **Implemented Timeout Configuration (`getStorageTimeouts` / `client()` / `withStorageTimeout`):**
     - `connectionTimeoutMs = 3_000` (`STORAGE_CONNECTION_TIMEOUT_MS` bounded `[50, 60_000]`)
     - `socketTimeoutMs = 5_000` (`STORAGE_SOCKET_TIMEOUT_MS` bounded `[50, 60_000]`)
     - `requestTimeoutMs = 5_000` (`STORAGE_REQUEST_TIMEOUT_MS` bounded `[50, 60_000]` for `HEAD`, `Range GET`, and `DELETE`)
     - `copyTimeoutMs = 15_000` (`STORAGE_COPY_TIMEOUT_MS` bounded `[50, 60_000]` for `CopyObject`, and `max(requestTimeoutMs, copyTimeoutMs)` for `GET` / `requestHandler.requestTimeout`)
     - `throwOnRequestTimeout: true` and `maxAttempts: 2` on `S3Client`.
     - Every storage I/O helper (`headPrivateObjectMetadata`, `getPrivateObjectRange`, `copyPrivateObject`, `deletePrivateObject`, `getPrivateObjectBytes`) runs inside `withStorageTimeout`, passing an explicit per-operation `AbortController` `abortSignal` to `s3.send(..., { abortSignal })`, attaching `abortStreamOnSignal` to destroy streaming `GetObject` bodies on abort, throwing `StorageTimeoutError` cleanly without confusing timeouts with `404`, and calling `s3.destroy()` in `finally` to release sockets immediately.
     - `completeR2VideoUpload` catches `StorageTimeoutError` outside `db.transaction` — ensuring PostgreSQL rolls back promptly and releases the per-asset `FOR UPDATE` row lock before throwing `MediaProviderError("STORAGE_TIMEOUT")` (mapped to HTTP `504` in `complete/route.ts`).
   - **Deterministic Stall/Timeout Integration Coverage (`tests/integration/r2-storage-timeouts.test.ts`):**
     - Verifies production defaults (`3000ms` connect, `5000ms` socket/request, `15000ms` copy, `maxAttempts: 2`), then runs under short deadlines (`200–250ms`) against a stalling HTTP S3 stub and real PostgreSQL:
       1. **Stalled `HEAD`:** Aborts within `< 1500ms`, closes the wire request, rolls back TX and releases `FOR UPDATE` while a queued concurrent waiter acquires the lock immediately and completes `17s` `READY`.
       2. **Stalled `Range GET` (headers stall + `206` body stream stall):** Aborts stalled headers and stalled 4-byte `206` body streams promptly (`abortedCounts.rangeGet` incremented), releases lock, and recovers cleanly (`21s` `READY`).
       3. **Stalled `CopyObject` before remote write:** Aborts cleanly with `finalKey` absent, lock released, and retry publishing `37s` cleanly.
       4. **Stalled `CopyObject` after remote write (`copy_after_write_timeout`):** Remote copy writes `29s` bytes -> response times out -> DB TX rolls back to `UPLOADING` -> competing same-length `11s` `PUT` replay overwrites `stagingKey` -> retry acquires `FOR UPDATE`, performs `0` `CopyObject` calls, verifies already-published `29s` `finalKey`, marks `READY`, deletes `stagingKey`, and playback serves exact `29s` bytes.

2. **Atomic First-Publish Lock Against Concurrent R2 Completion Race (`src/server/media/cloudflare-stream.ts`, `src/server/storage/index.ts`, `tests/integration/r2-video-pipeline.test.ts`):**
   - `completeR2VideoUpload` acquires `SELECT ... FROM video_assets ... FOR UPDATE` at the start of `db.transaction` before any `headPrivateObjectMetadata`, `Range GET`, or `CopyObject` call.
   - `copyPrivateObject` enforces `CopySourceIfMatch: stagingMeta.etag` (mapping `412` to `STAGING_OBJECT_MODIFIED` -> HTTP `409`).
   - Verified with MinIO `RELEASE.2025-09-07T16-13-09Z` + PostgreSQL for concurrent completions with copy barrier, `PUT` replays during lock hold and post-completion, DB TX rollback recovery after `CopyObject`, and pre-copy `CopySourceIfMatch` conflict handling.

3. **Strict MP4 Duration Inspection, Staged Replacements & Diff Hygiene:**
   - Structural ISO BMFF walker (`src/server/media/mp4-duration.ts`) resolves `moov` -> `mvhd` across arbitrary remote offsets without client duration fallback (HTTP `422 INVALID_VIDEO_METADATA` on missing/malformed/zero-timescale containers).
   - `AdminLessonRow` uses `deferLessonAttachment` (`lessonId: null` until explicit save), preserving existing lesson media on cancel and atomically swapping on save.
   - `git diff --check` is clean.

---

## 2. Files Changed vs Accepted Phase 08 Baseline (`11432707..df08ac5`, excluding report)

27 files changed (`3738` insertions, `98` deletions):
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
- `tests/integration/r2-storage-timeouts.test.ts` *(new)*
- `tests/integration/r2-video-pipeline.test.ts`
- `tests/integration/storage-authorization.test.ts`
- `tests/unit/mp4-duration.test.ts`
- `tests/unit/storage-route-contracts.test.ts`

---

## 3. Reproducible Verification Results (All Run Against `df08ac5` Tree)

| Check | Exact Command / Environment | Result & Exact Counts |
| --- | --- | --- |
| Diff hygiene | `git diff --check 11432707f8cf0d06805851ada60f381aa5584796` | PASS (exit `0`, clean) |
| Focused R2 Pipeline (Disposable PG + MinIO) | Ephemeral PostgreSQL DB (`anei_r2_*`) + `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`TEST_S3_ENDPOINT=http://127.0.0.1:<port>`): `npx tsx --conditions=react-server --test tests/integration/r2-video-pipeline.test.ts` | PASS (`1` passed, `0` failed, `0` skipped, `1932.91ms`) |
| Focused R2 Timeouts/Stalls (Disposable PG + Stub) | Same ephemeral PG + `tests/integration/r2-storage-timeouts.test.ts` | PASS (`1` passed, `0` failed, `0` skipped, `1940.07ms`) |
| Dependencies | `npm run deps:check` | PASS (`next: 16.5.0`, `react: 19.2.8`, `sharp: 0.35.6`, `postcss: 8.5.26`, `drizzle-kit: 0.31.10`, `eslint: 9.39.5`) |
| Typecheck | `npm run typecheck` | PASS (`tsc --noEmit`, exit `0`) |
| Lint | `npm run lint` | PASS (`0` errors, `4` pre-existing unused-var warnings in `lesson-media.ts`, `brand-logo.spec.ts`, `admin-analytics-integrity.test.ts`) |
| Unit & Security | `npm run test` | PASS (`test:unit`: `407` passed, `0` failed, `0` skipped; `test:security`: `77` passed, `0` failed, `0` skipped) |
| Full Integration | `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei" npm run test:integration` | PASS (`366` passed, `0` failed, `0` skipped) |
| Security Audit | `npm run security:audit` | PASS (`837` source files, `190` mutating routes) |
| Build | `npm run build` | PASS (`418/418` static pages, standalone prepared, exit `0`) |
| Combined Check | `npm run check` | PASS (`typecheck`, `lint` `0` errors / `4` warnings, `test:unit` `407/407`, `test:security` `77/77`, `security:audit`, `build`) |
| Full E2E (`chromium`) | `ANEI_P09_SCREENSHOT_DIR=... ANEI_E2E_JSON_DIR=/tmp/anei-p09-e2e-json npm run test:e2e:full` | PASS (`passed=103`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=103`, `durationMs=199671`) |
| Full E2E (`mobile-chromium`) | Same runner (`--project mobile-chromium` pass) | PASS (`passed=103`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=103`, `durationMs=207356`) |
| Degraded Reporting E2E | `npm run test:e2e:reporting-degraded` | PASS (`1` passed in `9.9s`, `0` skipped) |
| Live Cloudflare R2/Stream Staging | — | **NOT RUN** (requires authorized Cloudflare R2/Stream staging credentials) |

*(Note on prior E2E flake observation before final clean run: `admin-sidebar-scroll-and-search.spec.ts:5` failed twice transiently with `initialSidebarBox.y = 0.0208px` / `0.1714px` due to the pre-existing `320ms` `pageFadeIn` transform in untouched `src/app/[locale]/template.tsx` before passing `103/103` on both browsers with `flaky=0` in the verified full run above.)*

---

## 4. Visual Verification Evidence (FR/AR Desktop & Mobile Screenshots)

Captured during the verified Phase 09 E2E run on `df08ac5` and visually inspected via `view_file`:

- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-fr-chromium.png` (Desktop `1440px`, FR `dir="ltr"`): Video player, `#lesson-recall` flip-card deck (`1 / 2 comprises`, `Recto · Question`), post-video validation quiz, notes, Q&A, and assessments panel render cleanly with zero horizontal overflow.
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-ar-rtl-chromium.png` (Desktop `1440px`, AR `dir="rtl"`): Full RTL layout mirroring, Arabic navigation/tabs, `#lesson-recall` flip cards (`0 / 2 مفهومة`, `الوجه الأمامي · سؤال`), and `prefers-reduced-motion: reduce`.
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-fr-mobile-chromium.png` (Mobile `375px`, FR `dir="ltr"`): Clean single-column vertical flow, readable buttons, scrollable tabs, and zero horizontal overflow.
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-ar-rtl-mobile-chromium.png` (Mobile `375px`, AR `dir="rtl"`): Clean RTL mobile stacking, Arabic typography, and zero horizontal overflow.

---

## 5. Remaining Limitations

- **Live Cloudflare R2 / Cloudflare Stream Staging (`NOT RUN`):** Disposable MinIO and stalling S3 stubs verify SigV4 presigning, per-asset `FOR UPDATE` serialization, finite timeouts, stream abort cleanup, `CopySourceIfMatch`, and signed `<video>` playback, but do not exercise live Cloudflare R2 edge latency, CORS propagation, scoped Cloudflare IAM tokens, or `ENABLE_CLOUDFLARE_STREAM=true` webhooks.
- **Aggregate `FOR UPDATE` Lock Window Across Sequential Ops:** Each individual `HEAD` / `Range GET` (`5s`) and `CopyObject` (`15s`) operation is strictly bounded by an explicit `AbortController` deadline, `maxAttempts: 2`, and `connectionTimeout = 3s` / `socketTimeout = 5s`. If an MP4 requires multiple `Range` hops (`inspectRemoteMp4DurationSeconds`) and every hop hits the ceiling before aborting, the worst-case lock duration for that single `video_assets` row scales with those bounded sequential timeouts (~25–35s for worst-case single `moov` hop + `CopyObject`).
- **Unattached / Aborted Staged Objects:** Canceled replacements and aborted staging uploads leave `UPLOADING` / unattached objects only in `staging/` (never reachable via learner playback) until removed by an R2 bucket lifecycle expiration rule or cleanup sweep.
