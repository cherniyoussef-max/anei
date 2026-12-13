# Phase 09 Report — R2 Publish Hardening, Budget-Bounded Cleanup & Responsive QA

- **Branch:** `feat/r2-quiz-course-experience`
- **Accepted Phase 08 Baseline:**
  - Implementation SHA: `11432707f8cf0d06805851ada60f381aa5584796` (`test(integration): isolate full-e2e-runner regression in temporary fixture workspace without .next build`)
  - Report SHA: `88a27f2349cdb17cf46d7b1489b251e0be6270c0` (`docs(reports): record clean-checkout pre-build integration proof and Phase 08 verification`)
- **Audited Feature Branch History (`1143270` → `008ab5f`):**
  1. `6c62381` (`feat(learning,storage): add R2 presigned PUT media pipeline and interactive flip revision cards`)
  2. `1bbffc0b3789b115e04389b03a6d2b12e92a1ab9` (`fix(storage): disable AWS SDK flexible CRC32 checksums for R2 presigned PUT`)
  3. `a11c7f6159ae04f889bd2542021eebab6231aac0` (`feat(media,learning): harden R2 video lifecycle, trusted duration, and FR/AR flip recall verification`)
  4. `a8bc50548d77bc553d049d4eb2aa27ddf33ad354` (`docs(reports): record Phase 09 report` — superseded)
  5. `fce7a3552627b36b239e2859a809f6862747d1cb` (`fix(media,learning): enforce immutable R2 publish, strict MP4 duration, and staged video replacement`)
  6. `0252d7a34c61020eba0be7f8fb74cc629c9f4f47` (`docs(reports): update Phase 09 report` — superseded)
  7. `06f87da22840ef5e551cb60b062799e9945947d3` (`fix(media): hold per-asset FOR UPDATE lock before R2 final publish and test concurrent completions`)
  8. `9c44891f17f43347f03d3dcd90855842d3139418` (`docs(reports): update Phase 09 report` — superseded)
  9. `df08ac5213c50737309ed19bb7f079365f80a486` (`fix(storage,media): enforce finite S3 timeouts and AbortSignal cancellation under FOR UPDATE lock`)
  10. `ed962d5f6af7c1f11d360ec2fd54e90561acf89b` (`docs(reports): update Phase 09 report` — superseded)
  11. `0922441e4758674c19f15a35e7ee51fe714daeaf` (`fix(r2): add destination-if-none-match guard and delayed-commit timeout regression`)
  12. `74ff346a797d81e2b753051b065410168672103d` (`docs(reports): record R2 destination-if-none-match guard` — superseded)
  13. `59449c613ecf90ee3bdfebf12049e22f02c5531e` (`fix(r2,learning): remove beta R2 header via per-attempt publish keys and fix 768px/quiz responsive QA`)
  14. `c5418e5ac603b4a4fee735a3145f4fad84bc8018` (`docs(reports): record provider-independent R2 keys and 5-viewport FR/AR responsive QA` — superseded)
  15. `e7b0a754cf45be0b7ee0913db1c4a55c642e9bb2` (`fix(r2,media): add abandoned R2 upload expiry policy, cron/worker cleanup, and bounded retries`)
  16. `008ab5f4ae3937a8cfd19f08dbba028ba6c5bac9` (`docs(reports): record R2 abandoned-upload expiry, cron/worker cleanup, and Phase 09 verification on e7b0a75` — superseded by runtime/lease budget fix)
- **Current Phase 09 Tested Implementation SHA:** `0d1b22e7aa7db59181e7f6685e2a773278284ac4` (`fix(r2,cron): enforce cleanup time/op budgets, claim-1 leases, and daily cron cadence accuracy`)
- **Report Commit:** Committed in a dedicated commit on `feat/r2-quiz-course-experience` immediately after `0d1b22e7aa7db59181e7f6685e2a773278284ac4` (the `HEAD` commit touching only this report).
- **Phase Boundary:** Stopped before Phase 10 for independent review. Preserved `main` and `redesign-v4` untouched. No deployment was performed.
- **Live Cloudflare R2 / Stream Staging Status:** **NOT RUN** (no live Cloudflare R2/Stream credentials configured in this environment).

---

## 1. Execution Budgets, Claim-1 Leases & Deployed Scheduling Topology (`0d1b22e`)

### 1.1 Production Execution Topology & Actual Cadence
- **Primary Deployed Scheduler (`vercel.json` -> `GET /api/cron/media-cleanup`):**
  - Configured in `vercel.json` at daily cadence **`"0 3 * * *"`** (`03:00 UTC` daily), running inside Vercel serverless `maxDuration = 60` (`60,000 ms`), gated with constant-time SHA-256 Bearer verification against `CRON_SECRET` (`401 UNAUTHORIZED` on missing/unset/mismatched credentials; sanitized numeric/boolean telemetry only).
  - **Cadence accuracy:** Under Vercel-only deployment, orphan detection, late-commit post-grace removal, and retry backlog draining occur at **daily (~24h) cadence**, **not** 5-minute intervals.
- **Optional External Worker (`scripts/worker.ts`, `npm run worker:outbox`):**
  - Not auto-deployed in Vercel's serverless runtime. When an operator separately provisions an external Node worker process running `npm run worker:outbox` alongside the web tier with `STORAGE_PROVIDER === 's3-compatible'`, the worker invokes the same budget-bounded `cleanupR2AbandonedAndStaleAssets` loop every `R2_CLEANUP_WATCHDOG_INTERVAL_MS` (`300,000 ms` default).

### 1.2 Explicit Runtime & Storage-Operation Budgets (`src/server/env.ts`, `src/server/storage/index.ts`, `src/server/media/cloudflare-stream.ts`)
- **`timeBudgetMs` (`R2_CLEANUP_TIME_BUDGET_MS`, default `45,000 ms`):**
  - `/api/cron/media-cleanup` enforces `Math.min(50_000, env.R2_CLEANUP_TIME_BUDGET_MS)` inside `maxDuration = 60` (preserving at least 10–15 seconds below Vercel's 60s hard termination).
  - `listPrivateObjectKeysByPrefixBounded` and `deletePrivateObject` accept `deadlineMs` (`startedAtMs + timeBudgetMs`) and clamp every per-request S3 `AbortController` timeout (`Math.min(requestTimeoutMs, remainingMs)`), ensuring timed-out storage calls abort cleanly before the route deadline.
- **`maxStorageOperations` (`R2_CLEANUP_MAX_OPS_PER_RUN`, default `40`):**
  - Caps total S3 `LIST` pages + `DELETE` requests executed across an invocation, preventing unbounded storage work per run.
  - When either `timeBudgetMs` or `maxStorageOperations` is reached, cleanup sets `budgetExhausted = true`, halts further claims immediately, leaves unfinished/truncated assets in `'RETRY'` (`storage_cleanup_next_retry_at = now` when no error occurred, or exponential backoff when S3 timed out/errored), and **never** marks unfinished/truncated work `'CLEANED'`.

### 1.3 Claim-1 `FOR UPDATE SKIP LOCKED` & Short Lease Recovery
- **Sequential single-asset claim (`LIMIT 1 FOR UPDATE SKIP LOCKED`):**
  - Replaces upfront 20-row batch claiming with sequential per-asset `LIMIT 1 FOR UPDATE SKIP LOCKED` transactions inside the loop (excluding `seenAssetIds` already touched in the current invocation so truncated assets do not starve remaining queued assets).
  - **Unstarted backlog safety:** Assets beyond the runtime/op budget are **never claimed** and receive **no** spurious 5-minute lease; they remain immediately due (`UPLOADING` / `PENDING` / due `RETRY`) for the next run.
  - **Database lock isolation:** The `FOR UPDATE` row lock is released in milliseconds before any S3 `LIST`/`DELETE` network call runs.
  - **Matched processing lease (`R2_CLEANUP_LEASE_MS`, default `120,000 ms` / 2 minutes, and `>= timeBudgetMs * 2`):** Covers the maximum single-asset execution lifetime of `/api/cron/media-cleanup` (`<= 50s`) and prevents concurrent cron/worker invocations from reclaiming an actively processed asset, while recovering crashed runs automatically once the 2-minute lease expires.
- **Daily-Cadence Late-Commit Grace Preservation:**
  - `R2_UPLOAD_EXPIRY_MS = 21,600,000 ms` (6 hours vs 5-minute presigned `PUT`) expires abandoned `UPLOADING` uploads to `'ERROR'` (`completeR2VideoUpload` -> `UPLOAD_EXPIRED` / HTTP `410`).
  - `R2_LATE_COMMIT_GRACE_MS = 1,800,000 ms` (30 minutes): if a cron or worker pass runs while `age < 30m`, cleanup sweeps existing objects and keeps `storageCleanupStatus = 'RETRY'` (never `'CLEANED'`). A delayed `CopyObject` arriving during the grace window is caught and deleted on the next daily `0 3 * * *` run (once `age >= 30m`) before transitioning to `'CLEANED'`, while always preserving `READY` assets' `playbackHlsUrl` and `lessons.videoUrl`.

---

## 2. Files Changed (`e7b0a75..0d1b22e` and Cumulative `88a27f23..0d1b22e`)

- **Modified/added in `0d1b22e` (`10` files):**
  - `.env.example`
  - `scripts/worker.ts`
  - `src/app/api/cron/media-cleanup/route.ts`
  - `src/server/env.ts`
  - `src/server/media/cloudflare-stream.ts`
  - `src/server/storage/index.ts`
  - `tests/e2e/r2-quiz-course-experience.spec.ts` (adds dual `requestAnimationFrame` paint settle after `setViewportSize` in viewport matrix)
  - `tests/integration/r2-abandoned-cleanup.test.ts` (adds concurrent cron/worker lease isolation, crashed-lease recovery, and DB advisory-lock cross-worker isolation)
  - `tests/integration/r2-cron-cleanup-budget.test.ts` (tests `/api/cron/media-cleanup` runtime budget under storage timeouts, daily `0 3 * * *` late-commit grace removal, and multi-day backlog draining)
  - `tests/security/cron-media-cleanup.test.ts` (asserts runtime budget/op/lease configuration and daily `"0 3 * * *"` schedule)
- **Cumulative Phase 09 code/test delta vs accepted Phase 08 report (`88a27f23..0d1b22e`, excluding `reports/`):** `37` files changed (`6467` insertions, `114` deletions).

---

## 3. Reproducible Verification Results (`0d1b22e` Implementation Tree)

| Check | Exact Command / Environment | Result & Exact Counts |
| --- | --- | --- |
| Diff hygiene | `git diff --check 11432707f8cf0d06805851ada60f381aa5584796` | PASS (exit `0`, clean) |
| Dependencies | `npm run deps:check` | PASS (`Dependency baseline is consistent.`) |
| Typecheck | `npm run typecheck` | PASS (`tsc --noEmit`, exit `0`) |
| Lint | `npm run lint` | PASS (`0` errors, `4` pre-existing unused-var warnings) |
| Unit & Security | `npm run test` (via `npm run check`, includes [cron-media-cleanup.test.ts](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/security/cron-media-cleanup.test.ts)) | PASS (`test:unit`: `408` passed across `7` suites, `0` failed, `0` skipped; `test:security`: `79` passed, `0` failed, `0` skipped) |
| Security Audit | `npm run security:audit` | PASS (`838` source files and `190` mutating routes) |
| Combined Check & Build | `npm run check` (`typecheck`, `lint`, `test:unit`, `test:security`, `security:audit`, `build`) | PASS (`408` unit, `79` security, `838` source files / `190` mutating routes, build `418/418` static pages including `/api/cron/media-cleanup`, standalone prepared, exit `0`) |
| Clean Migration (`0000` -> `0070`) | `CREATE DATABASE anei_p09_budget_iso_*` + `DATABASE_URL=$ISO_URL npm run db:migrate` | PASS (applied cleanly through `0070_r2_video_cleanup_state.sql`) |
| Focused R2 Cleanup + Pipeline (Disposable PG + MinIO) | Isolated migrated PG + disposable `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`--tmpfs /data:size=128m`, `TEST_S3_ENDPOINT=http://127.0.0.1:19031`): `./node_modules/.bin/tsx --conditions=react-server --test tests/integration/r2-abandoned-cleanup.test.ts tests/integration/r2-video-pipeline.test.ts` | PASS (`2` passed, `0` failed, `0` skipped, `32423.60ms`) |
| Focused R2 Cron Budget + Cleanup + Pipeline + Timeouts (Disposable PG + S3 Stubs) | Isolated migrated PG + stalling/paginated wire stubs: `./node_modules/.bin/tsx --conditions=react-server --test tests/integration/r2-abandoned-cleanup.test.ts tests/integration/r2-cron-cleanup-budget.test.ts tests/integration/r2-video-pipeline.test.ts tests/integration/r2-storage-timeouts.test.ts` | PASS (`4` passed, `0` failed, `0` skipped, `33067.98ms`) |
| Full Integration (Isolated Migrated PG) | `DATABASE_URL=$ISO_URL TEST_DATABASE_URL=$ISO_URL npm run test:integration` | PASS (`368` passed, `0` failed, `0` skipped, `130405.75ms`) |
| Full E2E (`chromium` & `mobile-chromium`) | `ANEI_E2E_JSON_DIR=/tmp/anei-p09-budget-e2e-json npm run test:e2e:full` | **`chromium` PASS** (`passed=104`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=104`, `durationMs=196745`); **`mobile-chromium` PASS** (`passed=104`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=104`, `durationMs=199235`) |
| Degraded Reporting E2E | `npm run test:e2e:reporting-degraded` | PASS (`1` passed in `9.7s`, `0` skipped) |
| Live Cloudflare R2 / Stream Staging | — | **NOT RUN** (no authorized Cloudflare R2/Stream staging credentials configured in this environment) |

*(Note: No source files changed between the isolated integration/E2E runs and the final post-commit `npm run deps:check && npm run check` verification on `0d1b22e`.)*

---

## 4. Remaining Limits

- **Live Cloudflare R2 / Cloudflare Stream Staging (`NOT RUN`):** Disposable Docker MinIO (`RELEASE.2025-09-07T16-13-09Z`) and stalling/paginated S3 wire stubs verify SigV4 presigned `PUT`, `CopySourceIfMatch`, bounded `ListObjectsV2`, `DeleteObject`, `FOR UPDATE SKIP LOCKED` claim-1 leases, `timeBudgetMs` / `maxStorageOperations` termination under storage timeouts, retry backoff, daily-cadence grace cleanup, and `HTTP 410 UPLOAD_EXPIRED`. They do **not** verify Cloudflare R2 edge latency, R2 bucket lifecycle rules, or Cloudflare Stream webhook execution (`ENABLE_CLOUDFLARE_STREAM=true`).
- **Scheduled Cleanup Cadence on Vercel-Only Deployment:** Without an external host running `npm run worker:outbox`, Vercel executes `/api/cron/media-cleanup` once daily (`0 3 * * *`, `<= 45s` soft work budget / `40` S3 operations per run inside `maxDuration = 60`), meaning abandoned objects and post-grace late commits clear on ~24h cycles and large multi-asset backlogs drain across consecutive daily runs.
- **Aggregate `FOR UPDATE` Completion Lock Window:** Upload completion (`completeR2VideoUpload`) holds `FOR UPDATE` across bounded `HEAD` / `Range GET` (`5s`) and `CopyObject` (`15s`) operations (~25–35s worst case per asset). Cleanup never holds `FOR UPDATE` across S3 network I/O.
