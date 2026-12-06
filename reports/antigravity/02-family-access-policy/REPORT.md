# Phase 02 — Family Access Policy (`LEGACY_UNREVIEWED` Preservation & Verified Access Gate)

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 01 Baseline SHA:** `b7dc2fe132279b48b90d742d9e85ad83e9aa561c` (Phase 01 report commit: `433a4ce1f19bc613724cc1e6c9ad68f6e031a67e`)
- **Prior Phase 02 Submission SHAs:**
  - Initial: `adbb14d9db651d662b9d1d9af39bd914db8fb3eb` (report `1de4616176c5f80743ff88623f09e8a30aac909b`)
  - First correction: `8aac3afbdde741414c256f923a04287461f8fe6b` (report `cc1b1f3b6c2d1ed2775160b4657c70e59948185c`)
- **Tested Final Phase 02 Implementation SHA:** `2ab28967cb5ad7c55cc27c376a711d3f4a8ae654`
- **Isolated Database:** Disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` (on `pgvector/pgvector:0.8.6-pg17`, dropped after verification; shared DB untouched)
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data` on `127.0.0.1:9100` (removed on teardown)

---

## 1. Summary of Phase 02 Implementation

1. **Domain Policy Vocabulary (`src/modules/relationships/domain/permissions.ts`)**
   - Split verification statuses into `verifiedParentLinkVerificationStatuses` (`VERIFIED_NEW_CHILD`, `VERIFIED_BY_STUDENT`, `VERIFIED_BY_ADMIN`), `legacyPreservedParentLinkVerificationStatuses` (`LEGACY_UNREVIEWED`), and `accessibleParentLinkVerificationStatuses` (union of verified + preserved legacy).
   - Added pure helpers `isVerifiedParentLinkVerificationStatus`, `isAccessibleParentLinkVerificationStatus`, `canAccessExistingChildData`, and `canGrantNewChildDataAccess`.

2. **Database, Carried-Forward `PENDING`, and Rollback Classification Preservation (`src/server/db/schema.ts`, `0063`, `0064`, rollbacks)**
   - `drizzle/0063_family_link_verified_access_policy.sql`: switched `parent_student_link.verification_status` default to `'PENDING_APPROVAL'`, left existing `'LEGACY_UNREVIEWED'` links untouched, and added `parent_student_link_active_verification_check` + `parent_student_link_verified_timestamp_check`.
   - `drizzle/0064_care_relationship_verified_policy.sql`:
     - Preserves established care access (`requires_verified_parent = false` on pre-existing non-pending rows) while upgrading pre-migration `PENDING` requests (`UPDATE ... SET requires_verified_parent = true WHERE status = 'PENDING'`) so carried-forward `PENDING` requests require verified family authorization before becoming `ACTIVE`.
     - Sets `ALTER COLUMN requires_verified_parent SET DEFAULT true` for all new care relationships and expands `specialist_student_assignment_status_check` with `'CANCELLED'`.
     - Restores saved per-assignment classifications (`requires_verified_parent`, `status = 'CANCELLED'`) when reapplied after rollback (`_anei_rollback_0064_care_classification`), marking any rows inserted during the rolled-back window as `requires_verified_parent = true`, then drops the temporary snapshot table.
   - `drizzle/rollbacks/0064_care_relationship_verified_policy.down.sql`: snapshots `specialist_student_assignment` (`id`, `requires_verified_parent`, `status = 'CANCELLED'`) into `_anei_rollback_0064_care_classification` before mapping `'CANCELLED'` rows to `'ENDED'`, restoring the 4-state check constraint, and dropping `requires_verified_parent`.

3. **Verified-Family Authorization for New Care Relationships vs. Preserved `LEGACY_UNREVIEWED` Access**
   - Added `getVerifiedLinkedParentIds` and `isParentAuthorizedForCareAssignment` in `src/server/queries/relationships.ts`.
   - When opening or accepting a new care relationship (`requiresVerifiedParent = true`), verified-family authorization is enforced across all attached surfaces — including when a `VERIFIED_*` guardian and a `LEGACY_UNREVIEWED` guardian share the same child:
     - **Conversations & Messaging:** `acceptCareRelationship`, `resolveCareConversationAccess`, `getCareConversationsForUser`, `getCareMessages`, and `sendCareMessage`.
     - **Request History & Care Team:** `getParentCareRequests`, `getCareRelationshipById`, `getChildCareTeam`, and `getParentAllChildrenCareSummary`.
     - **Notes, Documents, Downloads & Notifications:** `getSharedNotesForChild`, `getSharedDocumentsForChild`, `authorizeCareDocumentDownload`, `createSessionNote`, `createNoteAddendum`, `registerCareDocument`, `requestCareRelationship`, `acceptCareRelationship`, `declineCareRelationship`, and `endCareRelationship`.
   - Meanwhile, established (`requiresVerifiedParent = false`) care access preserves the `LEGACY_UNREVIEWED` guardian's team visibility, notes, documents, downloads, and existing conversation participation/messaging.

4. **Atomic Accept/Decline `PENDING` Transition & Revocation Coordination (`src/server/services/care-relationships.ts`, `src/server/services/relationships.ts`)**
   - `requestCareRelationship`, `acceptCareRelationship`, and `declineCareRelationship` acquire `acquireFamilyPairLock(tx, parentUserId, studentUserId)` (coordinating with `revokeParentStudentLink` and `setParentStudentLinkStatus`).
   - `acceptCareRelationship` and `declineCareRelationship` compete on a single atomic `UPDATE specialist_student_assignment ... WHERE id = $1 AND status = 'PENDING' RETURNING id` transition.
   - Only the winning transition creates a conversation (on accept), records `care.relationship.accept` or `care.relationship.decline` in `audit_logs`, or dispatches `CARE_REQUEST_ACCEPTED` / `CARE_REQUEST_DECLINED` to the authorized guardian; the losing caller gets `{ kind: "invalid_status", currentStatus }` (or `{ kind: "authorization_invalidated" }` -> `409 REQUEST_AUTHORIZATION_REVOKED`).
   - `SpecialistRequestsManager.tsx` and `ParentSpecialistDirectory.tsx` render `"CANCELLED"` requests and handle `"REQUEST_AUTHORIZATION_REVOKED"` / `"VERIFIED_FAMILY_LINK_REQUIRED"` feedback cleanly in FR and AR.

5. **AI `get_student_progress` Shared Active-Persona Check**
   - `src/server/tools/definitions/read-expansion.ts` (`resolveStudentAccess`) calls `canParentAccessStudentWithVerifiedLink(actorUserId, targetUserId)` requiring both an active `PARENT` persona and an `ACTIVE` verified family link.

---

## 2. Verification Results (Against Tested SHA `2ab28967cb5ad7c55cc27c376a711d3f4a8ae654`)

### A. Static, Security, Unit, Security-Test, and Build Checks
- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`)
- `npm run check` (`typecheck`, `lint`, `test`, `security:audit`, `build`) — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors)
  - `npm run test:unit` — **395 passed, 0 failed, 0 skipped**
  - `npm run test:security` — **75 passed, 0 failed, 0 skipped**
  - `npm run security:audit` — **PASSED** (`Security audit passed across 833 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`418/418` static pages + standalone runtime built)

### B. Full Integration Suite (`anei_v4_baseline_test`)
- Command:
  `TEST_DATABASE_URL=postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test DATABASE_URL=postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test npm run test:integration`
- Result: **340 passed, 0 failed, 0 skipped**
  - Covers all pre-existing integration tests plus 7 Phase 02 tests in `tests/integration/family-link-verified-policy.test.ts`:
    1. DB constraints (`PENDING_APPROVAL` default, unverified `ACTIVE` rejected, verified missing `verified_at` rejected, `LEGACY_UNREVIEWED` preserved)
    2. `LEGACY_UNREVIEWED` preservation vs verified gating on new specialist requests & AI `get_student_progress`
    3. Admin parent link status transitions requiring active personas & pair lock
    4. Same-child co-linked `VERIFIED_BY_STUDENT` + `LEGACY_UNREVIEWED` isolation across conversation participation, reads/writes, request history, care team, notes, documents, downloads, and notifications, while preserving established legacy access
    5. Acceptance revalidation & revocation coordination: revocation before accept, inactive `PARENT` persona before accept, and concurrent `Promise.all` revocation-vs-accept overlap
    6. AI `get_student_progress` denial when a verified link has a `SUSPENDED` `PARENT` persona (plus active `PARENT` persona seed fix in `tools-expansion.test.ts` `10C.5`)
    7. Deterministic `pg_locks`-synchronized accept-vs-decline competition proving BOTH outcomes:
       - Accept wins: `status = ACTIVE`, `care_conversation` count = `1`, `audit_logs` = `['care.relationship.accept']`, `notifications` = `['CARE_REQUEST_ACCEPTED']`, decline returns `{ kind: "invalid_status", currentStatus: "ACTIVE" }`
       - Decline wins: `status = DECLINED`, `care_conversation` count = `0`, `audit_logs` = `['care.relationship.decline']`, `notifications` = `['CARE_REQUEST_DECLINED']`, accept returns `{ kind: "invalid_status", currentStatus: "DECLINED" }`

### C. Populated Disposable Migration, Pre-0064 `PENDING` Carry-Forward, Rollback & Reapply Drill (`anei_v4_baseline_test`)
- Script executed via `tsx --conditions=react-server` against `anei_v4_baseline_test` with real app queries (`getChildCareTeam`, `getParentCareRequests`, `getSharedNotesForChild`, `getSharedDocumentsForChild`, `authorizeCareDocumentDownload`, `getCareMessages`, `acceptCareRelationship`) -> exited `0` with `POPULATED_0064_ROLLBACK_REAPPLY_AND_PENDING_CARRYFORWARD_PASSED`:
  1. Seeded pre-`0064` database with co-linked `LEGACY_UNREVIEWED` and `VERIFIED_BY_STUDENT` guardians on one child, one established pre-`0064` `ACTIVE` assignment (`A_old`), and one pre-`0064` `PENDING` request (`A_pending`) from the `LEGACY_UNREVIEWED` guardian.
  2. Applied `0064` via `npm run db:migrate`: verified `A_old.requires_verified_parent = false` and `A_pending.requires_verified_parent = true`; verified `getParentCareRequests(legacyParent)` returned only `[A_old]` and `acceptCareRelationship(specPending, A_pending)` returned `{ kind: "authorization_invalidated" }` (`status = CANCELLED`).
  3. Added post-`0064` verified-only assignment `A_new` via `requestCareRelationship` + `acceptCareRelationship` + shared note + shared document.
  4. Executed `drizzle/rollbacks/0064_care_relationship_verified_policy.down.sql` + migration ledger entry removal (confirmed `requires_verified_parent` column dropped from `specialist_student_assignment`), then reapplied `npm run db:migrate`.
  5. Verified `_anei_rollback_0064_care_classification` removed after reapply, exact classifications restored (`A_old -> false`, `A_new -> true`, `A_pending -> (true, CANCELLED)`), and `LEGACY_UNREVIEWED` guardian STILL accessed `A_old` while remaining blocked from `A_new` across `getChildCareTeam`, `getParentCareRequests`, `getSharedNotesForChild`, `getSharedDocumentsForChild`, `authorizeCareDocumentDownload`, and `getCareMessages`.

### D. Scoped Real-HTTP Playwright E2E Suite (`anei_v4_baseline_test` + ephemeral MinIO + `start-local.ts` on `http://localhost:3100`)
- Command:
  `npx playwright test tests/e2e/family-link-verification.spec.ts --config=/tmp/pw-isolated.config.mjs --project=chromium`
- Result: **3 passed, 0 failed, 0 skipped** (`15.0s`)

---

## 3. Remaining Limits & Owner Policy Gates

- **Owner policy decision still required:** `ACTIVE` `LEGACY_UNREVIEWED` links retain access to established portal views and pre-existing (`requires_verified_parent = false`) care relationships, while new care relationships, carried-forward `PENDING` requests, and the AI `get_student_progress` tool require a verified family link + active `PARENT` persona. Deprecating, re-verifying, or expiring remaining historical `LEGACY_UNREVIEWED` links remains gated on explicit owner approval.
- **Checks NOT RUN in this phase:** Live external provider sends/payments/Meta webhooks, full non-family Playwright E2E specs beyond `family-link-verification.spec.ts`, production k6 load testing, and production backup/restore verification.
