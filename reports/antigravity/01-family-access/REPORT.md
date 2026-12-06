# Phase 01 — Family Identity, Access, and Revocation Report

## 1. Summary and status

- **Status:** Complete & Verified (all Phase 01 acceptance criteria verified through `b7dc2fe132279b48b90d742d9e85ad83e9aa561c`; stopped before Phase 02; live external SMTP, production load, and backup-restore exercises remain `NOT RUN`).
- **Active branch:** `baseline_and_release_readiness` (worktree `/home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness`).
- **Protected & prior reference SHAs (untouched):**
  - `main`: `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`
  - `redesign-v4`: `3fb47774402219d2f667a665938286c81f4ab39e`
  - Phase 00 baseline report commit (`baseline_and_release_readiness`): `867fed478321c3748897762d3d9a97e59fc92f4d` (see [00-baseline/REPORT.md](../00-baseline/REPORT.md))
  - Earlier Phase 01 commits: `53786f7bd4c5fb7c110cb30c77c3b6e22927230d`, `06467cc8f2d7df08d297c464bde90ce7eaf40dce`, `2d1cff86fe453e153e23ee37065015aed01c6256` (prior report: `71ff69f697d345c15e23283f55ea490da85e3b43`)
- **Latest tested source SHA:** `b7dc2fe132279b48b90d742d9e85ad83e9aa561c`
- **Report commit:** Committed separately immediately after `b7dc2fe132279b48b90d742d9e85ad83e9aa561c` on `baseline_and_release_readiness`.
- **Test environment:**
  - Host: Linux, Node.js `v22.23.2`, PostgreSQL client `psql`, Docker `pgvector/pgvector:0.8.6-pg17` (`127.0.0.1:5432`), ephemeral isolated Docker `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`--tmpfs /data:rw,size=64m` on `127.0.0.1:9100`, bucket `anei-phase01-test`, torn down cleanly after E2E), local Mailpit (`127.0.0.1:1025`/`8025`), Chromium Playwright headless shell.
  - Note on host disk threshold during ephemeral MinIO E2E: host root `/` (`468G`, `3.7G` available) triggers MinIO's minimum free-drive threshold (`XMinioStorageFull`) on container overlay `/data`, so ephemeral MinIO ran cleanly with `--tmpfs /data:rw,size=64m` without touching shared `anei-minio`.
  - **Isolation:** Disposable database `anei_v4_baseline_test`, standalone server `PORT=3100`, and ephemeral MinIO port `9100` were used exclusively for verification and cleanly torn down afterward.

---

## 2. Architecture and fixes verified across Phase 01

### 2.1 Core Phase 01 guarantees (`3fb4777` -> `2d1cff8`)

- **Consent-gated linking:** Existing-account linking creates a `PENDING` `parent_student_link` (`PENDING_APPROVAL`) and a `72h` HMAC-hashed `parent_link_invitation` bound to `intended_approver_user_id === target.id`, grants `STUDENT` persona only on explicit learner approval, blocks retries on `REVOKED` links (`409 LINK_REVOKED`), and sends tokenless notification links (`href: "/dashboard/profil#family-access"`).
- **Fresh-fetch protected document delivery:** [`src/server/services/care-notes-documents.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/care-notes-documents.ts) and [`src/app/api/care/documents/[id]/download/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/care/documents/%5Bid%5D/download/route.ts) return `/api/care/documents/${id}/download?raw=1` (never direct S3 presigned URLs), authorize on every fetch via `getFreshSession()` + `canParentAccessStudent()`, stream bytes through [`getPrivateObjectBytes`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/storage/index.ts), and enforce `Cache-Control: private, no-store, no-cache, must-revalidate`.
- **Uniform pre-consent request history:** [`getParentNonActiveLinkStates`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/relationships.ts) (`mapInvitationToNonActiveItem`) yields identical pre-consent states, counts, shapes, and ordering for matched and unmatched emails across retry, cancellation, expiry, and relationship-type changes while keeping child identities hidden until approval.

### 2.2 Final hardening & lock-reconciliation fixes (`2d1cff8` -> `b7dc2fe`)

1. **Publicly identical unchanged retry across unmatched vs newly registered recipients (Requirement 1):**
   - **Defect resolved from `2d1cff8`:** When an unmatched target later registered and the parent retried with the same `relationshipType`, reconciling the opaque `PENDING` row returned `replayed: false` and refreshed `expiresAt`/`updatedAt`, creating an observable HTTP/DTO difference from an unmatched retry (`replayed: true`, original timestamps).
   - **Fix in `b7dc2fe`:** Inside [`requestExistingStudentLink`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/relationships.ts), unchanged reconciliation preserves `id`, `expiresAt`, `createdAt`, `updatedAt`, and `maskedTarget` untouched while binding `(parentStudentLinkId, studentUserId, intendedApproverUserId, tokenHash)` internally (`WHERE id = ... AND status = 'PENDING'`), dispatching `/dashboard/profil#family-access` internally, and returning `{ kind: "accepted_opaque", dispatched: true, replayed: true }`. Publicly, `POST /api/parent/children` returns the identical `202` `{ ok: true, status: "PENDING_VERIFICATION", replayed: true }` and `GET /api/parent/children` preserves identical `requestId`, `invitationId`, `expiresAt`, and `updatedAt` with zero early activation.
   - **Verified end to end:** Test #2 in [`tests/e2e/family-link-verification.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/family-link-verification.spec.ts) compares a still-unmatched control email alongside a late-signup email through real `POST /api/parent/children` and `GET /api/parent/children` requests before signup, after retry, and after approval, confirming identical `202` JSON bodies, identical `nonActiveLinks` items/timestamps before consent, `403` bystander rejection, and access activation exclusively on recipient `APPROVE`.

2. **Post-lock pending-state re-read and `status = 'PENDING'` write guards (Requirement 2):**
   - **Defect resolved from `2d1cff8`:** `requestExistingStudentLink` read `currentTargetPending` under `acquireFamilyRequestLock` *before* acquiring `acquireFamilyPairLock`, and conditional cleanups in `ACTIVE`/`REVOKED` branches updated `parentLinkInvitation` by `id` without `status = 'PENDING'` — allowing a concurrent `respondToParentLinkInvitation` (`APPROVE`) to commit between locks and have its `ACCEPTED` invitation overwritten to `CANCELLED`.
   - **Fix in `b7dc2fe`:** Added `readTargetPending()` inside `requestExistingStudentLink` and re-read both `existingLink` and `currentTargetPending` **after** `acquireFamilyPairLock(tx, parentUserId, target.id)`. Every pending-only mutation in `requestExistingStudentLink`, `respondToParentLinkInvitation`, and `cancelParentLinkInvitation` (and `parentStudentLink` pending updates) now enforces `AND status = 'PENDING'` in its `WHERE` clause.
   - **Verified deterministically:** [`tests/integration/family-link-lifecycle.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/family-link-lifecycle.test.ts) holds `pg_advisory_xact_lock('family-pair', ...)` while blocking an overlapping relationship-changed retry on the pair lock (`pg_locks` verified blocked), commits `ACCEPTED`/`ACTIVE` approval first, releases the lock, and verifies retry resolves to `{ kind: "already_active" }` with `parent_student_link.status = 'ACTIVE'` and `parent_link_invitation.status = 'ACCEPTED'`, backed by 6 parallel approve-vs-retry race trials.

---

## 3. Verification table (against `b7dc2fe132279b48b90d742d9e85ad83e9aa561c`)

| Acceptance Criterion / Gate | Status | Exact Command & Observed Output |
|---|---|---|
| Dependency baseline | **PASS** | `npm run deps:check` -> `Dependency baseline is consistent.` |
| TypeScript typecheck | **PASS** | `npm run typecheck` (`tsc --noEmit`) -> `0` errors. |
| ESLint | **PASS** | `npm run lint` (`eslint .`) -> `0` errors (`3` pre-existing unrelated warnings in `src/server/services/lesson-media.ts`, `tests/e2e/admin-console-redesign.spec.ts`, `tests/e2e/admin-sidebar-scroll-and-search.spec.ts`). |
| Unit tests | **PASS** | `npm run test:unit` (in `npm run check`) -> **`392/392` passed, `0` failed, `0` skipped** across `7` suites. |
| Security tests | **PASS** | `npm run test:security` (in `npm run check`) -> **`75/75` passed, `0` failed, `0` skipped**. |
| Security & route audit | **PASS** | `npm run security:audit` -> `Security audit passed across 833 source files and 189 mutating routes.` |
| Production build & standalone prep | **PASS** | `npm run build` -> Next.js `16.3.8` compiled cleanly, `418/418` static pages, standalone prepared cleanly. |
| Isolated DB migration (`0000`–`0062`) | **PASS** | `DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run db:migrate` -> clean forward application (`Database migrations are up to date.`; rollback/preservation/reapply verified previously on `0061`/`0062` schema). |
| Full integration suite | **PASS** | `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration` -> **`333/333` passed, `0` failed, `0` skipped** (`125.48s`; includes deterministic lock-interleaved approve-vs-retry regression, 6 parallel approve/retry trials, late-signup reconciliation, matched/unmatched history parity, concurrency, revocation, and second-guardian continuity suites). |
| Isolated MinIO & Real-HTTP Playwright E2E | **PASS** | Standalone `PORT=3100` + `anei_v4_baseline_test` + ephemeral `anei-phase01-minio` (`127.0.0.1:9100`, `--tmpfs /data:rw,size=64m`, bucket `anei-phase01-test`): `npx playwright test tests/e2e/family-link-verification.spec.ts --config=.../pw-isolated.config.mjs` -> **`2/2` passed (`15.2s`)** (Test 1 `12.5s`: isolated MinIO PDF bytes, post-revocation `403`, second-guardian byte continuity, FR/AR RTL viewports; Test 2 `1.8s`: real-HTTP unchanged-retry parity, unchanged `GET /api/parent/children` request ID/expiry/timestamps, late-signup recipient-only approval, and matched/unmatched history parity). |
| Live external SMTP / production load / backup-restore drills | **NOT RUN** | Requires authorized staging/production credentials and target infrastructure outside local sandbox (Mailpit and isolated Docker services used locally). |

---

## 4. Remaining limits & handoff

- **Remaining limits:** Live external email provider delivery, production/staging backup-restore drills, and production load testing remain `NOT RUN`. Legacy `EXISTING_ACCOUNT / LEGACY_UNREVIEWED` expansion awaits owner policy decision (non-synthetic historical `ACTIVE` links remain `ACTIVE` until reviewed/revoked). Host root `/` (`3.7G` free) required `--tmpfs /data:rw,size=64m` for ephemeral MinIO E2E.
- **Handoff for Codex review:**
  - Tested implementation SHA: `b7dc2fe132279b48b90d742d9e85ad83e9aa561c`
  - Report path: `reports/antigravity/01-family-access/REPORT.md`
  - Stopped before Phase 02.
