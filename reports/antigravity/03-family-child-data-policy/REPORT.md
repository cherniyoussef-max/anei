# Phase 03 — Verified Family Authorization for Child-Data Surfaces & Legacy Preservation

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 02 Baseline SHA:** `51590ef4dd12c9188170901ead06259177155d5b` (Phase 02 report commit: `92e8f0609ef9e4f89d1e1d064d5e45cc61535601`)
- **Prior Phase 03 SHAs:** `66fc70c39427d1ff00bb3f08610b61e4ee932c19` (report `daaa7067fc16f5e6a013224bd576195a7e5a8071`), `453c84849473d550a2e4697f31c9b328764c4a55` (report `81179f916462a6ae6c7c5723c30ff1480f9926c6`)
- **Tested Phase 03 Implementation SHA:** `31c7a457b706d22c13c17cc5b0738d3349956d36`
- **Isolated Databases:** Disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` and `anei_v4_mig0065_drill` (on `pgvector/pgvector:0.8.6-pg17`, dropped after verification; shared DB untouched)
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data` on `127.0.0.1:9100` (removed on teardown)

---

## 1. Summary of Phase 03 Changes

1. **Separated Appointment Ownership (`student_user_id`) from Family-Link Verification (`requires_verified_parent`) (`drizzle/0065_family_child_data_verified_policy.sql`, `drizzle/rollbacks/0065_family_child_data_verified_policy.down.sql`, `src/server/db/schema.ts`)**
   - Added `requires_verified_parent boolean NOT NULL` and `student_user_id text REFERENCES "user"("id") ON DELETE RESTRICT` (indexed via `appointment_student_idx`) on `appointment`, enforced by `CONSTRAINT "appointment_student_ownership_check" CHECK ("requires_verified_parent" OR "student_user_id" IS NOT NULL)`.
   - `student_user_id` records immutable child ownership independently of `requires_verified_parent` and independently of mutable `crm_contact.linked_user_id`.
   - **Pre-`0065` backfill:** Joining `crm_contact` (`ct.id = a.contact_id`) and `"user"` (`u.id = ct.linked_user_id`), pre-`0065` appointments whose CRM contact already linked to a valid student user at cutover are classified `(requires_verified_parent = false, student_user_id = u.id)`; pre-`0065` unlinked appointments are classified `(requires_verified_parent = true, student_user_id = NULL)`.
   - **Rollback & Reapply (`0065.down.sql` -> `0065.sql`):**
     - `0065.down.sql` snapshots `id`, `requires_verified_parent`, and `student_user_id` into `_anei_rollback_0065_appt_classification` (alongside `_anei_rollback_0065_avs_classification`) before dropping constraints, index, and columns.
     - On reapply, `0065.sql` preserves saved `student_user_id` ownership (`c.student_user_id`) across rollback/reapply so reassigning a CRM contact during rollback never transfers Child A's appointments to Child B, while failing closed `requires_verified_parent = true` whenever the contact was unlinked or reassigned (`ct.linked_user_id IS DISTINCT FROM c.student_user_id`). Previously unlinked rows (`c.student_user_id IS NULL`) stay `NULL` across rollback SQL link mutations until an explicit authorized first association, and un-snapshotted rollback-window inserts (including 0-row empty snapshots) fail closed to `(requires_verified_parent = true, student_user_id = NULL)`.

2. **Explicit First Association vs Cross-Child Reassignment Protection on Writes (`src/server/services/appointments.ts`, `src/server/services/learner-appointments.ts`, `src/server/services/crm.ts`, `src/server/services/account-invitations.ts`, `src/server/services/relationships.ts`)**
   - `createAppointment` (`src/server/services/appointments.ts`) locks the CRM contact row `FOR SHARE` and binds `studentUserId: contact.linkedUserId ?? null, requiresVerifiedParent: true`.
   - `bookLearnerAppointment` (`src/server/services/learner-appointments.ts`) sets `studentUserId: userId, requiresVerifiedParent: true`; `cancelLearnerAppointment` and `rescheduleLearnerAppointment` enforce `eq(appointment.studentUserId, userId)`.
   - `linkCrmContactUser` (`src/server/services/crm.ts`) and `claimAccountInvitation` (`src/server/services/account-invitations.ts`) lock `crm_contact` `FOR UPDATE`:
     - **Explicit, authorized first association** (`existing.linkedUserId === null`): binds previously unlinked appointments (`WHERE contact_id = ... AND student_user_id IS NULL`) to `studentUserId = targetUserId, requiresVerifiedParent = true` (requiring verified family access for guardians).
     - **Reassignment** (`existing.linkedUserId !== null` -> new child) or **`unlinkCrmContactUser`**: preserves existing `appointment.student_user_id` (so Child A's appointments never become unlinked or transfer to Child B, even across `unlink -> link` or round-trip relinks) while setting `requiresVerifiedParent = true` so Child A's legacy exemption is also invalidated.
   - `createAvsAssignment` and `createSpecialistAssignment` (`src/server/services/relationships.ts`) continue persisting `requiresVerifiedParent: true`.

3. **Ownership + Verification Enforcement Across Dashboard, Care Team API & Learner Reads (`src/server/queries/appointments.ts`, `src/server/queries/care-notes-documents.ts`, `src/server/queries/account.ts`, `src/app/[locale]/(site)/parent/page.tsx`)**
   - `getNextAppointmentForStudent` (`src/server/queries/appointments.ts`) and `getChildCareTeam` (`src/server/queries/care-notes-documents.ts`) enforce `eq(appointment.studentUserId, studentId)` **unconditionally** for both verified and `LEGACY_UNREVIEWED` guardians, joined against organization-matched `crm_contact.linked_user_id = studentId`, and additionally require `eq(appointment.requiresVerifiedParent, false)` when `!isVerified` / `!includeVerifiedOnly`.
   - When a CRM contact is reassigned from Child A to Child B (via CRM UI/API, `unlink -> link`, or direct SQL `UPDATE crm_contact SET linked_user_id = ...`), **neither** verified **nor** unreviewed guardians of Child B see Child A's existing appointments or `meetingUrl` across `/fr/parent`, `/ar/parent`, `/fr/parent/enfants`, or `/api/care/children/[id]/care-team`.
   - `getLearnerAppointments` (`src/server/queries/account.ts`) enforces `eq(appointment.studentUserId, userId)` so reassigned contacts never leak Child A's appointments into Child B's learner workspace.

---

## 2. Verification Results

All checks below ran cleanly **after** the final implementation and test edit (commit `31c7a457b706d22c13c17cc5b0738d3349956d36`).

### A. Static, Verification, Unit, Security-Test, Audit, and Build Checks
- Command: `npm run deps:check && npm run verify && npm run check`
  - `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`)
  - `npm run verify` — **PASSED** (`Repository verification passed. 67 migrations found.`)
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors; `3` pre-existing unused-var warnings outside Phase 03)
  - `npm run test:unit` — **396 passed, 0 failed, 0 skipped** (includes updated `tests/unit/family-link-verified-policy.test.ts` + all prior Phase 01/02 tests)
  - `npm run test:security` — **75 passed, 0 failed, 0 skipped**
  - `npm run security:audit` — **PASSED** (`Security audit passed across 833 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`418/418` static pages + standalone runtime)

### B. Full Integration Suite (`anei_v4_baseline_test`)
- Command:
  `TEST_DATABASE_URL=postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test DATABASE_URL=postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test npm run test:integration`
- Result: **344 passed, 0 failed, 0 skipped**
  - Covers all prior Phase 01/02/03 integration tests **plus**:
    1. `Phase 03 AVS assignments and student appointments`: verifies child-bound `student_user_id` + `meetingUrl` preservation on pre-0065 established appointments, `createAppointment` writing `student_user_id = student.userId`, post-cutover gating across `getChildCareTeam`, `getParentAllChildrenCareSummary`, `getNextAppointmentForStudent`, and `getNextAppointmentForParentStudent`, `PARENT` persona suspension, and link revocation.
    2. `Phase 03 appointment ownership & CRM reassignment`: verifies **denial** for **both** `VERIFIED_BY_STUDENT` and `LEGACY_UNREVIEWED` guardians of Child B (and Child B learner queries + `cancelLearnerAppointment` IDOR check) when a CRM contact is reassigned from Child A -> Child B via (a) normal CRM `linkCrmContactUser`, (b) `unlinkCrmContactUser -> linkCrmContactUser`, and (c) direct SQL `UPDATE crm_contact SET linked_user_id = childB`; verifies denial for direct SQL link changes on unlinked contacts; confirms **explicit authorized first association** (`linkCrmContactUser` on unlinked contact) binds `student_user_id = childB, requires_verified_parent = true` (visible to `VERIFIED_BY_STUDENT`, denied to `LEGACY_UNREVIEWED`); confirms round-tripping Child A restores `VERIFIED_BY_STUDENT` access for Child A's appointments without restoring legacy access or exposing Child B's post-reassignment appointment.
    3. `Phase 03 migration 0065 regression`: verifies in isolated schemas empty-table `0065` -> `0065.down.sql` (`0` snapshot rows) -> rollback insert -> reapply (`true, null`), and populated pre-`0065` backfill + post-`0065` bound rows (`true, stuA`) + rollback-window contact reassignment (`stuA -> stuB`) retaining `student_user_id = stuA, requires_verified_parent = true` (never transferring to `stuB`) + rollback-window direct SQL link on unlinked contact staying `(true, null)` + rollback-window insert failing closed `(true, null)`.

### C. Disposable Real-`db:migrate` Empty & Populated `0065` Rollback/Reapply Drills (`anei_v4_mig0065_drill`)
- Executed end-to-end against clean `postgresql://anei:anei@127.0.0.1:5432/anei_v4_mig0065_drill` via `npx tsx --conditions=react-server` invoking real `npm run db:migrate`:
  1. **Drill A (Empty Snapshot):** Applied all **67** migrations -> rolled back `0065` & cleared `_anei_schema_migrations` row -> inserted linked contact + `ACTIVE` AVS + `SCHEDULED` appointment -> reapplied via `DATABASE_URL=... npm run db:migrate` -> confirmed `[DRILL A EMPTY PASS]` (`requires_verified_parent: true, student_user_id: null`).
  2. **Drill B (Populated Ownership Preservation + Denial Across Rollback/Reapply):** Applied `0065` over pre-cutover rows -> inserted post-cutover `stuB` appointment -> rolled back `0065` -> reassigned `stuA`'s contact to `stuB` and mutated unlinked contact to `stuB` -> inserted rollback-window appointment -> reapplied via `DATABASE_URL=... npm run db:migrate` -> confirmed `[DRILL B POPULATED PASS]` (`preLinkedB = (false, stuB)`, `postApptB = (true, stuB)`, `preReassignA = (true, stuA)`, `preUnlinked = (true, null)`, `rbAppt = (true, null)`) and confirmed both `getNextAppointmentForParentStudent` and `getChildCareTeam` deny `preReassignA` and `preUnlinked` to **both** verified (`VerPB`) and legacy (`LegPB`) guardians of `stuB` while preserving `preLinkedB` and `postApptB`.
- Dropped `anei_v4_mig0065_drill` on completion.

### D. Real-HTTP Playwright E2E Suite (`anei_v4_baseline_test` + ephemeral MinIO + `start-local.ts` on `http://localhost:3000`)
- Command:
  `npx playwright test tests/e2e/family-link-verification.spec.ts --project=chromium --reporter=list`
- Result: **4 passed, 0 failed, 0 skipped** (`14.8s`)
  - Covers all 3 prior Phase 01/02 E2E flows **plus** updated `Phase 03 E2E`: exercises real HTTP `POST /api/admin/crm/contacts/[id]/link` for explicit first association of an unlinked contact (`Dr UnlinkedSpec` + `unlinkedMeetingUrl`) and CRM reassignment from `otherChild` -> `childId` (`Dr ReassignedSpec` + `reassignedMeetingUrl`), plus direct SQL reassignment (`Dr SqlSpec` + `sqlReassignedMeetingUrl`), alongside `childId`'s own established (`Dr OldSpec` + `oldMeetingUrl`) and post-cutover (`Dr NewSpec` + `newMeetingUrl`) appointments; asserts via `/api/care/children/[id]/care-team`, `/fr/parent`, `/ar/parent` (`dir="rtl"`), and `/fr/parent/enfants` that **neither** `VERIFIED_BY_STUDENT` **nor** `LEGACY_UNREVIEWED` guardians of `childId` see `reassignedMeetingUrl` or `sqlReassignedMeetingUrl`, while `VERIFIED_BY_STUDENT` sees `oldMeetingUrl`, `unlinkedMeetingUrl`, and `newMeetingUrl`, with zero horizontal overflow across `[375, 768, 1024, 1280, 1440]`.
- Visual inspection screenshots captured and reviewed (`screenshots/phase-03/` in conversation artifact directory): `phase03_legacy_parent_fr_desktop.png`, `phase03_legacy_parent_ar_desktop.png`, `phase03_legacy_enfants_fr_desktop.png`, `phase03_legacy_parent_fr_mobile.png`, `phase03_verified_parent_fr_desktop.png`, `phase03_verified_enfants_fr_desktop.png`.
- All disposable test containers (`anei-phase03-minio`), `anei_v4_baseline_test`, and `test-results/` were torn down cleanly (`docker ps` confirmed empty).

---

## 3. Remaining Limits & Owner Policy Gates

- **Owner policy boundary preserved:** In accordance with accepted Phase 02 regression expectations (`tests/integration/family-link-verified-policy.test.ts` and `persona-dashboard-authorization.test.ts`), `LEGACY_UNREVIEWED` active links continue to list linked children (`getLinkedStudentsForParent`) and child course progress summary (`getLinkedStudentsProgressForParent`), while new specialist care relationships, new AVS care-team assignments, new/first-associated CRM child appointments, and AI `get_student_progress` require verified family authorization + active `PARENT` persona. Cross-child reassigned CRM contacts never grant appointment access or meeting URLs to either verified or unreviewed guardians of the new child.
- **Checks NOT RUN in this phase:** Live external provider sends/payments/Meta webhooks, full non-family Playwright E2E specs beyond `family-link-verification.spec.ts`, production k6 load testing, and production backup/restore verification.
