# Phase 01 — Family Identity, Access, and Revocation Report

## 1. Summary and status

- **Status:** Implemented (Phase 01 complete on isolated local database and isolated standalone Next.js build; live production/staging external mail and restore drills remain `NOT RUN`).
- **Active branch:** `baseline_and_release_readiness` (worktree `/home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness`).
- **Protected & baseline reference SHAs (untouched):**
  - `main`: `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`
  - `redesign-v4`: `3fb47774402219d2f667a665938286c81f4ab39e`
  - Phase 00 starting baseline report commit (`baseline_and_release_readiness`): `867fed478321c3748897762d3d9a97e59fc92f4d` (see [00-baseline/REPORT.md](../00-baseline/REPORT.md))
- **Source SHA tested:** `53786f7bd4c5fb7c110cb30c77c3b6e22927230d`
- **Report commit:** Committed separately after this report is verified on `baseline_and_release_readiness`.
- **Test environment:**
  - Host: Linux, Node.js `v22.23.2`, PostgreSQL client `psql`, Docker `pgvector/pgvector:0.8.6-pg17` (`127.0.0.1:5432`), local Mailpit (`127.0.0.1:1025`/`8025`), Chromium Playwright headless shell.
  - **Isolation:** Forward migration, rollback (`0061_family_link_invitations.down.sql`), synthetic historical backfill validation, `npm run test:integration`, and Playwright E2E + responsive checks all executed against a disposable PostgreSQL database (`anei_v4_baseline_test`, dropped cleanly after verification) and an isolated standalone Next.js server (`http://localhost:3100`). Neither `main`, `redesign-v4`, nor the shared local database was altered.

---

## 2. Baseline and findings

### 2.1 Blocker traced from Phase 00 (`3fb4777` -> fixed in `53786f7`)

1. **Instant unverified existing-account linking (`POST /api/parent/children`):**
   - Previously (`3fb4777`), any user holding an active `PARENT` persona submitting `mode: "existing"` with any known email address could immediately insert or overwrite `parent_student_link` to `status: "ACTIVE"`, automatically insert an `ACTIVE` `STUDENT` persona if absent, reveal `"STUDENT_NOT_FOUND"` on misses, and silently overwrite a previously `"REVOKED"` link back to `"ACTIVE"` via `onConflictDoUpdate`.
   - Fixed in `53786f7`: existing-account linking now creates a `"PENDING"` link (`verificationStatus: "PENDING_APPROVAL"`) and a `72h` HMAC-hashed `parent_link_invitation` bound to `intended_approver_user_id === student_user_id`, returns non-enumerating HTTP `202` (`PENDING_VERIFICATION`), never creates a `STUDENT` persona prior to approval, deduplicates concurrent `PENDING` retries, and permanently blocks retrying a `"REVOKED"` self-service link (`409 LINK_REVOKED`).
2. **Legacy `parent_student_link` row distribution & non-destructive classification:**
   - Pre-implementation aggregate query on local Postgres `anei` confirmed `13` `ACTIVE` links (`12` self-created, of which `2` targeted `@famille.anei.local` synthetic managed profiles and `10` targeted non-synthetic existing emails; `1` admin-created active link) plus `1` `REVOKED` self-created link.
   - Instead of blindly breaking historical families, `drizzle/0061_family_link_invitations.sql` preserves `ACTIVE` access for historical non-synthetic rows while tagging them `link_origin = 'EXISTING_ACCOUNT', verification_status = 'LEGACY_UNREVIEWED'`, classifies `@famille.anei.local` as `'NEW_CHILD' / 'VERIFIED_NEW_CHILD'`, admin-created rows as `'ADMIN' / 'VERIFIED_BY_ADMIN'`, and `REVOKED` rows with `revoked_at` backfill.
3. **Care & messaging authorization gaps closing post-revocation paths:**
   - **Query bypass removed:** `getParentCareRequests` in `src/server/queries/care-relationships.ts` previously fell back to `careRelationship.requestedByUserId === parentUserId`, allowing a revoked requester parent to continue reading care requests after losing their parent link. All care reads, writes, messaging, and document downloads now check centralized `canParentAccessStudent(parentUserId, studentUserId)` (requiring BOTH `parent_student_link.status = 'ACTIVE'` AND active `PARENT` persona) and `resolveCareConversationAccess(callerUserId, conversationId)`.
   - **Care API session assurance & ordering fix:** Ten `/api/care/*` Route Handlers previously called raw `auth.api.getSession` (bypassing `auth_session_assurance`) and `sendCareMessage` checked `READ_ONLY` before confirming caller authorization. All ten routes now enforce `getFreshSession()` (with `hasActivePersona(..., "PARENT")` on `/api/care/children/[id]/*` and `isImpersonationActive` on mutations), and `sendCareMessage` checks caller authorization before inspecting conversation state.

### 2.2 Risks, assumptions, and alternatives considered

- **Alternative considered for legacy ambiguous `ACTIVE` links:** Immediately demoting all non-`@famille.anei.local` self-created links to `PENDING` was rejected because Phase 01 requires preserving legitimate existing family data without blind lockout. Tagging them `LEGACY_UNREVIEWED` retains access while giving guardians/learners visibility and self-service revocation in `/dashboard/profil`, and admin tools auditability.
- **Alternative considered for invitation approval transport:** Requiring possession of the emailed URL token exclusively would lock out learners on local/no-SMTP environments if the email wasn't delivered. Therefore, `respondToParentLinkInvitation` validates `intended_approver_user_id === actorUserId`, rejects unknown/other callers (`403`), verifies the constant-time HMAC-SHA256 digest (`hashParentLinkToken`) whenever `token` is supplied from a link (`?familyToken=...`), and also allows authenticated interactive approval directly inside the learner's assured `/dashboard/profil` UI.
- **Residual note outside Phase 01 scope:** Email delivery of invitation alerts was verified locally via Mailpit SMTP; live external email delivery and production/staging backup-restore exercises remain `NOT RUN`.

---

## 3. Changes and rationale

| Phase 01 Requirement | Implemented Files & Mechanisms | Rationale / Notes |
|---|---|---|
| Schema & reversible backfill | `drizzle/0061_family_link_invitations.sql`, `drizzle/rollbacks/0061_family_link_invitations.down.sql`, `src/server/db/schema.ts`, `src/modules/relationships/domain/permissions.ts` | Additive `link_origin`, `verification_status`, `verified_at/by`, `revoked_at/by` columns on `parent_student_link`; new `parent_link_invitation` table with `parent_link_invitation_pending_unique` partial unique index and non-self/non-approver CHECK constraints; reversible `.down.sql`. |
| Domain-separated token hashing | `src/server/security/invitation-crypto.ts` (`hashParentLinkToken`) | Keyed HMAC-SHA256 with `"parent-link:v1:"` prefix separated from `"invitation:v1:"` and `"otp:v1:"`; raw tokens never stored in PostgreSQL or logs. |
| Pending approval & lifecycle service | `src/server/services/relationships.ts` (`createNewChildProfileLink`, `requestExistingStudentLink`, `respondToParentLinkInvitation`, `cancelParentLinkInvitation`, `revokeParentStudentLink`, hardened `createParentStudentLink`/`setParentStudentLinkStatus`) | Keeps `mode: "new"` managed `@famille.anei.local` flow; enforces `72h` pending invitation for `mode: "existing"`, deduplicates pending retries, grants `STUDENT` persona only on explicit approval, blocks retries on `REVOKED` links (`relationship.parentLink.retry_blocked`), preserves clinical/care history on revocation. |
| Centralized cross-user access & non-disclosing queries | `src/server/queries/relationships.ts` (`canParentAccessStudent`, `getActiveLinkedParentIds`, `resolveCareConversationAccess`, `getParentNonActiveLinkStates`, `getStudentFamilyAccessOverview`), `src/server/queries/care-relationships.ts`, `src/server/queries/care-messaging.ts`, `src/server/queries/care-notes-documents.ts`, `src/server/services/care-relationships.ts`, `src/server/services/care-messaging.ts`, `src/server/services/care-notes-documents.ts` | Persona alone never grants cross-user access; removed `requestedByUserId` bypass; parent care notifications, notes, team summaries, presigned downloads, and conversation messages verify `canParentAccessStudent` live; active guardians & specialists retain access when one guardian is revoked. |
| Real HTTP endpoints & session/mutation hardening | `src/app/api/parent/children/route.ts` (`GET`/`POST`), `src/app/api/parent/children/[id]/route.ts` (`DELETE`), `src/app/api/parent/children/invitations/[id]/cancel/route.ts`, `src/app/api/account/parent-links/route.ts`, `src/app/api/account/parent-links/invitations/[id]/respond/route.ts`, `src/app/api/account/parent-links/[id]/route.ts`, `src/app/api/admin/relationships/parent-links/route.ts`, plus 10 `/api/care/*` routes upgraded to `getFreshSession()` | Enforces `isTrustedMutation`, `getFreshSession()`, `isImpersonationActive`, strict Zod bounds, UUID validation, and `consumeRateLimit` on all mutations (`audit-route-handlers` clean). |
| Bilingual FR/AR RTL Parent & Learner UI | `src/components/parent/AddChildModal.tsx`, `src/components/parent/UnlinkChildButton.tsx`, `src/components/parent/ParentLinkRequestsPanel.tsx`, `src/components/student/LearnerFamilyLinksPanel.tsx`, `src/app/[locale]/(site)/parent/page.tsx`, `src/app/[locale]/(site)/parent/enfants/page.tsx`, `src/app/[locale]/(learner)/dashboard/profil/page.tsx` | Clear pending/expired/declined/cancelled/revoked states with non-disclosing masked target for parents; above-fold pending approval/decline card + active guardian revocation dialog for learners; WCAG `htmlFor`/`id`, `role="dialog"`, Escape/focus return, `>= 44px` touch targets, FR & AR RTL verified at `375, 768, 1024, 1280, 1440` px. |
| Automated regression suite | `tests/unit/family-link-invitations.test.ts`, `tests/integration/family-link-lifecycle.test.ts`, `tests/e2e/family-link-verification.spec.ts` | Covers enums/route contracts, crypto domain separation, DB constraints, pending approval, wrong-actor/wrong-token/expiry/replay/self-link defenses, immediate care/download/open-tab revocation cut-off, multi-guardian continuity, and responsive RTL browser flows. |

---

## 4. Verification table

| Acceptance Criterion / Gate | Status | Command / Method & Exact Evidence |
|---|---|---|
| Dependency baseline | **PASS** | `npm run deps:check` -> `Dependency baseline is consistent.` |
| TypeScript typecheck | **PASS** | `npm run typecheck` (`tsc --noEmit`) -> `0` errors. |
| ESLint | **PASS** | `npm run lint` (`eslint .`) -> `0` errors (`3` pre-existing warnings in unrelated `lesson-media.ts`, `admin-console-redesign.spec.ts`, `admin-sidebar-scroll-and-search.spec.ts`). |
| Security & route audit | **PASS** | `npm run security:audit` -> `Security audit passed across 833 source files and 189 mutating routes.` |
| Unit & security suites | **PASS** | `npm run test` -> `390/390` unit tests passed (`tests/unit/family-link-invitations.test.ts` included), `75/75` security tests passed, `0` skipped. |
| Forward migration `0061`, backfill & rollback | **PASS** | Disposable `anei_v4_baseline_test`: `npm run db:migrate` (`0000`–`0061`), `psql < drizzle/rollbacks/0061_family_link_invitations.down.sql` clean, seeded 5 pre-`0061` synthetic links (`@famille.anei.local`, admin, self-created active, pending, revoked), re-ran `npm run db:migrate` and verified exact `link_origin` / `verification_status` / `verified_at` / `revoked_at` backfill while preserving `ACTIVE` legacy row. |
| Production build | **PASS** | `npm run build` (`npm run check`) -> succeeded cleanly; standalone server built at `.next/standalone/server.js`. |
| Full integration suite (with Phase 01 lifecycle) | **PASS** | `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration` -> **`327/327` passed, `0` failed, `0` skipped** (`125.34s`, includes 4 new suites in `tests/integration/family-link-lifecycle.test.ts`). |
| Real-HTTP & Browser E2E + FR/AR responsive UI | **PASS** | Isolated `PORT=3100` standalone build + `anei_v4_baseline_test`: `tests/e2e/family-link-verification.spec.ts` -> **`1/1` passed (`11.8s`)**. Verified `201`/`202`/`400`/`403`/`404`/`409` real HTTP semantics, no pre-approval `STUDENT` mutation, `>= 44px` touch targets, `scrollWidth <= innerWidth` across `375, 768, 1024, 1280, 1440` px in FR & AR (`dir="rtl"`), immediate open-tab messaging/download/care cut-off, `LINK_REVOKED` retry rejection, and second-guardian/specialist continuity. |
| Live external email & backup/restore verification | **NOT RUN** | Requires authorized external SMTP/production-like staging credentials and backup target outside local sandbox (Mailpit used locally). |

---

## 5. Supporting visual artifacts & reproducible commands

- **Visual verification captures (inspected directly):**
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-01/parent_pending_fr_1440.png`
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-01/parent_pending_fr_375.png`
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-01/parent_pending_ar_1440.png`
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-01/learner_profil_pending_fr_1440.png`
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-01/learner_profil_pending_fr_375.png`
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-01/learner_profil_pending_ar_1440.png`
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-01/learner_profil_active_fr_1440.png`

- **Reproducible local verification sequence:**
  ```bash
  docker exec anei-postgres psql -U anei -d postgres -c "CREATE DATABASE anei_v4_baseline_test;"
  export DB_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test"
  DATABASE_URL="$DB_URL" npm run db:migrate
  npm run deps:check && npm run check
  TEST_DATABASE_URL="$DB_URL" DATABASE_URL="$DB_URL" npm run test:integration
  # Start isolated standalone on PORT=3100 with DATABASE_URL="$DB_URL" and run:
  # TEST_DATABASE_URL="$DB_URL" DATABASE_URL="$DB_URL" npx playwright test tests/e2e/family-link-verification.spec.ts
  docker exec anei-postgres psql -U anei -d postgres -c "DROP DATABASE IF EXISTS anei_v4_baseline_test;"
  ```

---

## 6. Reviewer checkpoints & questions for Codex

1. Should legacy `EXISTING_ACCOUNT / LEGACY_UNREVIEWED` active links eventually have a soft re-verification banner in `/parent` and `/dashboard/profil`, or remain silently active until revoked/reviewed in a later compliance pass?
2. Should `LearnerFamilyLinksPanel` also be linked from a secondary portal's `/profil` route (e.g., for dual-persona adult learners whose `isPrimary` is `TEACHER` or `AVS`) in a future pass?
3. Are you ready to proceed to Phase 02 after reviewing commit `53786f7bd4c5fb7c110cb30c77c3b6e22927230d` and this report?
