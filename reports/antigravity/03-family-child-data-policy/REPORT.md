# Phase 03 — Verified Family Authorization for Child-Data Surfaces & Legacy Preservation

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 02 Baseline SHA:** `51590ef4dd12c9188170901ead06259177155d5b` (Phase 02 report commit: `92e8f0609ef9e4f89d1e1d064d5e45cc61535601`)
- **Tested Phase 03 Implementation SHA:** `66fc70c39427d1ff00bb3f08610b61e4ee932c19`
- **Isolated Database:** Disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` (on `pgvector/pgvector:0.8.6-pg17`, dropped after verification; shared DB untouched)
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data` on `127.0.0.1:9100` (removed on teardown)

---

## 1. Summary of Phase 03 Changes

1. **Migration `0065` & Reversible Rollback (`drizzle/0065_family_child_data_verified_policy.sql`, `drizzle/rollbacks/0065_family_child_data_verified_policy.down.sql`, `src/server/db/schema.ts`)**
   - Added `requires_verified_parent boolean NOT NULL DEFAULT false` on `avs_student_assignment` and `appointment` so all pre-`0065` AVS care-team assignments and student CRM appointments are preserved (`requires_verified_parent = false`) for established `LEGACY_UNREVIEWED` guardians, then switched `ALTER COLUMN requires_verified_parent SET DEFAULT true` on both tables for all new post-cutover records.
   - `0065.down.sql` snapshots per-row `requires_verified_parent` classifications into `_anei_rollback_0065_avs_classification` and `_anei_rollback_0065_appt_classification` before dropping the columns.
   - On reapply of `0065`, existing snapshot classifications are restored and every assignment/appointment absent from the snapshot (`WHERE NOT EXISTS (...)`, including 0-row empty snapshots) is classified as `requires_verified_parent = true`, then both snapshot tables are dropped.

2. **Explicit Verified-Policy Classification on Admin Assignment & Appointment Writes (`src/server/services/relationships.ts`, `src/server/services/appointments.ts`)**
   - `createAvsAssignment` (`src/server/services/relationships.ts`) and `createSpecialistAssignment` explicitly persist `requiresVerifiedParent: true`.
   - `createAppointment` (`src/server/services/appointments.ts`) explicitly persists `requiresVerifiedParent: true`.

3. **Verified-Link Authorization Across Care Team AVS & Student Appointment Reads (`src/server/queries/care-notes-documents.ts`, `src/server/queries/appointments.ts`)**
   - `getChildCareTeam` (`src/server/queries/care-notes-documents.ts`):
     - Filters `avsStudentAssignment` by `requiresVerifiedParent = false` when the guardian holds only a `LEGACY_UNREVIEWED` link (`!isVerified`), while returning both established and new AVS assignments to verified guardians.
     - Filters each care-team specialist's `nextAppointment` query on `appointment` by `requiresVerifiedParent = false` when `!isVerified`, preventing newly scheduled CRM appointments from leaking through an established pre-`0064` specialist link.
     - Adds `verificationStatus` onto `ChildCareSummary` returned by `getParentAllChildrenCareSummary`.
   - `getNextAppointmentForStudent` (`src/server/queries/appointments.ts`):
     - Fails closed to `requiresVerifiedParent = false` unless `{ includeVerifiedOnly: true }` is explicitly passed.
     - Added `getNextAppointmentForParentStudent(parentUserId, studentUserId)`, enforcing `canParentAccessStudentWithVerifiedLink` / `canParentAccessStudent` (requiring an active `PARENT` persona plus active link verification tier).

4. **Parent Portal Dashboard & Child Care Dossier UI (`src/app/[locale]/(site)/parent/page.tsx`, `src/components/care/ParentChildCareTeam.tsx`)**
   - `/[locale]/parent` passes `{ includeVerifiedOnly: isVerifiedParentLinkVerificationStatus(link.verificationStatus) }` to `getNextAppointmentForStudent` and renders an explicit FR/AR status badge (`Lien historique · Vérification requise` / `رابط قديم · وصول محدود`) on `LEGACY_UNREVIEWED` child cards instead of showing `"PPS Actif"` unconditionally.
   - `/[locale]/parent/enfants` (`ParentChildCareTeam.tsx`) displays `Lien historique · Accès limité` / `رابط قديم · وصول تاريخي محدود` for `LEGACY_UNREVIEWED` child dossiers while keeping full RTL/FR parity.

5. **Preserved Phase 02 & Legacy Family Portal Surfaces**
   - All Phase 02 verified gates (`requestCareRelationship`, `acceptCareRelationship`/`declineCareRelationship` atomic transition & revocation coordination, same-child isolation across specialist care relationships/notes/docs/downloads/conversations, `0064` empty & populated rollback preservation, and AI `get_student_progress` active-`PARENT`+verified check) remain intact and passing.
   - Pre-existing `LEGACY_UNREVIEWED` links retain access to linked student listings, course progress overview, pre-cutover specialist/AVS care-team assignments, pre-cutover appointments, shared notes/documents, and established conversation messaging.

---

## 2. Verification Results

### A. Static, Verification, Unit, Security-Test, Audit, and Build Checks
- Post-commit (`66fc70c39427d1ff00bb3f08610b61e4ee932c19`):
  - `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`)
  - `npm run verify` — **PASSED** (`Repository verification passed. 67 migrations found.`)
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors; 3 pre-existing unused-var warnings outside Phase 03)
  - `npm run test:unit` — **396 passed, 0 failed, 0 skipped** (includes new Phase 03 unit contract test + all prior Phase 01/02 tests)
  - `npm run security:audit` — **PASSED** (`Security audit passed across 833 source files and 189 mutating routes.`)
- Same source/migration/test tree prior to E2E selector tweaks (`npm run check`):
  - `npm run test:security` — **75 passed, 0 failed, 0 skipped**
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`418/418` static pages + standalone runtime)

### B. Full Integration Suite (`anei_v4_baseline_test`)
- Command:
  `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration`
- Result: **343 passed, 0 failed, 0 skipped**
  - Includes all 8 Phase 02 tests in `tests/integration/family-link-verified-policy.test.ts` (including empty & populated `0064` rollback/reapply regression, atomic accept/decline overlap, same-child isolation, revocation coordination, and AI active-`PARENT` check) **plus 2 new Phase 03 tests**:
    1. `Phase 03 AVS assignments and student appointments`: verifies `LEGACY_UNREVIEWED` keeps established AVS + established specialist + established appointment (`+2d`) while excluding newly created `createAvsAssignment` and `createAppointment` (`+1d`) across `getChildCareTeam`, `getParentAllChildrenCareSummary`, `getNextAppointmentForStudent` (fail-closed default), `getNextAppointmentForParentStudent`, `VERIFIED_BY_STUDENT` co-linked guardian visibility, `PARENT` persona suspension, and link revocation.
    2. `Phase 03 migration 0065 regression`: verifies in isolated schemas both empty-table `0065` -> `0065.down.sql` (`0` snapshot rows) -> rollback-window `ACTIVE` AVS & `SCHEDULED` appointment inserts -> reapply (`requires_verified_parent = true`, snapshots dropped), and populated pre-`0065` (`false`) / post-`0065` (`true`) / rollback-window (`true`) preservation across `0065` -> `0065.down.sql` -> reapply.

### C. Disposable Real-`db:migrate` `0065` Empty-Snapshot Drill (`anei_v4_baseline_test`)
- Migrated empty `anei_v4_baseline_test` across all **67** SQL files (`0000`–`0065`), ran `drizzle/rollbacks/0065_family_child_data_verified_policy.down.sql`, removed `0065_family_child_data_verified_policy.sql` from `_anei_schema_migrations`, confirmed `avs_snap_rows = 0` and `appt_snap_rows = 0`, inserted `d3_empty_avs` (`ACTIVE`) and `d3_empty_appt` (`SCHEDULED`) during the rollback window, and reapplied via `DATABASE_URL=... npm run db:migrate`.
- Verified `d3_empty_avs.requires_verified_parent = true`, `d3_empty_appt.requires_verified_parent = true`, and both `_anei_rollback_0065_*` snapshot tables dropped.

### D. Real-HTTP Playwright E2E Suite (`anei_v4_baseline_test` + ephemeral MinIO + `start-local.ts` on `http://localhost:3000`)
- Command:
  `npx playwright test tests/e2e/family-link-verification.spec.ts --project=chromium --reporter=list`
- Result: **4 passed, 0 failed, 0 skipped** (`13.7s`), verified on the exact final E2E code matching `66fc70c39427d1ff00bb3f08610b61e4ee932c19`:
  - Covers all 3 prior Phase 01/02 E2E flows **plus** `Phase 03 E2E`: verifies `/api/care/children/[id]/care-team`, `/fr/parent`, `/ar/parent` (`dir="rtl"`), and `/fr/parent/enfants` (`Équipe de suivi & AVS`) preserve pre-cutover AVS & appointments (`Dr OldSpec`, `Ines OldAvs`) for `LEGACY_UNREVIEWED` while excluding post-cutover `Dr NewSpec` and `Karim NewAvs`, confirms `VERIFIED_BY_STUDENT` receives the new appointment & AVS, and passes zero horizontal overflow across `[375, 768, 1024, 1280, 1440]`.
- Visual inspection screenshots captured and reviewed (`screenshots/phase-03/` in conversation artifact directory): `phase03_legacy_parent_fr_desktop.png`, `phase03_legacy_parent_ar_desktop.png`, `phase03_legacy_enfants_fr_desktop.png`, `phase03_legacy_parent_fr_mobile.png`, `phase03_verified_parent_fr_desktop.png`.
- All disposable test containers (`anei-phase3-e2e-minio`), `anei_v4_baseline_test`, and `test-results/` were torn down cleanly.

---

## 3. Remaining Limits & Owner Policy Gates

- **Owner policy boundary preserved:** In accordance with accepted Phase 02 regression expectations (`tests/integration/family-link-verified-policy.test.ts` and `persona-dashboard-authorization.test.ts`), `LEGACY_UNREVIEWED` active links continue to list linked children (`getLinkedStudentsForParent`) and child course progress summary (`getLinkedStudentsProgressForParent`), while new specialist care relationships, new AVS care-team assignments, new CRM child appointments, and AI `get_student_progress` require verified family authorization + active `PARENT` persona. Narrowing or sunsetting historical `LEGACY_UNREVIEWED` portal reads remains gated on explicit owner instruction.
- **Checks NOT RUN in this phase:** Live external provider sends/payments/Meta webhooks, full non-family Playwright E2E specs beyond `family-link-verification.spec.ts`, production k6 load testing, and production backup/restore verification.
