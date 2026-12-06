# Phase 03 — Verified Family Authorization for Child-Data Surfaces & Legacy Preservation

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 02 Baseline SHA:** `51590ef4dd12c9188170901ead06259177155d5b` (Phase 02 report commit: `92e8f0609ef9e4f89d1e1d064d5e45cc61535601`)
- **Prior Phase 03 SHA:** `66fc70c39427d1ff00bb3f08610b61e4ee932c19` (prior report commit: `daaa7067fc16f5e6a013224bd576195a7e5a8071`)
- **Tested Phase 03 Implementation SHA:** `453c84849473d550a2e4697f31c9b328764c4a55`
- **Isolated Databases:** Disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` and `anei_v4_mig0065_drill` (on `pgvector/pgvector:0.8.6-pg17`, dropped after verification; shared DB untouched)
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data` on `127.0.0.1:9100` (removed on teardown)

---

## 1. Summary of Phase 03 Changes

1. **Child-Bound Legacy Classification & Reversible `0065` Migration (`drizzle/0065_family_child_data_verified_policy.sql`, `drizzle/rollbacks/0065_family_child_data_verified_policy.down.sql`, `src/server/db/schema.ts`)**
   - Added `requires_verified_parent boolean NOT NULL` and `legacy_student_user_id text REFERENCES "user"("id") ON DELETE RESTRICT` on `appointment`, enforced by `CONSTRAINT "appointment_legacy_student_check" CHECK ("requires_verified_parent" OR "legacy_student_user_id" IS NOT NULL)`.
   - **Pre-`0065` backfill:** Joining against `crm_contact` (`ct.id = a.contact_id`) and `"user"` (`u.id = ct.linked_user_id`), pre-`0065` appointments whose CRM contact already had a valid linked child user at cutover are classified `(requires_verified_parent = false, legacy_student_user_id = ct.linked_user_id)`. Pre-`0065` appointments on unlinked CRM contacts (`linked_user_id IS NULL`) are classified `(requires_verified_parent = true, legacy_student_user_id = NULL)` so linking that contact later never grants legacy access.
   - **Rollback & Reapply (`0065.down.sql` -> `0065.sql`):**
     - `0065.down.sql` snapshots `id`, `requires_verified_parent`, and `legacy_student_user_id` into `_anei_rollback_0065_appt_classification` (alongside `_anei_rollback_0065_avs_classification`) before dropping the check constraint and columns.
     - On reapply, `0065.sql` restores `requires_verified_parent = false` and `legacy_student_user_id = c.legacy_student_user_id` **only** for snapshot rows where `c.requires_verified_parent = false AND c.legacy_student_user_id IS NOT NULL` **and** `crm_contact.linked_user_id` still equals `c.legacy_student_user_id` with a valid `"user"` row. Any snapshot row whose contact was unlinked or reassigned during the rollback window—and every row absent from the snapshot (including empty 0-row snapshots)—fails closed to `(requires_verified_parent = true, legacy_student_user_id = NULL)`.
     - Both rollback snapshot tables are dropped cleanly at the end of reapply, and `requires_verified_parent` defaults to `true` for all new rows on both `avs_student_assignment` and `appointment`.

2. **Explicit Verified-Policy & Reassignment Invalidation on Writes (`src/server/services/appointments.ts`, `src/server/services/learner-appointments.ts`, `src/server/services/crm.ts`, `src/server/services/account-invitations.ts`, `src/server/services/relationships.ts`)**
   - `createAppointment` (`src/server/services/appointments.ts`) and `bookLearnerAppointment` (`src/server/services/learner-appointments.ts`) explicitly persist `requiresVerifiedParent: true, legacyStudentUserId: null`.
   - `createAvsAssignment` and `createSpecialistAssignment` (`src/server/services/relationships.ts`) explicitly persist `requiresVerifiedParent: true`.
   - `linkCrmContactUser` and `unlinkCrmContactUser` (`src/server/services/crm.ts`) and `claimAccountInvitation` (`src/server/services/account-invitations.ts`) immediately revoke legacy appointment exceptions (`requiresVerifiedParent: true, legacyStudentUserId: null`) whenever a CRM contact is unlinked or linked/reassigned to a different child user (`legacyStudentUserId IS NULL` or `legacyStudentUserId != targetUserId`), preventing legacy exceptions from transferring across children even if a contact is later returned to the original child.

3. **Defense-in-Depth Child-Bound Authorization Across Care Team & Dashboard Reads (`src/server/queries/appointments.ts`, `src/server/queries/care-notes-documents.ts`)**
   - `getNextAppointmentForStudent` (`src/server/queries/appointments.ts`) and `getChildCareTeam` (`src/server/queries/care-notes-documents.ts`): when `!includeVerifiedOnly` / `!isVerified` (`LEGACY_UNREVIEWED`), require **both** `eq(appointment.requiresVerifiedParent, false)` **and** `eq(appointment.legacyStudentUserId, studentId)`. Even if a `crm_contact.linked_user_id` row is reassigned directly in SQL without going through CRM services, the legacy appointment never surfaces to another child's unreviewed guardian.
   - `getChildCareTeam` continues filtering `avsStudentAssignment` by `requiresVerifiedParent = false` when `!isVerified`, while returning all active AVS/specialist assignments and appointments (including `meetingUrl`) to verified guardians.
   - `getNextAppointmentForParentStudent(parentUserId, studentUserId)` enforces `canParentAccessStudentWithVerifiedLink` / `canParentAccessStudent` (requiring an active `PARENT` persona plus active link verification tier).

4. **Parent Portal Dashboard & Child Care Dossier UI (`src/app/[locale]/(site)/parent/page.tsx`, `src/components/care/ParentChildCareTeam.tsx`)**
   - `/[locale]/parent` passes `{ includeVerifiedOnly: isVerifiedParentLinkVerificationStatus(link.verificationStatus) }` to `getNextAppointmentForStudent`, renders `Lien historique · Vérification requise` / `رابط قديم · وصول محدود` on `LEGACY_UNREVIEWED` cards (instead of `"PPS Actif"`), and renders safe `http/https` `meetingUrl` links (`Rejoindre` / `رابط الجلسة`) only when an authorized next appointment is returned.
   - `/[locale]/parent/enfants` (`ParentChildCareTeam.tsx`) renders `Lien historique · Accès limité` / `رابط قديم · وصول تاريخي محدود` and per-specialist `nextAppointment` + `meetingUrl` exclusively from the policy-filtered care-team payload.

5. **Preserved Phase 01–02 & Legacy Family Portal Surfaces**
   - All Phase 01 and Phase 02 verified gates and legacy compatibility guarantees remain intact and passing.

---

## 2. Verification Results

All checks below ran cleanly **after** the final implementation and test edit (commit `453c84849473d550a2e4697f31c9b328764c4a55`).

### A. Static, Verification, Unit, Security-Test, Audit, and Build Checks
- Command: `npm run deps:check && npm run verify && npm run check`
  - `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`)
  - `npm run verify` — **PASSED** (`Repository verification passed. 67 migrations found.`)
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors; 3 pre-existing unused-var warnings outside Phase 03)
  - `npm run test:unit` — **396 passed, 0 failed, 0 skipped** (includes updated Phase 03 unit contract assertions in `tests/unit/family-link-verified-policy.test.ts` + all prior Phase 01/02 tests)
  - `npm run test:security` — **75 passed, 0 failed, 0 skipped**
  - `npm run security:audit` — **PASSED** (`Security audit passed across 833 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`418/418` static pages + standalone runtime)

### B. Full Integration Suite (`anei_v4_baseline_test`)
- Command:
  `TEST_DATABASE_URL=postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test DATABASE_URL=postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test npm run test:integration`
- Result: **344 passed, 0 failed, 0 skipped**
  - Covers all prior Phase 01/02/03 integration tests **plus**:
    1. `Phase 03 AVS assignments and student appointments`: verifies child-bound `legacy_student_user_id` + `meetingUrl` preservation on `establishedApptId`, post-cutover blocking across `getChildCareTeam`, `getParentAllChildrenCareSummary`, `getNextAppointmentForStudent`, and `getNextAppointmentForParentStudent`, `VERIFIED_BY_STUDENT` full visibility, `PARENT` persona suspension, and link revocation.
    2. `Phase 03 CRM contact linking & reassignment`: verifies (a) previously unlinked CRM contact linked post-cutover via `linkCrmContactUser`, (b) CRM contact reassigned from `otherStudent` to `targetStudent` via `linkCrmContactUser` (confirming DB reset to `requires_verified_parent = true, legacy_student_user_id = null` and non-restoration if returned to `otherStudent`), and (c) direct SQL `crm_contact.linked_user_id` reassignment bypass attempt—proving `LEGACY_UNREVIEWED` sees neither unauthorized appointments nor `meetingUrl` in dashboard queries or `getChildCareTeam` while `VERIFIED_BY_STUDENT` sees all appointments and `meetingUrl` values.
    3. `Phase 03 migration 0065 regression`: verifies in isolated schemas both empty-table `0065` -> `0065.down.sql` (`0` snapshot rows) -> rollback-window linked-contact appointment & AVS inserts -> reapply (`requires_verified_parent = true, legacy_student_user_id = null`), and populated pre-`0065` backfill (linked contact -> `(false, stuA)`, unlinked contact -> `(true, null)`) -> post-`0065` (`true, null`) -> rollback-window unlinked-contact link + cross-child contact reassignment + rollback-window insert -> reapply (`preLinked = (false, stuA)`, `preReassign = (true, null)`, `preUnlinked = (true, null)`, `postAppt = (true, null)`, `rbAppt = (true, null)`).

### C. Disposable Real-`db:migrate` Empty & Populated `0065` Rollback/Reapply Drills (`anei_v4_mig0065_drill`)
- Executed end-to-end against clean `postgresql://anei:anei@127.0.0.1:5432/anei_v4_mig0065_drill` via `npx tsx --conditions=react-server` invoking real `npm run db:migrate`:
  1. **Drill A (Empty Snapshot):** Applied all **67** migrations -> ran `0065.down.sql` & deleted `0065_family_child_data_verified_policy.sql` from `_anei_schema_migrations` -> inserted linked CRM contact + `ACTIVE` AVS assignment + `SCHEDULED` appointment -> reapplied via `DATABASE_URL=... npm run db:migrate` -> confirmed `[DRILL A EMPTY PASS]` (`requires_verified_parent = true`, `legacy_student_user_id = null`).
  2. **Drill B (Populated Rollback + Unlink/Reassign + Runtime Queries):** Rolled back to pre-`0065`, seeded linked, reassigned, and unlinked contacts + pre-`0065` appointments + guardians -> applied `0065` via `npm run db:migrate` -> added post-cutover appointment -> rolled back with `0065.down.sql`, linked unlinked contact to `stuA`, reassigned `cntReassign` from `stuB` to `stuA`, inserted `rbAppt` -> reapplied via `DATABASE_URL=... npm run db:migrate` -> confirmed `[DRILL B POPULATED PASS]` (`preLinked = (false, stuA)`, `preReassign/preUnlinked/postAppt/rbAppt = (true, null)`) and verified real `getNextAppointmentForParentStudent` and `getChildCareTeam` (including `meetingUrl`) for both `LEGACY_UNREVIEWED` and `VERIFIED_BY_STUDENT`.
- Dropped `anei_v4_mig0065_drill` on completion.

### D. Real-HTTP Playwright E2E Suite (`anei_v4_baseline_test` + ephemeral MinIO + `start-local.ts` on `http://localhost:3000`)
- Command:
  `npx playwright test tests/e2e/family-link-verification.spec.ts --project=chromium --reporter=list`
- Result: **4 passed, 0 failed, 0 skipped** (`16.4s`)
  - Covers all 3 prior Phase 01/02 E2E flows **plus** updated `Phase 03 E2E`: seeds an established child-bound appointment (`Dr OldSpec` + `oldMeetingUrl`), a previously unlinked contact linked after cutover (`Dr UnlinkedSpec` + `unlinkedMeetingUrl`), a contact reassigned from `otherChild` (`Dr ReassignedSpec` + `reassignedMeetingUrl`), and a new post-cutover appointment (`Dr NewSpec` + `newMeetingUrl`); verifies across `/api/care/children/[id]/care-team`, `/fr/parent`, `/ar/parent` (`dir="rtl"`), and `/fr/parent/enfants` that `LEGACY_UNREVIEWED` sees **only** `Dr OldSpec` and `oldMeetingUrl` while `VERIFIED_BY_STUDENT` sees all care-team appointments and `meetingUrl` links, with zero horizontal overflow across `[375, 768, 1024, 1280, 1440]`.
- Visual inspection screenshots captured and reviewed (`screenshots/phase-03/` in conversation artifact directory): `phase03_legacy_parent_fr_desktop.png`, `phase03_legacy_parent_ar_desktop.png`, `phase03_legacy_enfants_fr_desktop.png`, `phase03_legacy_parent_fr_mobile.png`, `phase03_verified_parent_fr_desktop.png`.
- All disposable test containers (`anei-phase03-minio`), `anei_v4_baseline_test`, and `test-results/` were torn down cleanly (`docker ps` confirmed empty).

---

## 3. Remaining Limits & Owner Policy Gates

- **Owner policy boundary preserved:** In accordance with accepted Phase 02 regression expectations (`tests/integration/family-link-verified-policy.test.ts` and `persona-dashboard-authorization.test.ts`), `LEGACY_UNREVIEWED` active links continue to list linked children (`getLinkedStudentsForParent`) and child course progress summary (`getLinkedStudentsProgressForParent`), while new specialist care relationships, new AVS care-team assignments, new/unlinked/reassigned CRM child appointments, and AI `get_student_progress` require verified family authorization + active `PARENT` persona. Narrowing or sunsetting historical `LEGACY_UNREVIEWED` portal reads remains gated on explicit owner instruction.
- **Checks NOT RUN in this phase:** Live external provider sends/payments/Meta webhooks, full non-family Playwright E2E specs beyond `family-link-verification.spec.ts`, production k6 load testing, and production backup/restore verification.
