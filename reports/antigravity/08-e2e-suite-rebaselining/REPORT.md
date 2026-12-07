# Phase 08 — Full Default Playwright Suite Triage, Reproducible Runner & Auth Fixture Ownership

- **Branch:** `baseline_and_release_readiness` (`main` untouched; `redesign-v4` untouched)
- **Starting Phase 07 Accepted Implementation SHA:** `4632bc9e9e231267fbf44eeaba0d7e09cb6f9561`
- **Intermediate Phase 08 SHAs:** `dd47c1749a6ee934c5a78775abf4663731857be8` (report `3c22d65e5a99d60025faef4d89831d21d0b71da0`), `d00286400c04d5bc04f46d0c3e0454e3bf8d5139` (report `dfbf3f1ebadc97c0fc6ec552ec2f1b0f1685fde5`), `8040fa34f7b0003f48283cab0a243c851edbf8c7` (report `dcbc842fa7633f60dc435f19f1416f6d5695c2d0`)
- **Final Tested Phase 08 Implementation SHA:** `11432707f8cf0d06805851ada60f381aa5584796`
- **Checked-In Runner Environments (`npm run test:e2e:full` -> `scripts/run-full-e2e.sh`):**
  - **Desktop (`chromium`):** Dedicated disposable PostgreSQL DB `anei_e2e_chromium_<ts>_<hex>` (migrated via `npm run db:migrate`, seeded via `npm run db:seed`, stamped with `_anei_e2e_run_ownership`), dedicated `redis:8-alpine` container (`--save "" --appendonly no`), dedicated `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data` bucket, fresh `tests/e2e/fixtures/contact-smtp.mjs` capture instance on a dynamic loopback port, and ephemeral `npm run start:local` instance.
  - **Mobile (`mobile-chromium`):** Independent disposable PostgreSQL DB `anei_e2e_mobile_chromium_<ts>_<hex>` (`_anei_e2e_run_ownership`), independent `redis:8-alpine` container, independent MinIO `--tmpfs` container, fresh `contact-smtp.mjs` capture instance, and ephemeral `npm run start:local` instance.
  - **Clean-Checkout Pre-Build Integration Environment:** Removed `.next` (`rm -rf .next`) before running `npm run test:integration` against disposable `postgresql://anei:anei@127.0.0.1:5432/anei_p08_clean_ci_order` (`env -u REDIS_URL`), matching `.github/workflows/ci.yml` (`test:integration` before `npm run build`).
  - **Outage Environment:** `npm run test:e2e:reporting-degraded` ran via `scripts/run-admin-reporting-degraded-e2e.sh` against isolated `anei_p05_degraded_<ts>_<hex>` and dropped it on exit.

---

## 1. Clean-Checkout Runner Isolation, Fail-Fast Provisioning & Auth Ownership (`11432707f8cf0d06805851ada60f381aa5584796`)

1. **Self-Contained Clean-Checkout Runner Regression ([`tests/integration/full-e2e-runner.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/full-e2e-runner.test.ts)):**
   - Verified with `.next` completely removed (`rm -rf .next`) prior to `npm run build`:
     - **Build guard preserved:** Running `scripts/run-full-e2e.sh` inside `emptyWorkspace` without `.next/standalone/server.js` fails nonzero (`"Standalone build not found"`) with zero SQL queries or shim commands executed.
     - **Temporary fixture workspace:** Creates `fixtureWorkspace/.next/standalone/server.js` (test-only placeholder) and symlinks `node_modules` so `scripts/run-full-e2e.sh` executes unaltered in `cwd: fixtureWorkspace` without weakening the real runner's `.next/standalone/server.js` check.
     - **Forced `CREATE DATABASE` failure:** Uses a temporary PostgreSQL `NOCREATEDB` role with a `pg.Client.prototype.query` spy and PATH shims for `npm`, `npx`, and `docker`; confirms nonzero exit, zero `DROP DATABASE` statements, zero `db:migrate`/`db:seed`/`playwright`/`docker` invocations, and preservation of an unrelated `anei_e2e_guard_*` DB.
     - **Post-creation `db:migrate` failure:** Confirms abort before seed, Docker, or Playwright, drop of **only** that run's `anei_e2e_chromium_*` DB, preservation of `anei_e2e_guard_*`, and nonzero exit.

2. **Checked-In Fail-Fast E2E Runner & Strict Auth Ownership ([`scripts/run-full-e2e.sh`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/scripts/run-full-e2e.sh), [`isolated-auth.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L1-L260), [`isolated-auth-ownership.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/isolated-auth-ownership.test.ts#L1-L220), [`.github/workflows/ci.yml`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/.github/workflows/ci.yml#L92-L130)):**
   - Calls `run_project "$project"` directly under `set -euo pipefail`, tracks DB/Redis/MinIO ownership strictly after creation succeeds, unsets `DATABASE_URL` for Playwright, and wires CI `e2e` to `npm run test:e2e:full` + `npm run test:e2e:reporting-degraded`.
   - [`isolated-auth.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/fixtures/isolated-auth.ts#L9-L70) disables `DATABASE_URL` fallback and verifies `_anei_e2e_run_ownership` before any insert or delete (`isolated-auth-ownership.test.ts` verified alongside `full-e2e-runner.test.ts` with no `.next` build).

---

## 2. Verification Results (CI Execution Order on `11432707f8cf0d06805851ada60f381aa5584796`)

### A. Pre-Build Verification (`rm -rf .next`, No `.next` Build Present)
- `npx tsx --conditions=react-server --test tests/integration/full-e2e-runner.test.ts tests/integration/isolated-auth-ownership.test.ts` — **2 passed, 0 failed** (`3573.07ms`: `full-e2e-runner.test.ts` `2932.10ms`, `isolated-auth-ownership.test.ts` `3416.40ms`)
- `env -u REDIS_URL DATABASE_URL=... TEST_DATABASE_URL=... npm run test:integration` — **363 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`127496.22ms`, disposable DB dropped cleanly)

### B. Static, Unit, Security, Audit & Build Gates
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

### C. Post-Build Full Default Playwright & Isolated Outage Verification (`11432707f8cf0d06805851ada60f381aa5584796`)
- **Baseline Probe (Before Phase 08):** Desktop `60` passed, `31` failed, `12` skipped, `0` did not run; Mobile `55` passed, `36` failed, `12` skipped, `0` did not run.
- **`103 -> 102` Scenario Accounting:** [`tests/e2e/reset-password.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/reset-password.spec.ts#L34-L91) consolidated legacy test #5 (`"FR: Successful password reset submission renders celebratory confirmation view"`) into `"FR: Reset Password form validates 15-char strength meter, match state, and persists reset"` (`/fr/connexion?reset=success` + DB `CONSUMED` check + login).
- **`npm run test:e2e:full`:**
  - **Desktop (`chromium`):** `passed=102`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=102`, `durationMs=88208`
  - **Mobile (`mobile-chromium`):** `passed=102`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=102`, `durationMs=102526`
- **`npm run test:e2e:reporting-degraded`:** `1` passed, `0` failed, `0` skipped (`9.4s`)
- **Cleanup Verified:** **0** leftover `anei_e2e_*` / `anei_p08_*` / `anei_p05_degraded_*` / `anei_restore_drill_*` databases and **0** leftover `anei-e2e-*` Docker containers.

---

## 3. Remaining Limits (Stopped Before Phase 09)

- **Default E2E Blockers:** None (`0` failures and `0` skips across both `chromium` and `mobile-chromium` in `npm run test:e2e:full`).
- **External / Unverified Locally:** Interactive Google OAuth consent, live Flouci merchant webhooks, Cloudflare Stream uploads, Meta WhatsApp Cloud API, OpenAI API, `k6` load execution, and executing `.github/workflows/ci.yml` on GitHub Actions runners.
