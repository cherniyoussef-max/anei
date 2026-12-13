# Phase 09 Report — R2 Publish Hardening, Full-Stack Budgeted Cleanup & Responsive QA

- **Branch:** `feat/r2-quiz-course-experience`
- **Accepted Phase 08 Baseline:**
  - Implementation SHA: `11432707f8cf0d06805851ada60f381aa5584796` (`test(integration): isolate full-e2e-runner regression in temporary fixture workspace without .next build`)
  - Report SHA: `88a27f2349cdb17cf46d7b1489b251e0be6270c0` (`docs(reports): record clean-checkout pre-build integration proof and Phase 08 verification`)
- **Audited Feature Branch History (`1143270` → `9761af5`):**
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
  16. `008ab5f4ae3937a8cfd19f08dbba028ba6c5bac9` (`docs(reports): record R2 abandoned-upload expiry, cron/worker cleanup, and Phase 09 verification on e7b0a75` — superseded)
  17. `0d1b22e7aa7db59181e7f6685e2a773278284ac4` (`fix(r2,cron): enforce cleanup time/op budgets, claim-1 leases, and daily cron cadence accuracy`)
  18. `9761af580b5d7944c59fc76b22a9e1b2705568fb` (`docs(reports): record R2 cleanup time/op budgets, claim-1 leases, and verification on 0d1b22e` — superseded by DB timeout & reserve fix)
- **Current Phase 09 Tested Implementation SHA:** `c9b507ca1256305593305886225aa33d80c85afc` (`fix(r2,db): bound cleanup PG transactions within runtime budget and reserve DB tail`)
- **Report Commit:** Committed in a dedicated commit on `feat/r2-quiz-course-experience` immediately after `c9b507ca1256305593305886225aa33d80c85afc` (the `HEAD` commit touching only this report).
- **Phase Boundary:** Stopped before Phase 10 for independent review. Preserved `main` and `redesign-v4` untouched. No deployment was performed.
- **Live Cloudflare R2 / Stream Staging Status:** **NOT RUN** (no live Cloudflare R2/Stream credentials configured in this environment).

---

## 1. End-to-End Cleanup Runtime Budget & PostgreSQL Cancellation (`c9b507c`)

### 1.1 Cleanup-Scoped PostgreSQL Query & Lock Deadlines (`src/server/db/index.ts`)
- Added cleanup-scoped [`withBoundedDbTransaction`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/db/index.ts#L50-L133) and [`DbBudgetTimeoutError`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/db/index.ts#L25-L35) while keeping `pool` and `db` behavior everywhere else untouched:
  - Enforces transaction-local PostgreSQL `statement_timeout` and `lock_timeout` via parameterized `set_config(..., true)` (no `sql.raw`), cleanly cancelling long-running PG statements (`SQLSTATE 57014`) and lock waits (`SQLSTATE 55P03`) inside PostgreSQL without polluting connections returned to `pool`.
  - Races pool checkout + transaction execution against a client timer bounded strictly to the remaining cleanup deadline; on timer expiry, evicts the stalled socket via `client.release(true)` so PostgreSQL aborts immediately and drops uncommitted row locks.

### 1.2 Reserved Persistence Tail Budget & Safe Failure Fallback (`src/server/media/cloudflare-stream.ts`, `src/server/env.ts`)
- Added `R2_CLEANUP_DB_RESERVE_MS` (default `5,000 ms`, bounded `50..15_000 ms` and clamped `<= 40%` of `timeBudgetMs`), separating `totalDeadlineMs = startedAtMs + timeBudgetMs` from `storageDeadlineMs = totalDeadlineMs - dbReserveMs`:
  - Storage operations stop at or before `storageDeadlineMs`, reserving `dbReserveMs` (`5s` inside the cron route's `45s` budget under `maxDuration = 60`) specifically to persist final `'RETRY'` / `'CLEANED'` state within `totalDeadlineMs`.
  - Both Claim (`LIMIT 1 FOR UPDATE SKIP LOCKED`) and Finalization `UPDATE` execute under `withBoundedDbTransaction`, bounded by `Math.min(dbReserveMs, remainingMs)`.
  - If Claim TX times out (`DbBudgetTimeoutError`), cleanup aborts the loop cleanly within budget (`budgetExhausted = true`, `dbTimeoutCount += 1`) with all row locks released and zero phantom leases created.
  - If Finalization TX fails or times out, cleanup **never** increments `cleanedCount` or marks `'CLEANED'`; it preserves the Claim TX `'RETRY'` lease (`leaseUntil = now + R2_CLEANUP_LEASE_MS`, default `120s`) so the asset recovers automatically once the lease expires.

### 1.3 Production Execution Topology & Preserved Invariants
- **Primary Deployed Scheduler:** Vercel daily cron (`vercel.json` -> `GET /api/cron/media-cleanup`, `"0 3 * * *"`, `maxDuration = 60`, `R2_CLEANUP_TIME_BUDGET_MS = 45000`, `R2_CLEANUP_DB_RESERVE_MS = 5000`, `R2_CLEANUP_MAX_OPS_PER_RUN = 40`), gated by constant-time SHA-256 `CRON_SECRET` Bearer auth (`401` on unset/missing/mismatched tokens). Under Vercel-only deployment, sweeps and post-grace deletions run on ~24h cycles (not 5-minute intervals).
- **Optional External Worker:** `scripts/worker.ts` (`npm run worker:outbox`) invokes the same budget-bounded cleanup function every `R2_CLEANUP_WATCHDOG_INTERVAL_MS` (`300_000 ms`) when `STORAGE_PROVIDER === 's3-compatible'`, when separately provisioned outside Vercel.
- **Preserved Invariants:** 6-hour upload expiry (`UPLOADING -> ERROR`), `completeR2VideoUpload` `UPLOAD_EXPIRED` (`410`), 30-minute late-commit grace protection before `'CLEANED'`, `READY` asset `playbackHlsUrl` & `lessons.videoUrl` preservation, bounded S3 listing/deletes, exponential retry backoff, and sanitized error recording.

---

## 2. Files Changed (`0d1b22e..c9b507c` and Cumulative `88a27f23..c9b507c`)

- **Modified in `c9b507c` (`8` files):**
  - `.env.example`
  - `scripts/worker.ts`
  - `src/app/api/cron/media-cleanup/route.ts`
  - `src/server/db/index.ts`
  - `src/server/env.ts`
  - `src/server/media/cloudflare-stream.ts`
  - `tests/integration/r2-cron-cleanup-budget.test.ts` (adds isolated PG trigger `pg_sleep` claim-stall test, real PG `FOR UPDATE` row-lock finalization-block test with `FOR UPDATE NOWAIT` lock-release verification & lease recovery, and expanded 12-cycle daily backlog test)
  - `tests/security/cron-media-cleanup.test.ts` (asserts `R2_CLEANUP_DB_RESERVE_MS`, `dbReserveMs`, and `dbTimeoutCount`)
- **Cumulative Phase 09 code/test delta vs accepted Phase 08 report (`88a27f23..c9b507c`, excluding `reports/`):** `38` files changed (`6842` insertions, `117` deletions).

---

## 3. Reproducible Verification Results (All Run Against Final `c9b507c` Tree)

| Check | Exact Command / Environment | Result & Exact Counts |
| --- | --- | --- |
| Diff hygiene | `git diff --check 11432707f8cf0d06805851ada60f381aa5584796` | PASS (exit `0`, clean) |
| Dependencies | `npm run deps:check` | PASS (`Dependency baseline is consistent.`) |
| Typecheck | `npm run typecheck` | PASS (`tsc --noEmit`, exit `0`) |
| Lint | `npm run lint` | PASS (`0` errors, `4` pre-existing unused-var warnings) |
| Unit & Security | `npm run test` (via `npm run check`, includes [cron-media-cleanup.test.ts](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/security/cron-media-cleanup.test.ts)) | PASS (`test:unit`: `408` passed across `7` suites, `0` failed, `0` skipped; `test:security`: `79` passed, `0` failed, `0` skipped) |
| Security Audit | `npm run security:audit` | PASS (`838` source files and `190` mutating routes) |
| Combined Check & Build | `npm run check` (`typecheck`, `lint`, `test:unit`, `test:security`, `security:audit`, `build`) | PASS (`408` unit, `79` security, `838` source files / `190` mutating routes, build `418/418` static pages including `/api/cron/media-cleanup`, standalone prepared, exit `0`) |
| Clean Migration (`0000` -> `0070`) | `CREATE DATABASE anei_p09_db_final_*` + `DATABASE_URL=$ISO_URL npm run db:migrate` | PASS (applied cleanly through `0070_r2_video_cleanup_state.sql`) |
| Focused R2 Cleanup + Pipeline (Disposable PG + MinIO) | Isolated migrated PG + disposable `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`--tmpfs /data:size=128m`, `TEST_S3_ENDPOINT=http://127.0.0.1:19034`): `./node_modules/.bin/tsx --conditions=react-server --test tests/integration/r2-abandoned-cleanup.test.ts tests/integration/r2-video-pipeline.test.ts` | PASS (`2` passed, `0` failed, `0` skipped, `32159.92ms`) |
| Focused R2 Cron Budget (PG + Storage Timeouts) + Cleanup + Pipeline + Timeouts (Disposable PG + S3 Stubs) | Isolated migrated PG + PG stall/lock blockers + wire S3 stubs: `./node_modules/.bin/tsx --conditions=react-server --test tests/integration/r2-abandoned-cleanup.test.ts tests/integration/r2-cron-cleanup-budget.test.ts tests/integration/r2-video-pipeline.test.ts tests/integration/r2-storage-timeouts.test.ts` | PASS (`4` passed, `0` failed, `0` skipped, `33897.98ms`) |
| Full Integration (Isolated Migrated PG) | `DATABASE_URL=$ISO_URL TEST_DATABASE_URL=$ISO_URL npm run test:integration` | PASS (`368` passed, `0` failed, `0` skipped, `130303.39ms`) |
| Full E2E (`chromium` & `mobile-chromium`) | `ANEI_E2E_JSON_DIR=/tmp/anei-p09-db-e2e-json npm run test:e2e:full` | **`chromium` PASS** (`passed=104`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=104`, `durationMs=198922`); **`mobile-chromium` PASS** (`passed=104`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=104`, `durationMs=206240`) |
| Degraded Reporting E2E | `npm run test:e2e:reporting-degraded` | PASS (`1` passed in `9.3s`, `0` skipped) |
| Live Cloudflare R2 / Stream Staging | — | **NOT RUN** (no authorized Cloudflare R2/Stream staging credentials configured in this environment) |

---

## 4. Remaining Limits

- **Live Cloudflare R2 / Cloudflare Stream Staging (`NOT RUN`):** Disposable Docker MinIO (`RELEASE.2025-09-07T16-13-09Z`) and isolated PG + wire S3 stubs verify SigV4 presigned `PUT`, `CopySourceIfMatch`, bounded `ListObjectsV2`, `DeleteObject`, PostgreSQL claim/finalization timeout & lock-wait cancellation, `dbReserveMs` persistence reservation, claim-1 leases, daily grace cleanup, and `HTTP 410 UPLOAD_EXPIRED`. They do **not** verify live Cloudflare R2 edge behavior, R2 lifecycle rules, or Cloudflare Stream webhooks (`ENABLE_CLOUDFLARE_STREAM=true`).
- **Scheduled Cleanup Cadence on Vercel-Only Deployment:** Without an external host running `npm run worker:outbox`, Vercel executes `/api/cron/media-cleanup` once daily (`0 3 * * *`, `<= 45s` total work budget with `5s` DB reserve and `<= 40` S3 operations inside `maxDuration = 60`), clearing abandoned objects and post-grace late commits on ~24h cycles and draining larger backlogs across consecutive daily runs.
- **Completion `FOR UPDATE` Lock Window (`completeR2VideoUpload`):** Upload completion holds `FOR UPDATE` across bounded `HEAD` / `Range GET` (`5s`) and `CopyObject` (`15s`) operations (~25–35s worst case per asset). Cleanup never holds `FOR UPDATE` across S3 network I/O and bounds every PG cleanup transaction inside `timeBudgetMs`.
