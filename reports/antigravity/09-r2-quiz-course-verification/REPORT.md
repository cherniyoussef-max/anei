# Phase 09 Report — R2 Publish Hardening, Abandoned-Upload Cleanup Lifecycle & Responsive QA

- **Branch:** `feat/r2-quiz-course-experience`
- **Accepted Phase 08 Baseline:**
  - Implementation SHA: `11432707f8cf0d06805851ada60f381aa5584796` (`test(integration): isolate full-e2e-runner regression in temporary fixture workspace without .next build`)
  - Report SHA: `88a27f2349cdb17cf46d7b1489b251e0be6270c0` (`docs(reports): record clean-checkout pre-build integration proof and Phase 08 verification`)
- **Prior Feature Branch History Audited (`1143270` → `c5418e5`):**
  1. `6c62381` (`feat(learning,storage): add R2 presigned PUT media pipeline and interactive flip revision cards`)
  2. `1bbffc0b3789b115e04389b03a6d2b12e92a1ab9` (`fix(storage): disable AWS SDK flexible CRC32 checksums for R2 presigned PUT`)
  3. `a11c7f6159ae04f889bd2542021eebab6231aac0` (`feat(media,learning): harden R2 video lifecycle, trusted duration, and FR/AR flip recall verification`)
  4. `a8bc50548d77bc553d049d4eb2aa27ddf33ad354` (`docs(reports): record Phase 09 R2 lifecycle, trusted duration, and FR/AR flip recall verification` — superseded)
  5. `fce7a3552627b36b239e2859a809f6862747d1cb` (`fix(media,learning): enforce immutable R2 publish, strict MP4 duration, and staged video replacement`)
  6. `0252d7a34c61020eba0be7f8fb74cc629c9f4f47` (`docs(reports): update Phase 09 report with corrective fixes, exact results, and evidence paths` — superseded)
  7. `06f87da22840ef5e551cb60b062799e9945947d3` (`fix(media): hold per-asset FOR UPDATE lock before R2 final publish and test concurrent completions`)
  8. `9c44891f17f43347f03d3dcd90855842d3139418` (`docs(reports): update Phase 09 report with atomic FOR UPDATE lock fix, MinIO proof, and E2E results` — superseded)
  9. `df08ac5213c50737309ed19bb7f079365f80a486` (`fix(storage,media): enforce finite S3 timeouts and AbortSignal cancellation under FOR UPDATE lock`)
  10. `ed962d5f6af7c1f11d360ec2fd54e90561acf89b` (`docs(reports): update Phase 09 report with finite S3 timeouts and lock-release proof` — superseded)
  11. `0922441e4758674c19f15a35e7ee51fe714daeaf` (`fix(r2): add destination-if-none-match guard and delayed-commit timeout regression`)
  12. `74ff346a797d81e2b753051b065410168672103d` (`docs(reports): record R2 destination-if-none-match guard and delayed-commit timeout verification` — superseded; depended on Cloudflare beta `cf-copy-destination-if-none-match: *`)
  13. `59449c613ecf90ee3bdfebf12049e22f02c5531e` (`fix(r2,learning): remove beta R2 header via per-attempt publish keys and fix 768px/quiz responsive QA`)
  14. `c5418e5ac603b4a4fee735a3145f4fad84bc8018` (`docs(reports): record provider-independent R2 publish, responsive QA matrix, and verification` — superseded by cleanup-lifecycle fix)
- **Current Phase 09 Tested Implementation SHA:** `e7b0a754cf45be0b7ee0913db1c4a55c642e9bb2` (`fix(r2,media): add abandoned R2 upload expiry policy, cron/worker cleanup, and bounded retries`)
- **Report Commit:** Committed in a dedicated commit on `feat/r2-quiz-course-experience` immediately after `e7b0a754cf45be0b7ee0913db1c4a55c642e9bb2` (the `HEAD` commit touching only this report).
- **Phase Boundary:** Stopped before Phase 10 for independent review. Preserved `main` and `redesign-v4` untouched. No deployment was performed.
- **Live Cloudflare R2 / Stream Staging Status:** **NOT RUN** (no live Cloudflare R2/Stream credentials configured in this environment).

---

## 1. Abandoned R2 Upload Expiry & Scheduled Cleanup (`e7b0a75`, Closing Cleanup Gap)

### 1.1 Expiry & Late-Commit Grace Policy
- **Abandoned upload expiry window (`R2_UPLOAD_EXPIRY_MS`):** Default `21,600,000 ms` (**6 hours**, bounded `[60_000, 7d]` via `src/server/env.ts` and `.env.example`). Compared with the 5-minute (`300s`) presigned `PUT` URL TTL, this gives active uploads, browser sessions, and completion retries 6 hours to finish before cleanup marks an abandoned `UPLOADING` asset expired (`status = 'ERROR'`).
- **Late-commit grace window (`R2_LATE_COMMIT_GRACE_MS`):** Default `1,800,000 ms` (**30 minutes**, bounded `[60_000, 24h]`), re-checked at 5-minute intervals (`R2_LATE_RESWEEP_DELAY_MS = 300_000 ms`). Even if a remote `CopyObject` request timed out at the HTTP client (30s timeout) and committed late inside R2/S3, follow-up sweeps during `[T, T + 30m)` detect and remove any late orphan `pub-*.mp4` keys before finalizing the asset as `'CLEANED'`.

### 1.2 PostgreSQL State, Migration & Intentional Completion Guard
- **Schema & migration (`src/server/db/schema.ts`, `drizzle/0070_r2_video_cleanup_state.sql`):**
  - Added `storage_cleanup_status` (`'PENDING' | 'RETRY' | 'CLEANED'`, default `'PENDING'`), `storage_cleanup_attempts` (default `0`), `storage_cleanup_last_error` (nullable short sanitized error code, never signed URLs or secrets), `storage_cleanup_next_retry_at`, `storage_cleaned_at`, and composite index `video_assets_r2_cleanup_idx`.
- **Completion guard (`completeR2VideoUpload` + `src/app/api/admin/media/video/[assetId]/complete/route.ts`):**
  - Inside the per-asset `FOR UPDATE` transaction, `locked.status === 'ERROR'` intentionally rejects completion with `MediaProviderError('UPLOAD_EXPIRED')` mapped to HTTP `410` (`Gone`), and `locked.status === 'PROCESSING'` rejects with `VIDEO_PROCESSING` mapped to HTTP `409`.
  - Successful `READY` publication initializes `storageCleanupStatus = 'RETRY'`, `storageCleanupNextRetryAt = now + 5m`, executes an immediate best-effort post-commit cleanup of staging/sibling keys, and records retry state if immediate S3 cleanup fails or truncates.

### 1.3 Bounded, Lock-Safe Scheduled Sweep + Protected Cron & Worker Paths
- **Bounded S3 prefix listing (`src/server/storage/index.ts`):**
  - Added `listPrivateObjectKeysByPrefixBounded(prefix, { maxPages, maxKeysPerPage })` returning `{ keys, truncated }`; errors propagate to callers so failed S3 `LIST` operations schedule retry backoff rather than falsely marking cleanup complete.
- **Two-phase `FOR UPDATE SKIP LOCKED` sweep (`cleanupR2AbandonedAndStaleAssets` in `src/server/media/cloudflare-stream.ts`):**
  1. **Short claim TX:** Queries up to `batchSize` (default `20`, capped at `50` via `R2_CLEANUP_BATCH_SIZE`) eligible `CLOUDFLARE_R2` rows with `.for("update", { skipLocked: true })`. Any active `completeR2VideoUpload` holding `FOR UPDATE` is skipped without interruption. Expired `UPLOADING` rows (`updatedAt < now - expiryMs`) transition atomically to `status = 'ERROR'`, `encodingProgressPercent = 0`, `updatedAt = now`, `storageCleanupStatus = 'RETRY'`, and a 5-minute worker lease (`storageCleanupNextRetryAt = now + 5m`). Eligible `'READY'` / `'ERROR'` rows (`PENDING` or due `RETRY`) receive a 5-minute lease.
  2. **Outside-DB storage sweep:** Never holds row locks across S3 network I/O. Caps per-asset listing (`maxListPagesPerAsset = 2`, `maxKeysPerPage = 100`) and deletions (`maxDeletesPerAsset = 50`). For `'READY'` assets, `winningObjectKey = playbackHlsUrl` is **always** excluded so winning video playback objects and `lessons.videoUrl` are never touched; for `'ERROR'` assets, `winningObjectKey = null` removes staging and any orphaned `pub-*.mp4` keys under `publishPrefix`.
  3. **Outcome & exponential retry backoff:** Transient `LIST`/`DELETE` errors increment `storageCleanupAttempts`, record sanitized `storageCleanupLastError` (query parameters and URLs stripped), and set `storageCleanupNextRetryAt = now + min(60m, 60s * 2^(attempts-1))`. Truncated passes keep `'RETRY'` for immediate follow-up draining. Clean passes inside `lateCommitGraceMs` schedule the 5-minute follow-up re-sweep; clean passes once `age >= lateCommitGraceMs` transition to `storageCleanupStatus = 'CLEANED'`, `storageCleanupNextRetryAt = null`, and `storageCleanedAt = now`.
  - Updated `sweepStaleR2PublishObjects` to support both `'READY'` (preserving `playbackHlsUrl`) and `'ERROR'` assets while never touching active `'UPLOADING'` / `'PROCESSING'` assets.
- **Protected scheduled entrypoints (no unauthenticated cleanup endpoint):**
  - `src/app/api/cron/media-cleanup/route.ts`: `GET /api/cron/media-cleanup` gated identically to `/api/cron/contact-email` using constant-time SHA-256 Bearer verification against `CRON_SECRET` (`401 UNAUTHORIZED` when missing/unset/mismatched), registered daily at `"0 3 * * *"` in `vercel.json`, returning sanitized numeric counts only.
  - `scripts/worker.ts`: Periodically runs `cleanupR2AbandonedAndStaleAssets` every `R2_CLEANUP_WATCHDOG_INTERVAL_MS` (default `300_000 ms` / 5 minutes) when `STORAGE_PROVIDER === 's3-compatible'`.

---

## 2. Prior Accepted Phase 09 Capabilities Preserved on `e7b0a75`

- **Provider-independent per-attempt publish keys (`59449c6`, no beta `cf-copy-destination-if-none-match: *`):** Under `FOR UPDATE`, `completeR2VideoUpload` inspects container MP4 duration strictly from container metadata (`inspectRemoteMp4DurationSeconds` without silent client fallback), copies using `CopySourceIfMatch` to a unique `${publishPrefix}pub-${uuid}.mp4`, verifies published metadata/duration before committing `'READY'`, and keeps delayed remote `CopyObject` commits isolated from winning keys.
- **Learner course-room & final evaluation FR/AR responsive QA (`375, 768, 1024, 1280, 1440px`):** Verified `.course-top-strip` wrapping at `<=900px`, non-clipped `#validation-quiz` submit button, flip recall cards (`LessonRecall`), interactive controls, RTL layout, and final quiz navigation with `prefers-reduced-motion: reduce`.

---

## 3. Files Changed (`59449c6..e7b0a75` and Cumulative `11432707..e7b0a75`)

- **New / modified in `e7b0a75` (`12` files):**
  - `.env.example`
  - `drizzle/0070_r2_video_cleanup_state.sql`
  - `scripts/worker.ts`
  - `src/app/api/admin/media/video/[assetId]/complete/route.ts`
  - `src/app/api/cron/media-cleanup/route.ts`
  - `src/server/db/schema.ts`
  - `src/server/env.ts`
  - `src/server/media/cloudflare-stream.ts`
  - `src/server/storage/index.ts`
  - `tests/integration/r2-abandoned-cleanup.test.ts`
  - `tests/security/cron-media-cleanup.test.ts`
  - `vercel.json`
- **Cumulative Phase 09 code/test delta vs accepted Phase 08 report (`88a27f23..e7b0a75`, excluding `reports/`):** `36` files changed (`5688` insertions, `114` deletions).

---

## 4. Reproducible Verification Results (All Run Against `e7b0a75` Implementation Tree)

| Check | Exact Command / Environment | Result & Exact Counts |
| --- | --- | --- |
| Diff hygiene | `git diff --check 11432707f8cf0d06805851ada60f381aa5584796` | PASS (exit `0`, clean) |
| Dependencies | `npm run deps:check` | PASS (`Dependency baseline is consistent.`) |
| Typecheck | `npm run typecheck` | PASS (`tsc --noEmit`, exit `0`) |
| Lint | `npm run lint` | PASS (`0` errors, `4` pre-existing unused-var warnings) |
| Unit & Security | `npm run test` (`tests/security/cron-media-cleanup.test.ts` included) | PASS (`test:unit`: `408` passed across `7` suites, `0` failed, `0` skipped; `test:security`: `79` passed, `0` failed, `0` skipped) |
| Security Audit | `npm run security:audit` | PASS (`838` source files and `190` mutating routes) |
| Clean Migration (`0000` -> `0070`) | `CREATE DATABASE anei_p09_cleanup_iso_*` + `DATABASE_URL=$ISO_URL npm run db:migrate` | PASS (applied all migrations through `0070_r2_video_cleanup_state.sql`) |
| Focused R2 Cleanup + Pipeline (Disposable PG + MinIO) | Isolated migrated PG + disposable `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`--tmpfs /data:size=128m`, `TEST_S3_ENDPOINT=http://127.0.0.1:19030`): `./node_modules/.bin/tsx --conditions=react-server --test tests/integration/r2-abandoned-cleanup.test.ts tests/integration/r2-video-pipeline.test.ts` | PASS (`2` passed, `0` failed, `0` skipped, `32478.67ms`) |
| Focused R2 Cleanup + Pipeline + Timeouts (Disposable PG + S3 Stubs) | Isolated migrated PG + paginated/stalling wire stubs: `./node_modules/.bin/tsx --conditions=react-server --test tests/integration/r2-abandoned-cleanup.test.ts tests/integration/r2-video-pipeline.test.ts tests/integration/r2-storage-timeouts.test.ts` | PASS (`3` passed, `0` failed, `0` skipped, `33165.08ms`) |
| Full Integration (Isolated Migrated PG) | `DATABASE_URL=$ISO_URL TEST_DATABASE_URL=$ISO_URL npm run test:integration` | PASS (`367` passed, `0` failed, `0` skipped, `133633.88ms`) |
| Combined Check & Build | `npm run check` (`typecheck`, `lint`, `test:unit`, `test:security`, `security:audit`, `build`) | PASS (`408` unit, `79` security, `838` source files / `190` mutating routes, build `418/418` static pages including `/api/cron/media-cleanup`, standalone prepared, exit `0`) |
| Full E2E (`chromium` & `mobile-chromium`) | Initial `ANEI_E2E_JSON_DIR=/tmp/anei-p09-cleanup-e2e-json npm run test:e2e:full`: `mobile-chromium` passed `104/104` (`231187ms`, `0` skipped); `chromium` had `103/104` with `1` transient `0x131.03125` / `0x44` zero-rect measurement immediately after `setViewportSize({ width: 375, height: 812 })` in `r2-quiz-course-experience.spec.ts:634`. Re-run `ANEI_E2E_JSON_DIR=/tmp/anei-p09-cleanup-e2e-json ./scripts/run-full-e2e.sh --project=chromium` | **`chromium` PASS** (`passed=104`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=104`, `durationMs=219984`); **`mobile-chromium` PASS** (`passed=104`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=104`, `durationMs=231187`) |
| Degraded Reporting E2E | `npm run test:e2e:reporting-degraded` | PASS (`1` passed in `10.6s`, `0` skipped) |
| Live Cloudflare R2 / Stream Staging | — | **NOT RUN** (no authorized Cloudflare R2/Stream staging credentials configured in this environment) |

---

## 5. Provider & Operational Limits

- **Live Cloudflare R2 / Cloudflare Stream Staging (`NOT RUN`):** Disposable Docker MinIO (`RELEASE.2025-09-07T16-13-09Z`) and in-process stalling/paginated S3 stubs verify SigV4 presigned `PUT`, `CopySourceIfMatch`, bounded `ListObjectsV2`, `DeleteObject`, `FOR UPDATE SKIP LOCKED` expiry + active-completion isolation, retry backoff, protected `/api/cron/media-cleanup`, and `HTTP 410 UPLOAD_EXPIRED`. Neither MinIO nor wire stubs verify Cloudflare-proprietary R2 production edge behavior, R2 bucket lifecycle policies, or Cloudflare Stream webhooks (`ENABLE_CLOUDFLARE_STREAM=true`).
- **Scheduled Execution Topology:** On Vercel without `scripts/worker.ts` running, `/api/cron/media-cleanup` runs on the `vercel.json` schedule (`0 3 * * *` daily UTC) with `CRON_SECRET` Bearer auth and processes up to `50` assets per invocation (`20` default), up to `200` list keys and `50` deletes per asset per pass. Large backlogs drain across successive scheduled runs, and deployments seeking 5-minute late-commit sweeping should run `npm run worker:outbox` alongside the web tier.
- **Aggregate `FOR UPDATE` Lock Window:** Completion holds `FOR UPDATE` across bounded `HEAD` / `Range GET` (`5s`) and `CopyObject` (`15s`) operations (~25–35s worst case per asset). Cleanup **never** holds `FOR UPDATE` during S3 network I/O.
