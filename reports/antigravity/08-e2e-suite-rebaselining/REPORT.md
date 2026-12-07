# Phase 08 — Full Default Playwright Suite Triage, Reproducible Runner & Auth Fixture Ownership

- **Branch:** `baseline_and_release_readiness` (`main` untouched; `redesign-v4` untouched)
- **Starting Phase 07 Accepted Implementation SHA:** `4632bc9e9e231267fbf44eeaba0d7e09cb6f9561`
- **Intermediate Phase 08 SHAs:** `dd47c1749a6ee934c5a78775abf4663731857be8` (report `3c22d65e5a99d60025faef4d89831d21d0b71da0`), `d00286400c04d5bc04f46d0c3e0454e3bf8d5139` (report `dfbf3f1ebadc97c0fc6ec552ec2f1b0f1685fde5`)
- **Final Tested Phase 08 Implementation SHA:** `8040fa34f7b0003f48283cab0a243c851edbf8c7`
- **Checked-In Runner Environments (`npm run test:e2e:full` -> `scripts/run-full-e2e.sh`):**
  - **Desktop (`chromium`):** Dedicated disposable PostgreSQL DB `anei_e2e_chromium_<ts>_<hex>` (migrated via `npm run db:migrate`, seeded via `npm run db:seed`, stamped with `_anei_e2e_run_ownership`), dedicated `redis:8-alpine` container (`--save "" --appendonly no`), dedicated `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data` bucket, fresh `tests/e2e/fixtures/contact-smtp.mjs` capture instance on a dynamic loopback port, and ephemeral `npm run start:local` instance.
  - **Mobile (`mobile-chromium`):** Independent disposable PostgreSQL DB `anei_e2e_mobile_chromium_<ts>_<hex>` (`_anei_e2e_run_ownership`), independent `redis:8-alpine` container, independent MinIO `--tmpfs` container, fresh `contact-smtp.mjs` capture instance, and ephemeral `npm run start:local` instance.
  - **Integration & Outage Environments:**
    - `npm run test:integration` ran against disposable `postgresql://anei:anei@127.0.0.1:5432/anei_p08_int_final_v2` (`env -u REDIS_URL`) and dropped it on exit.
    - `npm run test:e2e:reporting-degraded` ran via `scripts/run-admin-reporting-degraded-e2e.sh` against isolated `anei_p05_degraded_<ts>_<hex>` and dropped it on exit.

---

## 1. Reproducible Full E2E Runner, Fail-Fast Provisioning & Strict Ownership (`8040fa34f7b0003f48283cab0a243c851edbf8c7`)

1. **Checked-In Fail-Fast E2E Runner & Creation-Gated Cleanup ([`scripts/run-full-e2e.sh`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/scripts/run-full-e2e.sh), [`package.json`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/package.json#L33-L34)):**
   - Calls `run_project "$project"` directly under `set -euo pipefail` (never inside `if !` or `||`), ensuring every provisioning step (`CREATE DATABASE`, `npm run db:migrate`, `npm run db:seed`, `_anei_e2e_run_ownership`, `docker run` Redis, Redis `PING`, `docker run` MinIO, MinIO `/minio/health/live`, `CreateBucketCommand`, `contact-smtp.mjs` startup, and `start:local` `/api/health`) immediately aborts the project on failure and propagates nonzero status to CI.
   - Tracks `CREATED_DB=1` (`CREATED_DB_NAME`), `CREATED_REDIS=1` (`CREATED_REDIS_CONTAINER`), and `CREATED_MINIO=1` (`CREATED_MINIO_CONTAINER`) **strictly after** each resource creation succeeds (removing pre-creation `docker rm -f` calls), so cleanup tears down exclusively resources created by that run.
   - Unsets `DATABASE_URL` in Playwright's environment (`env -u DATABASE_URL`) and passes `TEST_DATABASE_URL`, `ANEI_E2E_DB_NAME`, `ANEI_E2E_RUN_ID`, and `ANEI_SPECIALIST_TEST_DATABASE_URL` scoped strictly to that project's disposable DB while keeping `admin-reporting-degraded.spec.ts` excluded via [`playwright.config.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/playwright.config.ts#L5-L28).

2. **Runner-Level Provisioning Failure Regression ([`tests/integration/full-e2e-runner.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/full-e2e-runner.test.ts)):**
   - **Forced `CREATE DATABASE` failure:** Runs `bash scripts/run-full-e2e.sh` against a temporary PostgreSQL `NOCREATEDB` role with a `pg.Client.prototype.query` spy and PATH shims for `npm`, `npx`, and `docker`; verifies `CREATE DATABASE` fails, the runner exits nonzero, **zero** `DROP DATABASE` statements follow, **zero** `npm run db:migrate` / `npm run db:seed` / `npx playwright` / `docker` invocations occur, and an unrelated `anei_e2e_guard_*` DB stays untouched.
   - **Post-creation `db:migrate` failure:** Verifies `scripts/run-full-e2e.sh --project chromium` aborts before seed, Docker, or Playwright, drops **only** the `anei_e2e_chromium_*` DB it created, preserves `anei_e2e_guard_*`, and exits nonzero.

3. **GitHub Actions CI Wiring ([`.github/workflows/ci.yml`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/.github/workflows/ci.yml#L92-L130)):**
   - Wired the `e2e` job to execute `npm run test:e2e:full` (desktop + mobile isolated runs) followed by `npm run test:e2e:reporting-degraded`.

4. **Strict Auth Fixture DB Ownership & Concurrency-Safe TSA Seed ([`isolated-auth.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L1-L260), [`isolated-auth-ownership.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/isolated-auth-ownership.test.ts#L1-L220), [`seed-autism-course.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/scripts/seed-autism-course.ts#L892-L923)):**
   - Removed the `DATABASE_URL` fallback from [`getTestDbUrl`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L9-L33) and enforced [`verifyIsolatedRunDatabaseOwnership`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L35-L70) before every insert or delete (`createIsolatedUser`, `cleanup()`, `assureCurrentTestSession`, `createIsolatedPasswordResetToken`), proven against unmarked and mismatched DBs in `isolated-auth-ownership.test.ts`.
   - Fixed [`seedAutismData`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/scripts/seed-autism-course.ts#L917-L921) to inspect `err.cause?.code` in addition to `err.code` so Drizzle-wrapped PostgreSQL `23503` FK errors from concurrent E2E transient user cleanups are safely ignored.

---

## 2. Exact Desktop & Mobile Counts + `103 -> 102` Scenario Accounting

### Baseline Probe (Before Phase 08 Re-baselining)
- **Desktop (`chromium`):** `60` passed, `31` failed, `12` skipped, `0` did not run
- **Mobile (`mobile-chromium`):** `55` passed, `36` failed, `12` skipped, `0` did not run

### Checked-In Runner Verification (`npm run test:e2e:full` on `8040fa34f7b0003f48283cab0a243c851edbf8c7`)
- **Discovery Check (`npx playwright test --list --project=chromium`):** `102 tests in 31 files` (`admin-reporting-degraded.spec.ts` excluded; only `admin-reporting-integrity.spec.ts` listed under `admin-reporting`).
- **Desktop (`chromium`):** `passed=102`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=102`, `durationMs=90250`
- **Mobile (`mobile-chromium`):** `passed=102`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=102`, `durationMs=106748`
- **Dedicated Outage Runner (`npm run test:e2e:reporting-degraded`):** `1` passed, `0` failed, `0` skipped (`10.4s`)

### Why Total Tests Changed From `103` to `102` Per Project
- [`tests/e2e/reset-password.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/reset-password.spec.ts) moved from **5** tests on `4632bc9` to **4** tests on `dd47c17` (`103 -> 102` per project).
- Legacy test #5 (`"FR: Successful password reset submission renders celebratory confirmation view"` for `.auth-success-state` -> `/fr/login?reset=1`) was consolidated into [`"FR: Reset Password form validates 15-char strength meter, match state, and persists reset"`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/reset-password.spec.ts#L34-L91), which verifies form submission to `/fr/connexion?reset=success`, PostgreSQL `password_reset_tokens.status = 'CONSUMED'`, and authentication with the updated password.

---

## 3. Non-E2E Verification Gates (Run After Final Code Edits)

- `npx tsx --conditions=react-server --test tests/integration/full-e2e-runner.test.ts` — **1 passed, 0 failed** (`773.31ms`)
- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`)
- `npm run verify` — **PASSED** (`Repository verification passed. 71 migrations found.`)
- `npm run check` — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED**
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors, `4` pre-existing warnings)
  - `npm run test:unit` — **401 passed, 0 failed** (`7` suites)
  - `npm run test:security` — **77 passed, 0 failed**
  - `npm run security:audit` — **PASSED** (`Security audit passed across 835 source files and 189 mutating routes.`)
  - `npm run build` — **PASSED** (`Standalone runtime prepared with public and .next/static assets.`)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` pre-existing `moderate` advisories in `hono`/`@hono/node-server`/`fast-uri`/`ip-address`)
- `env -u REDIS_URL DATABASE_URL=... TEST_DATABASE_URL=... npm run test:integration` — **363 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`128047.57ms`, disposable DB dropped cleanly; **0** leftover `anei_e2e_*` / `anei_p08_*` / `anei_p05_degraded_*` / `anei_restore_drill_*` databases and **0** leftover `anei-e2e-*` Docker containers verified).

---

## 4. Remaining Limits (Stopped Before Phase 09)

- **Default E2E Blockers:** None (`0` failures and `0` skips across both `chromium` and `mobile-chromium` in `npm run test:e2e:full`).
- **External / Unverified Locally:** Interactive Google OAuth consent, live Flouci merchant webhooks, Cloudflare Stream uploads, Meta WhatsApp Cloud API, OpenAI API, `k6` load execution, and executing `.github/workflows/ci.yml` on GitHub Actions runners.
