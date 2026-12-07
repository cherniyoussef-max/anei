# Phase 08 — Full Default Playwright Suite Triage, Reproducible Runner & Auth Fixture Ownership

- **Branch:** `baseline_and_release_readiness` (`main` untouched; `redesign-v4` untouched)
- **Starting Phase 07 Accepted Implementation SHA:** `4632bc9e9e231267fbf44eeaba0d7e09cb6f9561`
- **Previous Phase 08 Re-baselining SHA:** `dd47c1749a6ee934c5a78775abf4663731857be8` (previous report commit: `3c22d65e5a99d60025faef4d89831d21d0b71da0`)
- **Final Tested Phase 08 Implementation SHA:** `d00286400c04d5bc04f46d0c3e0454e3bf8d5139`
- **Checked-In Runner Environments (`npm run test:e2e:full` -> `scripts/run-full-e2e.sh`):**
  - **Desktop (`chromium`):** Dedicated disposable PostgreSQL DB `anei_e2e_chromium_<ts>_<hex>` (migrated via `npm run db:migrate`, seeded via `npm run db:seed`, stamped with `_anei_e2e_run_ownership`), dedicated `redis:8-alpine` container (`--save "" --appendonly no`), dedicated `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data` bucket, fresh `tests/e2e/fixtures/contact-smtp.mjs` capture instance on a dynamic loopback port, and ephemeral `npm run start:local` instance.
  - **Mobile (`mobile-chromium`):** Independent disposable PostgreSQL DB `anei_e2e_mobile_chromium_<ts>_<hex>` (`_anei_e2e_run_ownership`), independent `redis:8-alpine` container, independent MinIO `--tmpfs` container, fresh `contact-smtp.mjs` capture instance, and ephemeral `npm run start:local` instance.
  - **Integration & Outage Environments:**
    - `npm run test:integration` ran against disposable `postgresql://anei:anei@127.0.0.1:5432/anei_p08_int_final` (`env -u REDIS_URL`) and dropped it on exit.
    - `npm run test:e2e:reporting-degraded` ran via `scripts/run-admin-reporting-degraded-e2e.sh` against isolated `anei_p05_degraded_<ts>_<hex>` and dropped it on exit.

---

## 1. Reproducible Full E2E Runner, CI Wiring & Writable Fixture Ownership (`d00286400c04d5bc04f46d0c3e0454e3bf8d5139`)

1. **Checked-In Reproducible Full E2E Runner ([`scripts/run-full-e2e.sh`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/scripts/run-full-e2e.sh), [`package.json`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/package.json#L33-L34)):**
   - Added `npm run test:e2e:full` (`bash scripts/run-full-e2e.sh`) and parameterized SMTP capture port selection in [`contact-smtp.mjs`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/contact-smtp.mjs#L43-L44).
   - Updated [`playwright.config.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/playwright.config.ts#L20-L28) to respect `PLAYWRIGHT_SKIP_WEBSERVER=1` so the checked-in runner (locally and in CI) owns per-project server lifecycle cleanly while keeping `admin-reporting-degraded.spec.ts` excluded via `testIgnore`.
   - Unsets `DATABASE_URL` in the Playwright process environment (`env -u DATABASE_URL`) and passes `TEST_DATABASE_URL`, `ANEI_E2E_DB_NAME`, `ANEI_E2E_RUN_ID`, and `ANEI_SPECIALIST_TEST_DATABASE_URL` pointing strictly to that project's disposable database.

2. **GitHub Actions CI Wiring ([`.github/workflows/ci.yml`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/.github/workflows/ci.yml#L92-L130)):**
   - Replaced the single-DB manual server invocation in the `e2e` job with `npm run test:e2e:full` (running desktop `chromium` and mobile `mobile-chromium` in isolated disposable stacks) followed by `npm run test:e2e:reporting-degraded`.

3. **Strict Auth Fixture DB Ownership & Unmarked-DB Rejection ([`isolated-auth.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L1-L241), [`isolated-auth-ownership.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/isolated-auth-ownership.test.ts#L1-L220)):**
   - Removed the `DATABASE_URL` fallback from [`getTestDbUrl`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L9-L33): requires `TEST_DATABASE_URL` on a loopback host matching `DISPOSABLE_E2E_DB_PATTERN` (`/^anei_e2e_[a-z0-9_]+$/`) plus matching `ANEI_E2E_DB_NAME` and `ANEI_E2E_RUN_ID`.
   - Added [`verifyIsolatedRunDatabaseOwnership`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L35-L70) validating `current_database()` and single-row `(run_id, database_name)` match in `_anei_e2e_run_ownership`, invoked before any write or delete in [`createIsolatedUser`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L88-L202), its `cleanup()` callback, [`assureCurrentTestSession`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L204-L223), and [`createIsolatedPasswordResetToken`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L244-L260).
   - Demonstrated rejection before any write or cleanup in [`tests/integration/isolated-auth-ownership.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/isolated-auth-ownership.test.ts#L136-L212):
     - Unset `TEST_DATABASE_URL` with `DATABASE_URL` set -> `getTestDbUrl`, `createIsolatedUser`, `assureCurrentTestSession`, and `createIsolatedPasswordResetToken` reject immediately without writing to `DATABASE_URL`.
     - Unmarked DB (`_anei_e2e_run_ownership` absent) and mismatched `ANEI_E2E_RUN_ID` -> rejected before any insert into `"user"`, `account`, `auth_session_assurance`, or `password_reset_tokens` (row counts unchanged) and `cleanup()` rejected before any delete.
     - Verified run-owned DB -> isolated user creation, reset token insertion, and cleanup succeed cleanly.

---

## 2. Exact Desktop & Mobile Counts + `103 -> 102` Scenario Accounting

### Baseline Probe (Before Phase 08 Re-baselining)
- **Desktop (`chromium`):** `60` passed, `31` failed, `12` skipped, `0` did not run
- **Mobile (`mobile-chromium`):** `55` passed, `36` failed, `12` skipped, `0` did not run

### Checked-In Runner Verification (`npm run test:e2e:full` on `d00286400c04d5bc04f46d0c3e0454e3bf8d5139`)
- **Discovery Check (`npx playwright test --list --project=chromium`):** `102 tests in 31 files` (`admin-reporting-degraded.spec.ts` excluded; only `admin-reporting-integrity.spec.ts` listed under `admin-reporting`).
- **Desktop (`chromium`):** `passed=102`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=102`, `durationMs=84412`
- **Mobile (`mobile-chromium`):** `passed=102`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=102`, `durationMs=106884`
- **Dedicated Outage Runner (`npm run test:e2e:reporting-degraded`):** `1` passed, `0` failed, `0` skipped (`10.0s`)

### Why Total Tests Changed From `103` to `102` Per Project
- Diffing test declarations across `tests/e2e/*.spec.ts` between `4632bc9` and `dd47c17` shows a single spec count change: [`tests/e2e/reset-password.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/reset-password.spec.ts) changed from **5** tests to **4** tests (`103 -> 102` per project).
- Specifically, on `4632bc9`, test #5 (`"FR: Successful password reset submission renders celebratory confirmation view"`) tested submitting the reset form and reaching the legacy `.auth-success-state` / `/fr/login?reset=1` redirect.
- In `dd47c17`, the `ResetPasswordWizard` component redirects directly on reset to `/fr/connexion?reset=success`, and that submission + persistence scenario was consolidated into test #3 ([`"FR: Reset Password form validates 15-char strength meter, match state, and persists reset"`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/reset-password.spec.ts#L34-L91)), which verifies the 15-char strength meter, mismatch/match validation, form submission, `/fr/connexion?reset=success` navigation, PostgreSQL `password_reset_tokens.status = 'CONSUMED'`, and subsequent sign-in with the new password.

---

## 3. Non-E2E Verification Gates (Run After Final Code Edits)

- `npx tsx --conditions=react-server --test tests/integration/isolated-auth-ownership.test.ts` — **1 passed, 0 failed** (`4075.74ms`)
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
- `env -u REDIS_URL DATABASE_URL=... TEST_DATABASE_URL=... npm run test:integration` — **362 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`127459.16ms`, disposable DB dropped cleanly; **0** leftover `anei_e2e_*` / `anei_p08_*` / `anei_p05_degraded_*` / `anei_restore_drill_*` databases and **0** leftover `anei-e2e-*` Docker containers verified).

---

## 4. Remaining Limits (Stopped Before Phase 09)

- **Default E2E Blockers:** None (`0` failures and `0` skips across both `chromium` and `mobile-chromium` in `npm run test:e2e:full`).
- **Local-vs-External Limits:** Interactive Google OAuth consent, live Flouci merchant webhooks, Cloudflare Stream uploads, Meta WhatsApp Cloud API, OpenAI API, `k6` execution, and executing the updated `.github/workflows/ci.yml` on GitHub Actions runners were not triggered locally (GitHub Actions workflow execution requires a remote PR/push run).
