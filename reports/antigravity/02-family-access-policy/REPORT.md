# Phase 02 — Family Access Policy (`LEGACY_UNREVIEWED` Preservation & Verified Access Gate)

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 01 Baseline SHA:** `b7dc2fe132279b48b90d742d9e85ad83e9aa561c` (Phase 01 report commit: `433a4ce1f19bc613724cc1e6c9ad68f6e031a67e`)
- **Tested Phase 02 Implementation SHA:** `adbb14d9db651d662b9d1d9af39bd914db8fb3eb`
- **Isolated Database:** Disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` (on `pgvector/pgvector:0.8.6-pg17`, dropped after verification; shared DB untouched)
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data` on `127.0.0.1:9100` (removed on teardown)

---

## 1. Summary of Phase 02 Changes

1. **Domain Policy Vocabulary (`src/modules/relationships/domain/permissions.ts`)**
   - Split verification statuses into explicit policy sets:
     - `verifiedParentLinkVerificationStatuses` (`VERIFIED_NEW_CHILD`, `VERIFIED_BY_STUDENT`, `VERIFIED_BY_ADMIN`)
     - `legacyPreservedParentLinkVerificationStatuses` (`LEGACY_UNREVIEWED`)
     - `accessibleParentLinkVerificationStatuses` (union of verified + preserved legacy)
   - Added pure helpers `isVerifiedParentLinkVerificationStatus`, `isAccessibleParentLinkVerificationStatus`, `canAccessExistingChildData`, and `canGrantNewChildDataAccess`.
   - Non-accessible statuses (`PENDING_APPROVAL`, `PENDING_ADMIN_REVIEW`, `EXPIRED`, `DECLINED`, `CANCELLED`, `REVOKED`) never grant child-data access even if `status = 'ACTIVE'`.

2. **Schema & Additive Migration Hardening (`src/server/db/schema.ts`, `drizzle/0063_family_link_verified_access_policy.sql`, `drizzle/rollbacks/0063_family_link_verified_access_policy.down.sql`)**
   - Changed `parent_student_link.verification_status` default from `'LEGACY_UNREVIEWED'` to `'PENDING_APPROVAL'` so new inserts cannot silently acquire legacy access.
   - Left all existing `'LEGACY_UNREVIEWED'` rows untouched to preserve established family access.
   - Backfilled missing `verified_at` timestamps only on already-`VERIFIED_*` rows before adding CHECK constraints:
     - `parent_student_link_active_verification_check`: enforces `status != 'ACTIVE' OR verification_status IN ('VERIFIED_NEW_CHILD', 'VERIFIED_BY_STUDENT', 'VERIFIED_BY_ADMIN', 'LEGACY_UNREVIEWED')`
     - `parent_student_link_verified_timestamp_check`: enforces `verification_status NOT IN ('VERIFIED_NEW_CHILD', 'VERIFIED_BY_STUDENT', 'VERIFIED_BY_ADMIN') OR verified_at IS NOT NULL`

3. **Preserved Existing Access vs. Verified-Link Gate for New Access**
   - **Preserved for `ACTIVE` `LEGACY_UNREVIEWED` & `VERIFIED_*` (`activeAccessibleParentLinkCondition()` / `accessibleParentLinkVerificationStatuses`):**
     - `src/server/queries/relationships.ts`: `hasActiveParentLink`, `canParentAccessStudent`, `getActiveLinkedParentIds`, `getLinkedStudentsForParent`, `getLinkedStudentsProgressForParent`, `getStudentFamilyAccessOverview`
     - `src/server/queries/care-notes-documents.ts`: `getParentAllChildrenCareSummary` (plus `getChildCareTeam`, `getSharedNotesForChild`, `getSharedDocumentsForChild`, `authorizeCareDocumentDownload` via `canParentAccessStudent`)
     - `src/server/queries/care-relationships.ts`: `getParentCareRequests`
     - `src/server/services/care-messaging.ts`: `sendCareMessage` transaction checks for both parent sender permission and parent notification recipient filtering
   - **Verified-Only Required for NEW Child-Data Access (`verifiedActiveParentLinkCondition()` / `hasVerifiedParentLink` / `canParentAccessStudentWithVerifiedLink`):**
     - `src/server/services/care-relationships.ts` (`requestCareRelationship`) + `src/app/api/care/relationships/request/route.ts`: returns `{ kind: "verification_required" }` -> HTTP `403 { error: "VERIFIED_FAMILY_LINK_REQUIRED" }` when a parent attempts to open a new specialist care relationship using an unverified or `LEGACY_UNREVIEWED` link (`forbidden_student` continues to apply when unlinked).
     - `src/components/care/ParentSpecialistDirectory.tsx`: handles `VERIFIED_FAMILY_LINK_REQUIRED` with explicit bilingual FR/AR feedback.
     - `src/server/tools/definitions/read-expansion.ts` (`get_student_progress` -> `resolveStudentAccess`): switched from `hasActiveParentLink` to `hasVerifiedParentLink` so `LEGACY_UNREVIEWED` links cannot authorize AI child-progress retrieval.
   - **Admin Transition Serialization & Persona Integrity (`src/server/services/relationships.ts`, `src/app/api/admin/relationships/parent-links/[id]/route.ts`):**
     - `createParentStudentLink` and `setParentStudentLinkStatus` acquire `acquireFamilyPairLock` and re-read link state under lock.
     - Activating a parent link via admin (`status = 'ACTIVE'`) checks active `PARENT` and `STUDENT` `persona_membership` rows transactionally (`422 INVALID_PERSONA` when missing) and sets `verificationStatus = 'VERIFIED_BY_ADMIN'`, `verifiedAt`, and `verifiedByUserId`.

4. **Updated Pre-Existing Test Seeds & Added Phase 02 Regression Coverage**
   - Updated synthetic SQL `ACTIVE` link seeds in 6 pre-existing integration suites (`care-relationships.test.ts`, `care-messaging.test.ts`, `care-notes-documents.test.ts`, `tools-expansion.test.ts`, `persona-dashboard-authorization.test.ts`, `parent-children-flow.test.ts`) to supply explicit `link_origin`, `verification_status`, and `verified_at` matching DB constraints.
   - Added unit assertions in `tests/unit/family-link-verified-policy.test.ts`.
   - Added database integration suite `tests/integration/family-link-verified-policy.test.ts`.
   - Added real-HTTP E2E verification in `tests/e2e/family-link-verification.spec.ts` (Test #3).

---

## 2. Verification Results (Against Tested SHA `adbb14d9db651d662b9d1d9af39bd914db8fb3eb`)

### A. Static, Security, Unit, Security-Test, and Build Checks
- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`)
- `npm run check` (`typecheck`, `lint`, `test`, `security:audit`, `build`) — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors; 2 pre-existing warnings in untouched files `src/server/services/lesson-media.ts` and `tests/e2e/admin-console-redesign.spec.ts`)
  - `npm run test:unit` — **395 passed, 0 failed, 0 skipped**
  - `npm run test:security` — **75 passed, 0 failed, 0 skipped**
  - `npm run security:audit` — **PASSED** (`Security audit passed across 833 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`418/418` static pages + standalone runtime built)

### B. Full Integration Suite (`anei_v4_baseline_test`)
- Command:
  `TEST_DATABASE_URL=postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test DATABASE_URL=postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test npm run test:integration`
- Result: **336 passed, 0 failed, 0 skipped** (includes all pre-existing integration tests plus 3 new Phase 02 DB constraint, policy, and admin-persona tests in `tests/integration/family-link-verified-policy.test.ts`)

### C. Scoped Real-HTTP Playwright E2E Suite (`anei_v4_baseline_test` + ephemeral MinIO + `start-local.ts` on `http://localhost:3100`)
- Command:
  `npx playwright test tests/e2e/family-link-verification.spec.ts --config=/tmp/pw-isolated.config.mjs --project=chromium`
- Result: **3 passed, 0 failed, 0 skipped** (`15.0s`)
  1. Phase 01 real-HTTP family approval, anti-enumeration, immediate revocation (`403` on fresh bytes), and second-guardian continuity — **PASSED**
  2. Phase 01 request -> recipient signup -> unchanged retry -> recipient approval & pre-consent history parity — **PASSED**
  3. Phase 02 real-HTTP `LEGACY_UNREVIEWED` preservation (`/api/care/children/[id]/notes` `200`, `/documents` `200`, `/api/care/documents/[id]/download?raw=1` `200` byte-exact, `/api/care/conversations/[id]/messages` `201`) vs. `403 VERIFIED_FAMILY_LINK_REQUIRED` on `POST /api/care/relationships/request` for a new specialist (`201` for a `VERIFIED_BY_STUDENT` link) — **PASSED**

### D. Disposable Migration, Rollback & Reapply Drill (`anei_v4_baseline_test`)
1. Forward migrated `0000_initial.sql` through `0063_family_link_verified_access_policy.sql` via `DATABASE_URL=... npm run db:migrate`.
   - Verified `column_default = 'PENDING_APPROVAL'::text` and both new CHECK constraints (`parent_student_link_active_verification_check`, `parent_student_link_verified_timestamp_check`) in `pg_constraint`.
2. Inserted a pre-existing `ACTIVE` + `LEGACY_UNREVIEWED` row (`verified_at IS NULL`) and executed `drizzle/rollbacks/0063_family_link_verified_access_policy.down.sql` + migration ledger entry removal.
   - Verified `column_default` reverted to `'LEGACY_UNREVIEWED'::text`, CHECK constraints dropped, and the seeded `LEGACY_UNREVIEWED` link preserved intact (`ACTIVE` / `LEGACY_UNREVIEWED`).
   - Note on rollback impact: rolling back `0063` drops DB enforcement preventing unverified `ACTIVE` inserts or missing `verified_at` on `VERIFIED_*` rows, while retaining existing `parent_student_link` rows and `verification_status` values without data loss.
3. Reapplied `DATABASE_URL=... npm run db:migrate` (`0063` applied cleanly) and verified default `'PENDING_APPROVAL'::text`, all CHECK constraints restored, and preserved `LEGACY_UNREVIEWED` row still intact.
4. Dropped `anei_v4_baseline_test` cleanly after all tests finished.

---

## 3. Remaining Limits & Owner Policy Gates

- **Owner policy decision still required:** `ACTIVE` `LEGACY_UNREVIEWED` links keep all established portal, progress-overview, care-team, shared-note, document-download, and existing care-conversation access by design, while new specialist requests and the `get_student_progress` AI tool require a verified link. Deprecating, re-verifying, or expiring remaining historical `LEGACY_UNREVIEWED` links requires explicit owner approval.
- **Checks NOT RUN in this phase:** Live external provider sends/payments/Meta webhooks, full non-family Playwright E2E specs beyond `family-link-verification.spec.ts`, production k6 load testing, and production backup/restore verification.
