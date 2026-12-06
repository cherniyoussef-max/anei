# Phase 02 — Family Access Policy (`LEGACY_UNREVIEWED` Preservation & Verified Access Gate)

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 01 Baseline SHA:** `b7dc2fe132279b48b90d742d9e85ad83e9aa561c` (Phase 01 report commit: `433a4ce1f19bc613724cc1e6c9ad68f6e031a67e`)
- **Prior Phase 02 Submission SHA:** `adbb14d9db651d662b9d1d9af39bd914db8fb3eb` (prior report commit: `1de4616176c5f80743ff88623f09e8a30aac909b`)
- **Tested Corrected Phase 02 Implementation SHA:** `8aac3afbdde741414c256f923a04287461f8fe6b`
- **Isolated Database:** Disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` (on `pgvector/pgvector:0.8.6-pg17`, dropped after verification; shared DB untouched)
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data` on `127.0.0.1:9100` (removed on teardown)

---

## 1. Summary of Phase 02 Implementation & Corrections

1. **Domain Policy Vocabulary (`src/modules/relationships/domain/permissions.ts`)**
   - Split verification statuses into `verifiedParentLinkVerificationStatuses` (`VERIFIED_NEW_CHILD`, `VERIFIED_BY_STUDENT`, `VERIFIED_BY_ADMIN`), `legacyPreservedParentLinkVerificationStatuses` (`LEGACY_UNREVIEWED`), and `accessibleParentLinkVerificationStatuses` (union of verified + preserved legacy).
   - Added pure helpers `isVerifiedParentLinkVerificationStatus`, `isAccessibleParentLinkVerificationStatus`, `canAccessExistingChildData`, and `canGrantNewChildDataAccess`.

2. **Database & Additive Migration Hardening (`src/server/db/schema.ts`, migrations `0063` & `0064`, rollbacks `0063.down.sql` & `0064.down.sql`)**
   - `drizzle/0063_family_link_verified_access_policy.sql`: switched `parent_student_link.verification_status` default to `'PENDING_APPROVAL'`, left existing `'LEGACY_UNREVIEWED'` links untouched, and added `parent_student_link_active_verification_check` + `parent_student_link_verified_timestamp_check`.
   - `drizzle/0064_care_relationship_verified_policy.sql`: added `specialist_student_assignment.requires_verified_parent` (`false` for pre-existing established relationships at migration time, immediately altered to `DEFAULT true` for all new care relationships) and expanded `specialist_student_assignment_status_check` with `'CANCELLED'` for pending care requests whose authorization is revoked or invalidated before specialist acceptance.

3. **Verified-Family Authorization for New Care Relationships vs. Preserved `LEGACY_UNREVIEWED` Access**
   - Added `getVerifiedLinkedParentIds` and `isParentAuthorizedForCareAssignment` in `src/server/queries/relationships.ts`.
   - When opening or accepting a new care relationship (`requiresVerifiedParent = true`), verified-family authorization is enforced across every attached surface, including when a `VERIFIED_*` guardian and a `LEGACY_UNREVIEWED` guardian are linked to the same child:
     - **Conversations & Messaging:** `acceptCareRelationship` inserts only eligible verified parents (excluding `LEGACY_UNREVIEWED` guardians) into `care_conversation_participant`; `resolveCareConversationAccess`, `getCareConversationsForUser`, `getCareMessages`, and `sendCareMessage` join `specialist_student_assignment` and enforce `requiresVerifiedParent`. Meanwhile, established (`requiresVerifiedParent = false`) conversations preserve the `LEGACY_UNREVIEWED` guardian's participation, reads, and writes.
     - **Request History & Care Team:** `getParentCareRequests`, `getCareRelationshipById`, `getChildCareTeam`, and `getParentAllChildrenCareSummary` filter `requiresVerifiedParent = true` relationships strictly to verified-linked children while keeping established (`requiresVerifiedParent = false`) history/team visible to `LEGACY_UNREVIEWED` guardians.
     - **Notes, Documents & Downloads:** `getSharedNotesForChild`, `getSharedDocumentsForChild`, and `authorizeCareDocumentDownload` join `specialist_student_assignment` to enforce `requiresVerifiedParent` per relationship while preserving established legacy reads and downloads.
     - **Notifications:** `requestCareRelationship`, `acceptCareRelationship`, `declineCareRelationship`, `endCareRelationship`, `sendCareMessage`, `createSessionNote`, `createNoteAddendum`, and `registerCareDocument` filter parent notification recipients by `requiresVerifiedParent`.
   - Opening a new specialist request (`POST /api/care/relationships/request`) via `LEGACY_UNREVIEWED` continues returning `403 { error: "VERIFIED_FAMILY_LINK_REQUIRED" }` with bilingual FR/AR messaging in `ParentSpecialistDirectory.tsx`.

4. **Acceptance Revalidation & Revocation Coordination**
   - `requestCareRelationship` and `acceptCareRelationship` (`src/server/services/care-relationships.ts`) acquire `acquireFamilyPairLock(tx, parentUserId, studentUserId)` (matching `revokeParentStudentLink` and `setParentStudentLinkStatus`) and revalidate inside the transaction.
   - `revokeParentStudentLink` and `setParentStudentLinkStatus(..., status !== "ACTIVE")` (`src/server/services/relationships.ts`) cancel any `PENDING` `specialist_student_assignment` requests from `(parentUserId, studentUserId)` to `status = "CANCELLED"` (`endReason = "FAMILY_AUTHORIZATION_REVOKED"`).
   - Inside `acceptCareRelationship`, if the request is already `'CANCELLED'` or if revalidation detects an invalid/revoked family link or inactive `PARENT`/`STUDENT` persona, the pending assignment is transitioned cleanly to `'CANCELLED'` (`endReason = "GUARDIAN_AUTHORIZATION_INVALID"`), no `care_conversation` or active assignment is created, and `POST /api/care/relationships/[id]/accept` returns `409 { error: "REQUEST_AUTHORIZATION_REVOKED", currentStatus: "CANCELLED" }`.
   - `SpecialistRequestsManager.tsx` and `ParentSpecialistDirectory.tsx` render `"CANCELLED"` requests in history (`Annulé` / `ملغى`) and display localized revocation feedback on accept conflicts.

5. **AI `get_student_progress` Shared Active-Persona Check**
   - `src/server/tools/definitions/read-expansion.ts` (`resolveStudentAccess`) switched from `hasVerifiedParentLink` to the shared `canParentAccessStudentWithVerifiedLink(actorUserId, targetUserId)` helper so an `ACTIVE` `VERIFIED_*` parent link requires an `ACTIVE` `PARENT` persona as well.

---

## 2. Verification Results (Against Tested SHA `8aac3afbdde741414c256f923a04287461f8fe6b`)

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
- Result: **339 passed, 0 failed, 0 skipped**
  - Covers all pre-existing integration tests plus 6 Phase 02 tests in `tests/integration/family-link-verified-policy.test.ts`:
    1. DB constraints (`PENDING_APPROVAL` default, rejected unverified `ACTIVE`, rejected verified without `verified_at`, preserved `LEGACY_UNREVIEWED`)
    2. `LEGACY_UNREVIEWED` preservation vs verified gating for new specialist requests & AI `get_student_progress`
    3. Admin parent link status transitions requiring active personas & pair lock
    4. Same-child co-linked `VERIFIED_BY_STUDENT` + `LEGACY_UNREVIEWED` isolation across new `care_conversation_participant`, `getCareConversationsForUser`, `resolveCareConversationAccess`, `getCareMessages`, `sendCareMessage`, `getParentCareRequests`, `getCareRelationshipById`, `getChildCareTeam`, `getParentAllChildrenCareSummary`, `getSharedNotesForChild`, `getSharedDocumentsForChild`, `authorizeCareDocumentDownload`, and `notifications`, while preserving legacy conversation participation, reads, writes, and downloads
    5. Specialist acceptance revalidation & revocation coordination: revocation before acceptance (`CANCELLED` / `FAMILY_AUTHORIZATION_REVOKED`), inactive `PARENT` persona before acceptance (`CANCELLED` / `GUARDIAN_AUTHORIZATION_INVALID`), and concurrent `Promise.all` race during acceptance across 5 iterations confirming zero unauthorized active assignment/conversation
    6. AI `get_student_progress` denial when a verified parent holds a `SUSPENDED` `PARENT` persona (and `tools-expansion.test.ts` `10C.5` updated to seed an active `PARENT` persona)

### C. Scoped Real-HTTP Playwright E2E Suite (`anei_v4_baseline_test` + ephemeral MinIO + `start-local.ts` on `http://localhost:3100`)
- Command:
  `npx playwright test tests/e2e/family-link-verification.spec.ts --config=/tmp/pw-isolated.config.mjs --project=chromium`
- Result: **3 passed, 0 failed, 0 skipped** (`15.7s`)
  1. Phase 01 real-HTTP family approval, anti-enumeration, immediate revocation (`403` on fresh bytes), and second-guardian continuity — **PASSED**
  2. Phase 01 request -> recipient signup -> unchanged retry -> recipient approval & pre-consent history parity — **PASSED**
  3. Phase 02 real-HTTP `LEGACY_UNREVIEWED` preservation (`/api/care/children/[id]/notes` `200`, `/documents` `200`, `/api/care/documents/[id]/download?raw=1` `200`, `/api/care/conversations/[id]/messages` `201`), `403 VERIFIED_FAMILY_LINK_REQUIRED` on `POST /api/care/relationships/request` for legacy guardian, same-child verified guardian new care request + accept (`201` -> `200`) excluding co-linked legacy guardian (`GET` new conv `404`, `POST` new conv `403`, new doc download `403`, new shared note omitted from `/notes`), and link revocation before specialist accept returning `409 { error: "REQUEST_AUTHORIZATION_REVOKED", currentStatus: "CANCELLED" }` with zero created `care_conversation` — **PASSED**

### D. Disposable Migration, Rollback & Reapply Drill (`anei_v4_baseline_test`)
1. Forward migrated `0000_initial.sql` through `0064_care_relationship_verified_policy.sql` via `DATABASE_URL=... npm run db:migrate`.
   - Verified `specialist_student_assignment.requires_verified_parent` default `'true'` (`NOT NULL`).
2. Seeded a `CANCELLED` `specialist_student_assignment` row (`FAMILY_AUTHORIZATION_REVOKED`) and ran `drizzle/rollbacks/0064_care_relationship_verified_policy.down.sql` + migration ledger removal.
   - Verified `'CANCELLED'` mapped cleanly to `'ENDED'` (`end_reason = 'FAMILY_AUTHORIZATION_REVOKED'`) and `requires_verified_parent` column dropped without constraint violations.
3. Reapplied `DATABASE_URL=... npm run db:migrate` (`0064` applied cleanly) and verified pre-existing assignment row preserved with `requires_verified_parent = false` while new inserts default to `true`.
4. Dropped `anei_v4_baseline_test` cleanly after all tests finished.

---

## 3. Remaining Limits & Owner Policy Gates

- **Owner policy decision still required:** `ACTIVE` `LEGACY_UNREVIEWED` links retain access to established portal views and pre-existing (`requires_verified_parent = false`) care relationships, while new care relationships and the AI `get_student_progress` tool require a verified family link + active `PARENT` persona. Deprecating, re-verifying, or expiring remaining historical `LEGACY_UNREVIEWED` links remains gated on explicit owner approval.
- **Checks NOT RUN in this phase:** Live external provider sends/payments/Meta webhooks, full non-family Playwright E2E specs beyond `family-link-verification.spec.ts`, production k6 load testing, and production backup/restore verification.
