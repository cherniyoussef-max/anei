# Phase 02 — Family Access Policy (`LEGACY_UNREVIEWED` Preservation & Verified Access Gate)

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 01 Baseline SHA:** `b7dc2fe132279b48b90d742d9e85ad83e9aa561c` (Phase 01 report commit: `433a4ce1f19bc613724cc1e6c9ad68f6e031a67e`)
- **Prior Phase 02 Submission SHAs:**
  - Initial: `adbb14d9db651d662b9d1d9af39bd914db8fb3eb` (report `1de4616176c5f80743ff88623f09e8a30aac909b`)
  - First correction: `8aac3afbdde741414c256f923a04287461f8fe6b` (report `cc1b1f3b6c2d1ed2775160b4657c70e59948185c`)
  - Second correction: `2ab28967cb5ad7c55cc27c376a711d3f4a8ae654` (report `e6ea69094ae7c0190267a454decc6d0dc9de7b50`)
- **Tested Final Phase 02 Implementation SHA:** `51590ef4dd12c9188170901ead06259177155d5b`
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
     - Restores saved per-assignment classifications (`requires_verified_parent`) and cancelled statuses (`status = 'CANCELLED'`) for rows present in `_anei_rollback_0064_care_classification`, and classifies **every assignment absent from that snapshot** via `WHERE NOT EXISTS (SELECT 1 FROM "_anei_rollback_0064_care_classification" AS c WHERE c."assignment_id" = a."id")` as `requires_verified_parent = true` (removing the prior `v_saved_cutoff` / `MAX("saved_at")` check so empty 0-row snapshots also classify rollback-window assignments as verified-only), then drops `_anei_rollback_0064_care_classification`.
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

## 2. Verification Results (Against Tested SHA `51590ef4dd12c9188170901ead06259177155d5b`)

### A. Static, Security, Unit, Security-Test, and Build Checks
- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`)
- `npm run check` (`typecheck`, `lint`, `test`, `security:audit`, `build`) — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors; 3 pre-existing unused-var warnings outside Phase 02)
  - `npm run test:unit` — **395 passed, 0 failed, 0 skipped** (includes updated `tests/unit/family-link-verified-policy.test.ts` asserting `WHERE NOT EXISTS` and absence of `v_saved_cutoff` in `0064`)
  - `npm run test:security` — **75 passed, 0 failed, 0 skipped**
  - `npm run security:audit` — **PASSED** (`Security audit passed across 833 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`418/418` static pages + standalone runtime built)

### B. Full Integration Suite (`anei_v4_baseline_test`)
- Command:
  `TEST_DATABASE_URL=postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test DATABASE_URL=postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test npm run test:integration`
- Result: **341 passed, 0 failed, 0 skipped**
  - Covers all pre-existing integration tests plus 8 Phase 02 tests in `tests/integration/family-link-verified-policy.test.ts`:
    1. DB constraints (`PENDING_APPROVAL` default, unverified `ACTIVE` rejected, verified missing `verified_at` rejected, `LEGACY_UNREVIEWED` preserved)
    2. `LEGACY_UNREVIEWED` preservation vs verified gating on new specialist requests & AI `get_student_progress`
    3. Admin parent link status transitions requiring active personas & pair lock
    4. Same-child co-linked `VERIFIED_BY_STUDENT` + `LEGACY_UNREVIEWED` isolation across conversation participation, reads/writes, request history, care team, notes, documents, downloads, and notifications, while preserving established legacy access
    5. Acceptance revalidation & revocation coordination: revocation before accept, inactive `PARENT` persona before accept, and concurrent `Promise.all` revocation-vs-accept overlap
    6. AI `get_student_progress` denial when a verified link has a `SUSPENDED` `PARENT` persona
    7. Deterministic `pg_locks`-synchronized accept-vs-decline competition proving BOTH outcomes (`accept` wins & `decline` wins)
    8. **Migration `0064` regression (isolated schemas):**
       - Empty-table `0064` apply -> `0064.down.sql` (`_anei_rollback_0064_care_classification` has `0` rows) -> `ACTIVE` insert during rollback window -> reapply `0064` -> `requires_verified_parent = true` and snapshot dropped.
       - Populated pre-`0064` `ACTIVE` + pre-`0064` carried-forward `PENDING` -> `0064` (`ACTIVE -> false`, `PENDING -> true`) -> post-`0064` verified `ACTIVE` + `CANCELLED` -> `0064.down.sql` -> rollback-window `ACTIVE` insert -> reapply `0064` -> preserves `false` / `true` / `CANCELLED` classifications while setting rollback-window `ACTIVE` to `requires_verified_parent = true` and dropping snapshot.

### C. Disposable Real-`db:migrate` Empty-Snapshot & Populated Carry-Forward / Rollback / Reapply Drills (`anei_v4_baseline_test`)
1. **Empty-table rollback-window drill (`npm run db:migrate` + `0064.down.sql`):**
   - Migrated empty `anei_v4_baseline_test` (`0000`–`0064`), executed `drizzle/rollbacks/0064_care_relationship_verified_policy.down.sql`, removed `0064_care_relationship_verified_policy.sql` from `_anei_schema_migrations`, confirmed `snapshot_rows_before_window_insert = 0`, inserted `drill_empty_assign` (`ACTIVE`) during rollback window, and reapplied via `DATABASE_URL=... npm run db:migrate`.
   - Verified `drill_empty_assign` had `status = 'ACTIVE'`, `requires_verified_parent = true`, and `_anei_rollback_0064_care_classification` was dropped.
2. **Populated carry-forward, rollback & reapply + app-query isolation drill:**
   - Reset `anei_v4_baseline_test` to pre-`0064`, seeded co-linked `LEGACY_UNREVIEWED` (`d2_pleg`) and `VERIFIED_BY_STUDENT` (`d2_pver`) guardians on child `d2_stu`, pre-`0064` `ACTIVE` (`d2_a_old`), and pre-`0064` `PENDING` (`d2_a_pend`).
   - Applied `0064` via `npm run db:migrate` (`d2_a_old -> f`, `d2_a_pend -> t`); called `acceptCareRelationship('d2_sp2', 'd2_a_pend')` -> `{ kind: 'authorization_invalidated' }` (`status = 'CANCELLED'`); added post-`0064` verified-only `d2_a_new` (`ACTIVE`, `t`).
   - Executed `0064.down.sql`, deleted `0064` migration ledger row, observed snapshot rows (`d2_a_new (t, f)`, `d2_a_old (f, f)`, `d2_a_pend (t, t)`) and temporary `d2_a_pend.status = 'ENDED'`, inserted rollback-window `d2_a_rb` (`ACTIVE`), and reapplied `npm run db:migrate`.
   - Confirmed final DB state (`d2_a_old: ACTIVE, f`; `d2_a_pend: CANCELLED, t`; `d2_a_new: ACTIVE, t`; `d2_a_rb: ACTIVE, t`; snapshot dropped) and app isolation: `getChildCareTeam` & `getParentCareRequests` returned `['d2_a_old']` for `d2_pleg` (`LEGACY_UNREVIEWED`), vs `['d2_a_old', 'd2_a_new', 'd2_a_rb']` and `['d2_a_old', 'd2_a_pend', 'd2_a_new', 'd2_a_rb']` for `d2_pver` (`VERIFIED_BY_STUDENT`).

### D. Scoped Real-HTTP Playwright E2E Suite (`anei_v4_baseline_test` + ephemeral MinIO + `start-local.ts` on `http://localhost:3000`)
- Command:
  `npx playwright test tests/e2e/family-link-verification.spec.ts --project=chromium --reporter=list`
- Result: **3 passed, 0 failed, 0 skipped** (`12.4s`)

---

## 3. Remaining Limits & Owner Policy Gates

- **Owner policy decision still required:** `ACTIVE` `LEGACY_UNREVIEWED` links retain access to established portal views and pre-existing (`requires_verified_parent = false`) care relationships, while new care relationships, carried-forward `PENDING` requests, and the AI `get_student_progress` tool require a verified family link + active `PARENT` persona. Deprecating, re-verifying, or expiring remaining historical `LEGACY_UNREVIEWED` links remains gated on explicit owner approval.
- **Checks NOT RUN in this phase:** Live external provider sends/payments/Meta webhooks, full non-family Playwright E2E specs beyond `family-link-verification.spec.ts`, production k6 load testing, and production backup/restore verification.
