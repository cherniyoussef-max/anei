# Phase 09 Report — R2 Media Lifecycle, Quiz & Course Experience Verification

- **Branch:** `feat/r2-quiz-course-experience`
- **Accepted Phase 08 Baseline:**
  - Implementation SHA: `11432707f8cf0d06805851ada60f381aa5584796` (`test(integration): isolate full-e2e-runner regression in temporary fixture workspace without .next build`)
  - Report SHA: `88a27f2349cdb17cf46d7b1489b251e0be6270c0` (`docs(reports): record clean-checkout pre-build integration proof and Phase 08 verification` — updates `reports/antigravity/08-e2e-suite-rebaselining/REPORT.md`)
- **Feature Branch Commits Audited (`1143270` / `88a27f2` → `1bbffc0`):**
  1. `6c62381` (`feat(learning,storage): add R2 presigned PUT media pipeline and interactive flip revision cards`) — added `CLOUDFLARE_R2` presigned `PUT` session flow in `src/server/storage/index.ts`, `src/server/media/cloudflare-stream.ts`, `/api/admin/storage/presign-upload`, `/api/admin/media/video/upload-url`, `/api/admin/media/video/[assetId]/complete`, `AdminCloudflareVideoUploader.tsx`, `AdminObjectUpload.tsx`, `AdminLessonRow.tsx`, interactive Recto/Verso `LessonRecall.tsx` deck, `LessonValidationQuiz.tsx` next-step CTA, `src/app/[locale]/(learner)/apprendre/[slug]/page.tsx`, `course-room.css`, plus `storage-route-contracts.test.ts`, `storage-authorization.test.ts`, and `course-authoring-pipeline.spec.ts`.
  2. `1bbffc0b3789b115e04389b03a6d2b12e92a1ab9` (`fix(storage): disable AWS SDK flexible CRC32 checksums for R2 presigned PUT`) — added `requestChecksumCalculation: "WHEN_REQUIRED"` and `responseChecksumValidation: "WHEN_REQUIRED"` to `getS3Client()` in `src/server/storage/index.ts` and CRC32 query-parameter absence assertion in `tests/integration/storage-authorization.test.ts`.
- **Phase 09 Tested Implementation SHA:** `a11c7f6159ae04f889bd2542021eebab6231aac0` (`feat(media,learning): harden R2 video lifecycle, trusted duration, and FR/AR flip recall verification`)

## 1. Findings & Phase 09 Hardening

Audit and end-to-end execution of `1bbffc0` surfaced several real gaps between the presigned `PUT` upload UI, lesson metadata binding, CSP, and trusted progress telemetry:

1. **Unverified `/complete` ownership, byte size, concurrency/idempotency, and client-trusted duration:**
   - `completeR2VideoUpload` (`src/server/media/cloudflare-stream.ts`) and `POST /api/admin/media/video/[assetId]/complete` (`src/app/api/admin/media/video/[assetId]/complete/route.ts`) were hardened to enforce `uploadedByAdminId` ownership (`FORBIDDEN` → `403`), verify object existence & exact byte length via `headPrivateObjectMetadata` (`src/server/storage/index.ts`; `R2_OBJECT_NOT_FOUND` → `404`, `UPLOAD_SIZE_MISMATCH` → `409`), lock the `video_assets` row with `FOR UPDATE`, return `idempotentReplay: true` cleanly on completion retries without altering final state, and unlink superseded `video_assets` rows on the lesson when replacing a video.
   - Added zero-dependency ISO BMFF `parseMp4DurationSeconds()` in `src/server/media/mp4-duration.ts` inspecting `moov` → `mvhd` (v0/v1) over bounded `GetObject` byte ranges (`getPrivateObjectRange` in `src/server/storage/index.ts`: head 64 KB + tail 262 KB fallback) so stored MP4 container duration overrides forged short client duration claims.
2. **Lesson create/replace `video_assets` linkage & progress enforcement:**
   - `POST /api/admin/lessons` (`src/app/api/admin/lessons/route.ts`) and `PATCH /api/admin/lessons/[id]` (`src/app/api/admin/lessons/[id]/route.ts`) now resolve matching `READY` `video_assets` rows transactionally (`findReadyVideoAssetInTx`, `linkLessonVideoAssetInTx`), link `lessonId` / `courseId`, unlink old assets on replacement or provider switch, and persist trusted `durationSeconds` from the `READY` asset when `> 0`.
   - `updateLessonProgress` (`src/server/services/progress.ts`) now checks `READY` `video_assets` matching the active lesson `videoUrl` / `mediaRef` before falling back to `lessonId`, ensuring a replaced video uses its own asset duration rather than a stale asset.
3. **Editing/replacing uploaded R2 videos in Admin UI & CSP support:**
   - `AdminCloudflareVideoUploader.tsx` previously defaulted `mediaProvider="internal"` edits onto the `"URL vidéo directe"` tab, exposing raw `course/YYYY-MM-DD/...` keys instead of `"Vidéo prête & protégée"` + `"Remplacer la vidéo"`. Uploaded R2/storage keys now open on the upload tab's `ready` state while preserving `mediaProvider: "internal"` and `videoUrl` hidden values.
   - `src/proxy.ts` now includes the configured `STORAGE_ENDPOINT` origin in `img-src` and `media-src` CSP directives alongside `connect-src` (and skips `upgrade-insecure-requests` on plain loopback HTTP) so browser `<video>` playback from an S3-compatible MinIO endpoint is permitted while external origins remain restricted.
4. **Course-room accessibility & UX polish:**
   - Wired `nextLessonTitle` to `title` and `aria-label` on the next-lesson CTA in `src/components/learning/LessonValidationQuiz.tsx` (clearing the unused-prop lint warning).
   - Enlarged `.lesson-recall-dot` interactive hit targets (`28px × 28px`, active `32px × 28px`) via `::after` pills in `src/app/[locale]/(learner)/apprendre/[slug]/course-room.css`.
5. **E2E alignment & MinIO CORS:**
   - Added `-e MINIO_API_CORS_ALLOW_ORIGIN="*"` in `scripts/run-full-e2e.sh` for isolated browser presigned `PUT` uploads.
   - Updated `tests/e2e/course-authoring-pipeline.spec.ts` to accept both `course/YYYY-MM-DD/<uuid>.mp4` S3/MinIO object keys (`CLOUDFLARE_R2` rows in `video_assets`) and `/api/storage/files/video/...` local keys, plus `"Quiz post-vidéo 1"`.

## 2. Test Coverage Added

- **Unit (`tests/unit/mp4-duration.test.ts`):** `parseMp4DurationSeconds` across `public/demo/{video,inclusion-intro,avs-practice,classroom-tools}.mp4` (`5s`), synthetic `mvhd` v0 (`42s`) & v1 (`126s`), tail-`moov` slices (`20s`), and invalid/zero-timescale buffers.
- **Integration (`tests/integration/r2-video-pipeline.test.ts`):** Disposable PG + real AWS SDK `S3Client` calls against an in-process S3-compatible HTTP server (or `TEST_S3_ENDPOINT` MinIO) verifying CRC32 query-param absence, `R2_OBJECT_NOT_FOUND`, `UPLOAD_SIZE_MISMATCH`, cross-admin `FORBIDDEN`, container duration override (`1s` → `42s`), completion retry idempotency (`idempotentReplay: true`), lesson attach & replacement unlinking old assets (`42s` → `5s`), non-entitled `403`/denial vs entitled HTTP `206` byte-range playback, and `updateLessonProgress` enforcement.
- **Playwright E2E (`tests/e2e/r2-quiz-course-experience.spec.ts`):** Runs in both `chromium` (`1440×900` learner) and `mobile-chromium` (`375×820` touch learner) against disposable PG + Docker MinIO + Docker Redis + SMTP capture:
  - Unauthorized learner rejected (`403`) on `/upload-url` and `/complete`; cross-admin rejected (`403`) on `/complete`; unauthenticated unsigned MinIO object request rejected (`403`); non-entitled learner blocked from `/apprendre/[slug]`.
  - Interrupted / incomplete upload (`R2_OBJECT_NOT_FOUND`, rejected truncated `PUT`), full retry, idempotent `/complete` retry, forged `durationSeconds: 1` overridden to `37s` on `POST /api/admin/lessons`.
  - Video replacement via `AdminLessonRow` → `AdminCloudflareVideoUploader` (`"Remplacer la vidéo"` → `avs-practice.mp4` `5s`), unlinking old asset and syncing `lessons.duration_seconds = 5`.
  - Entitled learner MinIO `<video>` playback (`X-Amz-Signature`, `readyState > 0`, zero console errors), forged `PUT /api/progress` rejected, playback budget completion, mini-quiz fail → retry → pass, and final graded assessment certificate issuance (`ANEI-...`).
  - FR (`dir="ltr"`) & AR (`dir="rtl"`) flip revision cards (`[data-recall-flip]`, keyboard `Enter`/`Space`, `"Compris"` / `"تحتاج مراجعة"`, `"Toutes les cartes"` grid toggle), `prefers-reduced-motion: reduce` (`transitionDuration <= 0.001s`), and zero horizontal overflow at `375` and `1440`.

## 3. Exact Verification Results (Run After Final Code Edit)

| Command | Result | Exact Observed Output |
| --- | --- | --- |
| `npm run deps:check` | PASS | Dependency baseline consistent (`next@16.5.0`, `react@19.2.8`, `sharp@0.35.6`, `postcss@8.5.26`, `drizzle-kit@0.31.10`, `eslint@9.39.5`) |
| `npm run typecheck` | PASS | `tsc --noEmit` exit `0` |
| `npm run lint` | PASS | `eslint .` → `0` errors (`4` pre-existing warnings in untouched files) |
| `npm run test` | PASS | `test:unit`: `405` passed, `0` failed, `0` skipped; `test:security`: `77` passed, `0` failed, `0` skipped |
| `npm run test:integration` | PASS | `365` passed, `0` failed, `0` skipped |
| `npm run security:audit` | PASS | Exit `0` |
| `npm run build` | PASS | Standalone build exit `0` |
| `npm run check` | PASS | `typecheck`, `lint` (`0` errors, `4` warnings), `test:unit` (`405/405`), `test:security` (`77/77`) |
| `npm run test:e2e:full` (`chromium`) | PASS | `passed=103`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=103` (`158839ms`) |
| `npm run test:e2e:full` (`mobile-chromium`) | PASS | `passed=103`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=103` (`181138ms`) |
| `npm run test:e2e:reporting-degraded` | PASS | `1 passed` (`9.9s`) |

## 4. What Disposable Local Services Prove vs What Requires Authorized Staging

### Proved Locally (PostgreSQL + Docker MinIO + Docker Redis + Local SMTP + Playwright Chromium)
- AWS SDK v3 SigV4 presigned `PUT` & `GET` URLs work without flexible CRC32 checksum query mismatches (`1bbffc0`) and succeed over browser `XMLHttpRequest` CORS preflight/`PUT` against an S3-compatible object store.
- Missing/interrupted uploads (`404 R2_OBJECT_NOT_FOUND`, rejected truncated `PUT`), byte-length verification (`409 UPLOAD_SIZE_MISMATCH` via integration stub), cross-admin/non-entitled `403` isolation, idempotent `/complete` retries, MP4 `moov`/`mvhd` container duration parsing over `Range` reads, lesson attach/replacement lifecycle, HTTP `206`/signed `<video>` playback under CSP, progress watch-budget gating, and FR/AR RTL flip cards, quizzes, keyboard controls, and `prefers-reduced-motion`.

### Remaining Limits Requiring Authorized Cloudflare R2 / Cloudflare Stream Staging
- **Live Cloudflare R2 Edge Behavior:** Real Cloudflare R2 bucket CORS policy propagation, R2 TLS endpoints, and Cloudflare API token IAM permissions cannot be exercised against loopback MinIO; staging must verify direct browser `PUT` and `<video>` `206` streaming against the provisioned R2 bucket CORS configuration.
- **Cloudflare Stream Mode (`ENABLE_CLOUDFLARE_STREAM=true`):** When Cloudflare Stream is enabled in staging/production, HLS transcoding webhooks (`HMAC` signature validation), encoding progress polling, and Stream signed playback tokens depend on live Cloudflare Stream credentials/webhooks not active in local MinIO tests.
- **Real-Device & Network Conditions:** Headless Chromium / Pixel 7 emulation validates DOM, keyboard, `prefers-reduced-motion`, RTL, and media playback against local MinIO, not real cellular throttling or iOS Safari / macOS WebKit H.264/HLS codec quirks (WebKit browser was not run locally).
