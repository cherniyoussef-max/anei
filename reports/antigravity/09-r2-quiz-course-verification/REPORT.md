# Phase 09 Report — R2 Media Lifecycle, Finite Timeouts, Destination Guard & Course Verification

- **Branch:** `feat/r2-quiz-course-experience`
- **Accepted Phase 08 Baseline:**
  - Implementation SHA: `11432707f8cf0d06805851ada60f381aa5584796` (`test(integration): isolate full-e2e-runner regression in temporary fixture workspace without .next build`)
  - Report SHA: `88a27f2349cdb17cf46d7b1489b251e0be6270c0` (`docs(reports): record clean-checkout pre-build integration proof and Phase 08 verification`)
- **Prior Feature Branch History Audited (`1143270` → `ed962d5`):**
  1. `6c62381` (`feat(learning,storage): add R2 presigned PUT media pipeline and interactive flip revision cards`)
  2. `1bbffc0b3789b115e04389b03a6d2b12e92a1ab9` (`fix(storage): disable AWS SDK flexible CRC32 checksums for R2 presigned PUT`)
  3. `a11c7f6159ae04f889bd2542021eebab6231aac0` (`feat(media,learning): harden R2 video lifecycle, trusted duration, and FR/AR flip recall verification`)
  4. `a8bc50548d77bc553d049d4eb2aa27ddf33ad354` (`docs(reports): record Phase 09 R2 lifecycle, trusted duration, and FR/AR flip recall verification` — superseded)
  5. `fce7a3552627b36b239e2859a809f6862747d1cb` (`fix(media,learning): enforce immutable R2 publish, strict MP4 duration, and staged video replacement`)
  6. `0252d7a34c61020eba0be7f8fb74cc629c9f4f47` (`docs(reports): update Phase 09 report with corrective fixes, exact results, and evidence paths` — superseded)
  7. `06f87da22840ef5e551cb60b062799e9945947d3` (`fix(media): hold per-asset FOR UPDATE lock before R2 final publish and test concurrent completions`)
  8. `9c44891f17f43347f03d3dcd90855842d3139418` (`docs(reports): update Phase 09 report with atomic FOR UPDATE lock fix, MinIO proof, and E2E results` — superseded)
  9. `df08ac5213c50737309ed19bb7f079365f80a486` (`fix(storage,media): enforce finite S3 timeouts and AbortSignal cancellation under FOR UPDATE lock`)
  10. `ed962d5f6af7c1f11d360ec2fd54e90561acf89b` (`docs(reports): update Phase 09 report with finite S3 timeouts and lock-release proof` — superseded; lacked destination no-overwrite guard for delayed remote CopyObject commits)
- **Current Phase 09 Tested Implementation SHA:** `0922441e4758674c19f15a35e7ee51fe714daeaf` (`fix(r2): add destination-if-none-match guard and delayed-commit timeout regression`)
- **Report Commit:** Committed in a dedicated commit on `feat/r2-quiz-course-experience` immediately after `0922441e4758674c19f15a35e7ee51fe714daeaf` (the `HEAD` commit touching only this report).
- **Phase Boundary:** Stopped before Phase 10 for independent review. Preserved `main` and `redesign-v4` untouched.
- **Live Cloudflare R2 / Stream Staging Status:** **NOT RUN** (no live Cloudflare R2/Stream credentials authorized in this environment; all checks ran against disposable local PostgreSQL, disposable Docker MinIO, disposable Docker Redis, local SMTP capture, and in-process S3-compatible stubs).

---

## 1. Phase 09 Findings Addressed (Including Delayed-Commit `CopyObject` Destination Guard atop `df08ac5`)

1. **R2 Destination No-Overwrite Condition (`cf-copy-destination-if-none-match: *`) & Request Signing Contract (`src/server/storage/index.ts`, `tests/unit/storage-route-contracts.test.ts`):**
   - `copyPrivateObject(sourceKey, destinationKey, options?)` now accepts `{ sourceIfMatch?: string; destinationIfNoneMatch?: boolean }` and by default (`destinationIfNoneMatch !== false`) attaches a middleware (`addCfCopyDestinationIfNoneMatch`) on `CopyObjectCommand.middlewareStack` at `step: "build"`.
   - Because `build` runs before `@smithy/middleware-retry` / `awsAuthMiddleware` (`finalizeRequest`), `cf-copy-destination-if-none-match: *` is injected on outgoing HTTP `CopyObject` requests and included in AWS SigV4 `SignedHeaders` alongside `x-amz-copy-source` and `x-amz-copy-source-if-match`.
   - Wire signature check against Docker MinIO `RELEASE.2025-09-07T16-13-09Z` confirmed the outgoing header appears in `SignedHeaders` (`amz-sdk-invocation-id;amz-sdk-request;cf-copy-destination-if-none-match;host;x-amz-content-sha256;x-amz-copy-source;x-amz-date;x-amz-user-agent`) and succeeds `200 OK` without signature mismatch. Unit contract test (`tests/unit/storage-route-contracts.test.ts`) verifies `addCfCopyDestinationIfNoneMatch` at `step: "build"` and completion/error contracts.

2. **Safe Destination-Conflict Handling Separate from Source ETag Mismatch (`src/server/media/cloudflare-stream.ts`):**
   - `isPreconditionFailedError` matches HTTP `412`, `PreconditionFailed`, and `DestinationObjectAlreadyExists`.
   - Extracted `verifyFinalObjectMetadataAndDuration` to validate exact expected `fileSizeBytes` and container-trusted MP4 duration via `inspectRemoteMp4DurationSeconds`.
   - When `copyPrivateObject` fails with precondition failed (`412`), `completeR2VideoUpload` inspects `finalKey` with `storage.headPrivateObjectMetadata(finalKey)`:
     - **If `finalKey` exists (`headAfterConflict.exists`):** Validates `headAfterConflict` against expected size and trusted MP4 duration via `verifyFinalObjectMetadataAndDuration`, only marking the asset `READY` if verified; if size or MP4 duration cannot be verified (`UPLOAD_SIZE_MISMATCH` / `INVALID_VIDEO_METADATA`), the DB transaction rolls back so the asset remains recoverable (`UPLOADING`) and the server does **not** publish or delete the unknown destination object.
     - **If `finalKey` does not exist (`!headAfterConflict.exists`):** Maps cleanly to source-precondition mismatch (`STAGING_OBJECT_MODIFIED`, HTTP `409`), distinct from destination conflict.

3. **Delayed Remote `CopyObject` Commit & Timeout Integration Regressions (`tests/integration/r2-storage-timeouts.test.ts`, `tests/integration/r2-video-pipeline.test.ts`):**
   - `tests/integration/r2-storage-timeouts.test.ts` upgrades `startStallingS3Stub` to capture signed `CopyObject` wire headers (`cf-copy-destination-if-none-match: *`, `x-amz-copy-source-if-match`, `SignedHeaders`) and enforce `412 PreconditionFailed` on `cf-copy-destination-if-none-match: *` when `finalKey` exists, plus `copy_delayed_commit` mode where `CopyObject` blocks after client `AbortSignal` fires without writing `finalKey` yet:
     - **Case 5 (`copy_delayed_commit`):** Initial completion times out cleanly (`STORAGE_TIMEOUT`), releasing `FOR UPDATE`; retry stages & publishes different same-length `47s` bytes cleanly (`READY`); delayed original `23s` `CopyObject` is then released and rejected by the `cf-copy-destination-if-none-match: *` guard (`412 PreconditionFailed`, `rejectedDestinationPrecondition: true`), proving `finalKey`, DB `READY` metadata (`durationSeconds === 47`), and learner playback stay identically at the retry's `47s` bytes.
     - **Cases 6a & 6b:** Verifies direct destination-conflict resolution (valid `41s` destination -> verified `READY` without overwrite; corrupt same-length destination -> `INVALID_VIDEO_METADATA` while leaving DB `UPLOADING`).
     - **Case 7:** Verifies source ETag mismatch (`!headAfterConflict.exists`) still raises `STAGING_OBJECT_MODIFIED` cleanly.
     - Preserves Cases 1–4 (stalled `HEAD`, stalled `Range GET` headers and `206` stream body, pre-write `CopyObject` timeout, and post-write `CopyObject` response timeout).
   - `tests/integration/r2-video-pipeline.test.ts` enforces `cf-copy-destination-if-none-match: *` -> `412 PreconditionFailed` in its in-process S3 stub as well.

4. **Finite Storage Timeouts, Atomic `FOR UPDATE` Lock, Strict MP4 Duration, Staged Replacement & Diff Hygiene (Preserved from `df08ac5`):**
   - `src/server/storage/index.ts`: `connectionTimeoutMs = 3000`, `socketTimeoutMs = 5000`, `requestTimeoutMs = 5000`, `copyTimeoutMs = 15000`, `throwOnRequestTimeout: true`, `maxAttempts: 2`, per-operation `AbortController` + stream destruction + `s3.destroy()`.
   - `src/server/media/mp4-duration.ts`: Structural ISO BMFF walker resolving `moov` -> `mvhd` without falling back to client duration (`HTTP 422 INVALID_VIDEO_METADATA`).
   - `src/components/admin/AdminLessonRow.tsx`: Staged replacement via `deferLessonAttachment` (`lessonId: null` until explicit admin save).

---

## 2. Files Changed vs Accepted Phase 08 Baseline (`11432707..0922441`, excluding report)

27 files changed (`3990` insertions, `98` deletions):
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
- `tests/integration/r2-storage-timeouts.test.ts`
- `tests/integration/r2-video-pipeline.test.ts`
- `tests/integration/storage-authorization.test.ts`
- `tests/unit/mp4-duration.test.ts`
- `tests/unit/storage-route-contracts.test.ts`

---

## 3. Reproducible Verification Results (All Run Against `0922441` Tree)

| Check | Exact Command / Environment | Result & Exact Counts |
| --- | --- | --- |
| Diff hygiene | `git diff --check 11432707f8cf0d06805851ada60f381aa5584796` | PASS (exit `0`, clean) |
| Unit storage & R2 header contract | `./node_modules/.bin/tsx --conditions=react-server --test tests/unit/storage-route-contracts.test.ts` | PASS (`10` passed, `0` failed, `0` skipped, `167.53ms`) |
| Focused R2 Pipeline (Disposable PG + MinIO) | Ephemeral migrated PostgreSQL (`anei_p09_focus_*`) + `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`--tmpfs /data:size=128m`, `TEST_S3_ENDPOINT=http://127.0.0.1:19010`): `tsx --conditions=react-server --test tests/integration/r2-video-pipeline.test.ts` | PASS (`1` passed, `0` failed, `0` skipped, `2076.12ms`) *(note: initial attempt failed before setting `DATABASE_URL` alongside `TEST_DATABASE_URL` so Drizzle targeted `anei` instead of the disposable DB; rerun with both vars set passed)* |
| Focused R2 Pipeline + Delayed-Commit Timeouts (Disposable PG + Wire Stub) | Same ephemeral migrated PG + wire stub (`cf-copy-destination-if-none-match: *` `412` & `copy_delayed_commit`): `tsx --conditions=react-server --test tests/integration/r2-video-pipeline.test.ts tests/integration/r2-storage-timeouts.test.ts` | PASS (`2` passed, `0` failed, `0` skipped: timeouts `2560.29ms`, pipeline `1822.26ms`) |
| Dependencies | `npm run deps:check` | PASS (`next: 16.5.0`, `react: 19.2.8`, `sharp: 0.35.6`, `postcss: 8.5.26`, `drizzle-kit: 0.31.10`, `eslint: 9.39.5`) |
| Typecheck | `npm run typecheck` | PASS (`tsc --noEmit`, exit `0`) |
| Lint | `npm run lint` | PASS (`0` errors, `4` pre-existing unused-var warnings) |
| Unit & Security | `npm run test` | PASS (`test:unit`: `408` passed across `7` suites, `0` failed, `0` skipped; `test:security`: `77` passed, `0` failed, `0` skipped) |
| Full Integration (Disposable PG) | Ephemeral migrated PostgreSQL (`anei_p09_integ_*`) with `DATABASE_URL` + `TEST_DATABASE_URL`: `npm run test:integration` | PASS (`366` passed, `0` failed, `0` skipped, `128492.08ms`) |
| Security Audit | `npm run security:audit` | PASS (`837` source files, `190` mutating routes) |
| Build | `npm run build` | PASS (`418/418` static pages, standalone prepared, exit `0`) |
| Combined Check | `npm run check` | PASS (`typecheck`, `lint` `0` errors / `4` warnings, `test:unit` `408/408`, `test:security` `77/77`, `security:audit`, `build` `418/418`) |
| Full E2E (`chromium` & `mobile-chromium`) | `ANEI_P09_SCREENSHOT_DIR=/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09 ANEI_E2E_JSON_DIR=/tmp/anei-p09-e2e-json npm run test:e2e:full` | Run 2 (final): **`chromium` PASS** (`passed=103`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=103`, `durationMs=201756`), **`mobile-chromium` PASS** (`passed=103`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=103`, `durationMs=205467`). *(Prior Run 1 had `chromium` `102/103` with `1` transient `read ECONNRESET` on `specialist-booking-pipeline.spec.ts:39 POST /api/avs/bookings` and `mobile-chromium` `103/103` before clean Run 2 passed all `103/103` on both projects.)* |
| Degraded Reporting E2E | `npm run test:e2e:reporting-degraded` | PASS (`1` passed in `9.3s`, `0` skipped) |
| Live Cloudflare R2 / Stream Staging | — | **NOT RUN** (requires authorized Cloudflare R2/Stream staging credentials) |

---

## 4. Visual Verification Evidence (FR/AR Desktop & Mobile Screenshots)

Captured during the final verified Phase 09 E2E run on `0922441` and visually inspected via `view_file`:

- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-fr-chromium.png` (Desktop `1440px`, FR `dir="ltr"`): Video player (`0:00 / 0:05`), `#lesson-recall` flip-card deck (`Carte 2 sur 2`, `1 / 2 comprises`, `Recto · Question`), post-video mini-quiz, personal timestamped notes, Q&A, and assessments sidebar render cleanly with zero horizontal overflow.
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-ar-rtl-chromium.png` (Desktop `1440px`, AR `dir="rtl"`): Full RTL layout mirroring (right-side nav rail, left outline panel), Arabic typography, `#lesson-recall` flip card (`0 / 2 مفهومة`, `الوجه الأمامي · سؤال`, `التكييف الموجّه`), Arabic mini-quiz, and `prefers-reduced-motion: reduce`.
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-fr-mobile-chromium.png` (Mobile `375px`, FR `dir="ltr"`): Clean stacked mobile layout, readable controls, tabs, and zero horizontal overflow.
- `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-ar-rtl-mobile-chromium.png` (Mobile `375px`, AR `dir="rtl"`): Clean RTL mobile stacking and Arabic typography with zero horizontal overflow.

---

## 5. Remaining Limitations

- **Live Cloudflare R2 / Cloudflare Stream Staging (`NOT RUN`):** MinIO `RELEASE.2025-09-07T16-13-09Z` accepted the signed `cf-copy-destination-if-none-match: *` header without SigV4 mismatch, but MinIO ignores unknown `cf-*` destination conditions rather than rejecting an existing destination with `412`. Therefore, actual `412 PreconditionFailed` rejection for `cf-copy-destination-if-none-match: *` and delayed-commit recovery are proven against our HTTP wire stub and unit request-contract test; live Cloudflare R2 enforcement and Cloudflare Stream webhooks remain **NOT RUN** pending authorized Cloudflare staging credentials.
- **Aggregate `FOR UPDATE` Lock Window Across Sequential Ops:** Each individual `HEAD` / `Range GET` (`5s`) and `CopyObject` (`15s`) operation is bounded by an explicit `AbortController`, `maxAttempts: 2`, and `connectionTimeout = 3s` / `socketTimeout = 5s`. Multiple `Range` hops during remote `moov`/`mvhd` inspection plus `CopyObject` sum across sequential steps if every hop stalls to its deadline (~25–35s for a single-hop worst case).
- **Unattached / Aborted Staged Objects:** Canceled replacements and aborted staging uploads leave `UPLOADING` / unattached objects only in `staging/` (unreachable via learner playback) until removed by an R2 bucket lifecycle expiration rule or cleanup sweep.
