# Phase 01 — Family Identity, Access, and Revocation Report

## 1. Summary and status

- **Status:** Corrected & Verified (all Phase 01 acceptance criteria verified through `2d1cff86fe453e153e23ee37065015aed01c6256`; stopped before Phase 02; live external SMTP, production load, and backup-restore exercises remain `NOT RUN`).
- **Active branch:** `baseline_and_release_readiness` (worktree `/home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness`).
- **Protected & prior reference SHAs (untouched):**
  - `main`: `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`
  - `redesign-v4`: `3fb47774402219d2f667a665938286c81f4ab39e`
  - Phase 00 baseline report commit (`baseline_and_release_readiness`): `867fed478321c3748897762d3d9a97e59fc92f4d` (see [00-baseline/REPORT.md](../00-baseline/REPORT.md))
  - Earlier Phase 01 commits: `53786f7bd4c5fb7c110cb30c77c3b6e22927230d`, `06467cc8f2d7df08d297c464bde90ce7eaf40dce` (prior report: `0a7939b3410ee763a23c23f919472ce2cc3522f4`)
- **Latest tested source SHA:** `2d1cff86fe453e153e23ee37065015aed01c6256`
- **Report commit:** Committed separately immediately after `2d1cff86fe453e153e23ee37065015aed01c6256` on `baseline_and_release_readiness`.
- **Test environment:**
  - Host: Linux, Node.js `v22.23.2`, PostgreSQL client `psql`, Docker `pgvector/pgvector:0.8.6-pg17` (`127.0.0.1:5432`), ephemeral isolated Docker `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`--tmpfs /data:rw,size=64m` on `127.0.0.1:9100`, bucket `anei-phase01-test`, removed after E2E), local Mailpit (`127.0.0.1:1025`/`8025`), Chromium Playwright headless shell.
  - Note on host disk threshold during ephemeral MinIO E2E: host root `/` (`468G`, `3.7G` available) triggers MinIO's minimum free-drive threshold (`XMinioStorageFull`) on container overlay `/data`, so the ephemeral E2E MinIO instance ran cleanly with `--tmpfs /data:rw,size=64m` and zero shared storage impact.
  - **Isolation:** Disposable database `anei_v4_baseline_test`, standalone server `PORT=3100`, and ephemeral MinIO port `9100` were used exclusively for verification and cleanly torn down afterward.

---

## 2. Architecture and fixes verified across Phase 01

### 2.1 Initial hardening & Codex batch 1 (`3fb4777` -> `53786f7` -> `06467cc`)

- **Verified approval lifecycle:** Existing-account linking creates a `PENDING` `parent_student_link` (`PENDING_APPROVAL`) and a `72h` HMAC-hashed `parent_link_invitation` bound to `intended_approver_user_id === target.id`, grants `STUDENT` persona only upon student approval, blocks retries on `REVOKED` links (`409 LINK_REVOKED`), and drops `?familyToken=` from persisted notifications (`href: "/dashboard/profil#family-access"`).
- **Fresh-fetch protected document delivery:** [`src/server/services/care-notes-documents.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/care-notes-documents.ts) and [`src/app/api/care/documents/[id]/download/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/care/documents/%5Bid%5D/download/route.ts) return internal `/api/care/documents/${id}/download?raw=1` (never direct S3 presigned URLs), re-check `getFreshSession()` and `canParentAccessStudent()` on every fetch, stream bytes through [`getPrivateObjectBytes`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/storage/index.ts), and enforce `Cache-Control: private, no-store, no-cache, must-revalidate`.
- **Advisory lock concurrency serialization:** `acquireFamilyRequestLock` + `acquireFamilyPairLock` serialize duplicate requests, approval/cancellation/revocation, and `sendCareMessage` inside `db.transaction` ([`src/server/services/care-messaging.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/care-messaging.ts)).

### 2.2 Final Phase 01 fixes (`06467cc` -> `2d1cff8`)

1. **Pending request reconciliation on recipient signup + retry (Requirement 1):**
   - **Defect resolved from `06467cc`:** When an unmatched target later registered an eligible account and the parent retried, `requestExistingStudentLink` skipped looking up the existing opaque `PENDING` row under `acquireFamilyRequestLock` and attempted to insert a second `PENDING` invitation with the same `(parent_user_id, target_email_hash)`, colliding with `parent_link_invitation_parent_target_pending_unique` (or leaving an unbound request).
   - **Fix in `2d1cff8`:** Inside [`requestExistingStudentLink`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/relationships.ts), right after acquiring `acquireFamilyRequestLock(tx, parentUserId, targetEmailHash)`, we load any active `PENDING` invitation matching `(parentUserId, targetEmailHash)` before deciding target disposition:
     - When an eligible recipient now exists, `acquireFamilyPairLock` is acquired, a `PENDING` `parent_student_link` (`linkOrigin: "EXISTING_ACCOUNT"`, `verificationStatus: "PENDING_APPROVAL"`) is ensured (never `"ACTIVE"`, and never granting `STUDENT` persona prior to consent), and historical non-pending opaque attempts for that target hash are bound to `linkId`.
     - If an unexpired opaque `PENDING` row matches the retried `relationshipType`, it is reconciled in place (`parentStudentLinkId`, `studentUserId`, `intendedApproverUserId`, refreshed token hash & `72h` expiry) and dispatches the `/dashboard/profil#family-access` notification cleanly, leaving **one current `PENDING` request** approvable solely by the intended recipient.
     - If the retry changes `relationshipType` or follows expiry, the old invitation transitions deterministically to `CANCELLED` or `EXPIRED` and one new `PENDING` invitation bound to `target.id` is inserted (`+1ms` monotonic ordering).

2. **Consistent matched vs unmatched parent-visible request history (Requirement 2):**
   - **Defect resolved from `06467cc`:** `getParentNonActiveLinkStates` previously emitted every row in `parent_link_invitation` for unmatched emails (preserving `CANCELLED`/`EXPIRED` history alongside new requests) while keeping only `latestInviteByLink` for matched targets (hiding prior attempts on retry/relationship change).
   - **Fix in `2d1cff8`:** [`getParentNonActiveLinkStates`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/relationships.ts) now maps all non-accepted invitations on non-`ACTIVE`, non-`REVOKED` links through the single shared `mapInvitationToNonActiveItem` helper (`PENDING_VERIFICATION`, `EXPIRED`, `DECLINED`, `CANCELLED`), emitting one consolidated `"REVOKED"` item for revoked links (suppressing superseded link invitations) and excluding `ACTIVE` links completely. Matched and unmatched addresses now produce identical pre-consent history sequences across retry, cancellation, expiry, and relationship-type changes while keeping all child names, emails, and IDs hidden until approval.

3. **Isolated integration & normal API E2E coverage (Requirement 3):**
   - Added [`tests/integration/family-link-lifecycle.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/family-link-lifecycle.test.ts) tests covering:
     - `request -> recipient signup -> retry -> approval` (both same-relationship and changed-relationship retries, verifying `PENDING` state, zero early activation, single pending row, bystander `forbidden`, recipient approval, and cleanup of `nonActiveLinks` into `activeLinks`).
     - Matched vs unmatched parent-visible history equality across all 7 transitions (initial request, unexpired retry replay, `FATHER -> MOTHER` change, cancellation, post-cancel retry, expiry, post-expiry retry).
   - Updated [`tests/unit/family-link-invitations.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/unit/family-link-invitations.test.ts) (`mapInvitationToNonActiveItem` & `reconciledFromOpaque` contracts) and added a dedicated second real-HTTP test in [`tests/e2e/family-link-verification.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/family-link-verification.spec.ts) verifying the normal `POST /api/parent/children`, `GET /api/parent/children`, `POST /api/parent/children/invitations/[id]/cancel`, and `POST /api/account/parent-links/invitations/[id]/respond` HTTP flow end to end.

---

## 3. Disposable database migration, rollback, and preservation record

No schema/migration SQL files changed after commit `06467cc` (`0061_family_link_invitations.sql` & `0062_family_link_opaque_requests.sql` unchanged). Both migrations applied cleanly on disposable `anei_v4_baseline_test` for commit `2d1cff8`. The full `0062`/`0061` rollback -> pre-`0061` synthetic 5-row seed -> forward backfill preservation (`LEGACY_UNREVIEWED` kept `ACTIVE`) -> partial `0062` rollback (`DELETE 1` unmatched opaque row while matched row & all `parent_student_link` rows stayed intact) -> `0062` reapply drill passed cleanly under `06467cc`.

- **What happens to Phase 01 data during rollback:**
  - `drizzle/rollbacks/0062_family_link_opaque_requests.down.sql`: deletes unmatched opaque `parent_link_invitation` rows (`parent_student_link_id IS NULL`), drops `target_email_hash` and `parent_link_invitation_parent_target_pending_unique`, and restores `NOT NULL` on target columns; matched invitations and all `parent_student_link` rows remain intact.
  - `drizzle/rollbacks/0061_family_link_invitations.down.sql`: drops `parent_link_invitation` and the Phase 01 columns on `parent_student_link` (`link_origin`, `verification_status`, `verified_at/by`, `revoked_at/by`) while preserving all `parent_student_link` rows and their existing `status`.
- **Owner decision needed before expanding legacy link handling:** decide whether legacy non-`@famille.anei.local` self-created `ACTIVE` links (`EXISTING_ACCOUNT / LEGACY_UNREVIEWED`) stay silently active unless revoked, receive a non-blocking re-confirmation banner, or enter an admin-assisted / time-boxed re-verification workflow.

---

## 4. Verification table (against `2d1cff86fe453e153e23ee37065015aed01c6256`)

| Acceptance Criterion / Gate | Status | Exact Command & Observed Output |
|---|---|---|
| Dependency baseline | **PASS** | `npm run deps:check` -> `Dependency baseline is consistent.` |
| TypeScript typecheck | **PASS** | `npm run typecheck` (`tsc --noEmit`) -> `0` errors. |
| ESLint | **PASS** | `npm run lint` (`eslint .`) -> `0` errors (`3` pre-existing unrelated warnings in `src/server/services/lesson-media.ts`, `tests/e2e/admin-console-redesign.spec.ts`, `tests/e2e/admin-sidebar-scroll-and-search.spec.ts`). |
| Unit tests | **PASS** | `npm run test:unit` (in `npm run check`) -> **`392/392` passed, `0` failed, `0` skipped** across `7` suites. |
| Security tests | **PASS** | `npm run test:security` (in `npm run check`) -> **`75/75` passed, `0` failed, `0` skipped**. |
| Security & route audit | **PASS** | `npm run security:audit` -> `Security audit passed across 833 source files and 189 mutating routes.` |
| Production build & standalone prep | **PASS** | `npm run build` -> compiled cleanly, `418/418` static pages, standalone prepared cleanly. |
| Isolated DB migration (`0000`–`0062`) | **PASS** | `DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run db:migrate` -> clean forward application (`Database migrations are up to date.`). |
| Full integration suite | **PASS** | `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration` -> **`332/332` passed, `0` failed, `0` skipped** (`125.38s`; includes concurrency suites, document-revocation/second-guardian checks, signup-retry reconciliation, and matched/unmatched history parity). |
| Isolated MinIO & Real-HTTP Playwright E2E | **PASS** | Standalone `PORT=3100` + `anei_v4_baseline_test` + ephemeral `anei-phase01-minio` (`127.0.0.1:9100`, `--tmpfs /data:rw,size=64m`, bucket `anei-phase01-test`): `npx playwright test tests/e2e/family-link-verification.spec.ts --config=.../pw-isolated.config.mjs` -> **`2/2` passed (`13.8s`)**. Verifies isolated MinIO PDF bytes + post-revocation `403` + second guardian continuity + FR/AR responsive viewports (`11.5s`), plus `request -> recipient signup -> retry -> approval` and pre-consent history parity through `/api/parent/children` (`1.5s`). |
| Live external SMTP / production load / backup-restore drills | **NOT RUN** | Requires authorized staging/production credentials and target infrastructure outside local sandbox (Mailpit and isolated Docker services used locally). |

---

## 5. Remaining limits & handoff

- **Remaining limits:** Live external email provider delivery, production/staging backup-restore drills, and production load testing remain `NOT RUN`. Host OS root `/` (`3.7G` free) requires `tmpfs` (or a dedicated filesystem above MinIO's free-space threshold) when running ephemeral MinIO locally. Legacy `EXISTING_ACCOUNT / LEGACY_UNREVIEWED` expansion awaits an owner policy decision.
- **Handoff for Codex review:**
  - Tested implementation SHA: `2d1cff86fe453e153e23ee37065015aed01c6256`
  - Report path: `reports/antigravity/01-family-access/REPORT.md`
  - Stopped before Phase 02.
