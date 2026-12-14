# Phase 11 Report — Portals

- **Branch:** `feat/r2-quiz-course-experience`
- **Starting Phase 10 Report Commit SHA:** `106b34bcdc19b00e423e0f474580c912d8d7e7a7`
- **Tested Implementation Commit SHA:** `4bb602240a7b04f09f9ba9b001e74a2c74bbff4f` (`feat(portals): complete Phase 11 portal guards, scoped views, and E2E verification` — `28 files changed, 1989 insertions(+), 46 deletions(-)`)
- **Report Commit:** Committed separately on `feat/r2-quiz-course-experience` immediately after `4bb602240a7b04f09f9ba9b001e74a2c74bbff4f` (touching only this report).
- **Protected Branch Boundaries:** `main` (`258c3ad2b0949c41d4c0d993c0273874b8d17d1f`) and `redesign-v4` (`3fb47774402219d2f667a665938286c81f4ab39e`) remain untouched.
- **Deployment & Feature Flags:** Stopped after Phase 11 before Phase 12. No deployment or merge was performed. `ENABLE_AI` and `ENABLE_MCP` remain disabled by default.

---

## 1. Documentation Conflict Resolution & Scope Note

- [`docs/premium/PHASE11_IDENTITY_ASSURANCE_HANDOFF.md`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/docs/premium/PHASE11_IDENTITY_ASSURANCE_HANDOFF.md) describes an older identity assurance / OTP / password-recovery milestone referencing migrations `0000`–`0016`, whereas the live schema already includes `0017_identity_assurance_profile.sql` through `0072_ai_tool_approval_ui_reconcile.sql`.
- Per task scope, identity assurance was **not** re-implemented. Phase 11 followed the canonical [`docs/premium/ROADMAP.md`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/docs/premium/ROADMAP.md) (Phase 11 — Portals) and [`docs/premium/PERSONA_CAPABILITY_MATRIX.md`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/docs/premium/PERSONA_CAPABILITY_MATRIX.md).

---

## 2. Pre-Implementation Verification Baseline (`106b34bc`)

Before editing Phase 11 code, the Phase 10 database-backed suites were re-verified on disposable loopback PostgreSQL:

| Check | Command | Result |
| --- | --- | --- |
| AI enabled real-HTTP E2E | `ANEI_E2E_JSON_DIR=/tmp/anei-p11-pre-e2e npm run test:e2e:ai-routes-enabled` | **PASS** — `1 passed (5.9s)` |
| Isolated PG migrations + full integration suite | `npm run db:migrate && npm run test:integration` against ephemeral `anei_p11_pre_*` DB | **PASS** — `377 passed`, `0 failed`, `0 skipped` (`131304.41ms`) |

---

## 3. Architecture Decisions & Reused Components

No new database tables, migrations, or API endpoints were added:

1. **Canonical single portals preserved (zero parallel dashboards):**
   - Preserved existing canonical portal workspaces: `/dashboard` (`STUDENT`), `/teacher` (`TEACHER`), `/avs/espace` (`AVS`), `/parent` (`PARENT`), `/specialist` (`SPECIALIST`), and `/organization` (`ORGANIZATION`), reusing existing server query modules (`relationships.ts`, `teacher-assignments.ts`, `organizations.ts`, `cohorts.ts`, `crm.ts`, `care-relationships.ts`, `appointments.ts`, `persona-profiles.ts`) and shared [`PersonaShell`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/components/PersonaShell.tsx) / [`PersonaPages`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/components/PersonaPages.tsx).
   - Added [`/[locale]/portal`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/portal/page.tsx) and `/[locale]/portal/{student,teacher,avs,parent,specialist,organization,organization/[orgId]}` (`force-dynamic`) entry points that run `requireUser()`, `requirePersona()`, and `requireOrgMembership()` **server-side before rendering any DOM or nav** and redirect authorized users to their canonical single portal (`/[locale]/dashboard?view=learner` for multi-persona `STUDENT`, `/[locale]/avs/espace`, etc.). Updated [`portalPrefixes`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/layout.tsx#L26) to exclude public header/footer chrome on `/[locale]/portal`.
2. **Server-side `requirePersona()` & `requireOrgMembership()` hardening:**
   - Added pure evaluators [`requirePersonaCheck`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/domain/permissions.ts#L92-L117) and [`requireOrgMembershipCheck`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/domain/permissions.ts#L129-L139).
   - Exported [`requirePersona`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/auth/session.ts#L226) (`requireActivePersona` alias delegating to `requirePersonaCheck`) and [`requireOrgMembership`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/auth/session.ts#L234-L253) (verifies authenticated assured session, non-admin route separation, active organization `status === "ACTIVE"`, active membership `status === "ACTIVE"`, and minimum `OrganizationRole`, calling `notFound()` on non-members/suspended orgs to prevent tenant enumeration).
   - Hardened [`getOwnOrganizationMembership`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/organizations.ts#L15-L32) and [`getUserOrganizationMemberships`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/organizations.ts#L45-L58) to join and require `organization.status === "ACTIVE"`.
3. **Completed missing roadmap portal screens & repaired dead links:**
   - **Teacher Cohorts (`/teacher/cohortes`):** Added course-assignment-scoped [`getAssignedCohortsWithRosterForTeacher`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/teacher-assignments.ts#L96-L145) (batched single roster query, strictly anchored to active `teacher_course_assignment` rows so unassigned courses in the same organization are never exposed), [`cohortes/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/teacher/cohortes/page.tsx), and wired the nav entry in [`teacher/layout.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/teacher/layout.tsx).
   - **Repaired `/specialist/patients` dead notification link:** [`care-relationships.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/care-relationships.ts#L715-L725) links to `/specialist/patients`; implemented [`patients/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/specialist/patients/page.tsx) reusing `getAssignedStudentsForSpecialist`, `getSpecialistCaseload`, and `getUpcomingAppointmentsForAssignee` with direct messaging links (`/specialist/messages/[conversationId]`), and added it to [`specialist/layout.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/specialist/layout.tsx).
   - **Organization `[orgId]` tenant workspace:** Added [`[orgId]/layout.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/organization/%5BorgId%5D/layout.tsx) and [`[orgId]/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/organization/%5BorgId%5D/page.tsx), enforcing `ORGANIZATION` persona + `requireOrgMembership(locale, orgId, "VIEWER")` before querying cohorts (`VIEWER`+), active members + CRM contacts/pipelines (`STAFF`+), and teacher course assignments (`MANAGER`+). Linked each organization panel on [`organization/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/organization/page.tsx#L54-L60) to `/[locale]/organization/${organization.id}`.
4. **Bilingual FR/AR RTL, contrast, and responsive polish from browser inspection:**
   - Added [`PersonaLocaleSwitch`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/components/PersonaLocaleSwitch.tsx) using full-document `<a href>` navigation so `RootLayout` updates `<html lang dir="rtl|ltr">` properly across FR/AR switches, integrated in both sidebar and mobile top bar of [`PersonaShell`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/components/PersonaShell.tsx).
   - Fixed a CSS leakage defect caught via `375px` Arabic RTL screenshot inspection where `.student-signout span { display: none; }` hid the mobile/narrow-tablet sign-out label inside `.persona-experience` ([`globals.css`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/globals.css#L562-L567)).
   - Increased mobile bottom-tab minimum width (`min-w-[4.75rem]`, `shrink-0`) in [`PersonaNavigation`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/components/PersonaNavigation.tsx#L41-L45) so adjacent French tabs (`Consultations`, `Interventions`) remain cleanly separated at `375px`.

---

## 4. Changed & Added Files (`106b34bc..4bb60224`)

- Modified (`12`):
  - [`src/modules/personas/domain/permissions.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/domain/permissions.ts)
  - [`src/server/auth/session.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/auth/session.ts)
  - [`src/server/queries/organizations.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/organizations.ts)
  - [`src/server/queries/teacher-assignments.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/teacher-assignments.ts)
  - [`src/modules/personas/components/PersonaShell.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/components/PersonaShell.tsx)
  - [`src/modules/personas/components/PersonaNavigation.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/components/PersonaNavigation.tsx)
  - [`src/modules/personas/components/PersonaPages.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/components/PersonaPages.tsx)
  - [`src/app/globals.css`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/globals.css)
  - [`src/app/[locale]/(site)/layout.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/layout.tsx)
  - [`src/app/[locale]/(site)/teacher/layout.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/teacher/layout.tsx)
  - [`src/app/[locale]/(site)/specialist/layout.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/specialist/layout.tsx)
  - [`src/app/[locale]/(site)/organization/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/organization/page.tsx)
- Created (`16`):
  - [`src/modules/personas/components/PersonaLocaleSwitch.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/personas/components/PersonaLocaleSwitch.tsx)
  - [`src/app/[locale]/(site)/teacher/cohortes/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/teacher/cohortes/page.tsx)
  - [`src/app/[locale]/(site)/specialist/patients/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/specialist/patients/page.tsx)
  - [`src/app/[locale]/(site)/organization/[orgId]/layout.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/organization/%5BorgId%5D/layout.tsx)
  - [`src/app/[locale]/(site)/organization/[orgId]/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/%28site%29/organization/%5BorgId%5D/page.tsx)
  - [`src/app/[locale]/portal/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/portal/page.tsx)
  - [`src/app/[locale]/portal/student/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/portal/student/page.tsx)
  - [`src/app/[locale]/portal/teacher/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/portal/teacher/page.tsx)
  - [`src/app/[locale]/portal/avs/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/portal/avs/page.tsx)
  - [`src/app/[locale]/portal/parent/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/portal/parent/page.tsx)
  - [`src/app/[locale]/portal/specialist/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/portal/specialist/page.tsx)
  - [`src/app/[locale]/portal/organization/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/portal/organization/page.tsx)
  - [`src/app/[locale]/portal/organization/[orgId]/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/portal/organization/%5BorgId%5D/page.tsx)
  - [`tests/unit/phase11-portals.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/unit/phase11-portals.test.ts)
  - [`tests/integration/phase11-portals.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/phase11-portals.test.ts)
  - [`tests/e2e/phase11-portals.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/phase11-portals.spec.ts)

---

## 5. Acceptance Matrix

| Requirement | Status & Evidence |
| --- | --- |
| Independent portals (`teacher`, `avs`, `parent`, `specialist`, `organization`, `student`) without parallel dashboards | **PASS** — Reused canonical single portals, added guarded `/[locale]/portal/*` routers + `/teacher/cohortes` + `/specialist/patients` + `/organization/[orgId]`. |
| Server-side `requirePersona()` & `requireOrgMembership()` at entry/layout before rendering | **PASS** — Verified in unit route contracts ([`phase11-portals.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/unit/phase11-portals.test.ts)), integration ([`phase11-portals.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/phase11-portals.test.ts)), and E2E ([`phase11-portals.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/phase11-portals.spec.ts)). |
| No self-elevation via profile edits or URL; only `SUPER_ADMIN` changes account types | **PASS** — Verified `PATCH /api/account/profile` (`400`) and non-admin `PATCH /api/admin/users/[id]/personas` (`403`) in E2E + integration (`updateLearnerProfile` / `hasAdminPermission("personas.manage")`). |
| Strict organization, role, course-teacher, parent-child, AVS-student, and specialist-patient data scoping | **PASS** — Verified cross-org 404 UI/zero-leak, `SUSPENDED` org denial, `VIEWER` vs `OWNER` PII/CRM gating, same-org cross-teacher cohort isolation, and 1:1 user relationship scoping across PG integration & E2E. |
| Distinct public / LMS / Admin experiences; dead links repaired | **PASS** — `(site)/layout.tsx` isolates portals; `/specialist/patients` implemented cleanly for [`care-relationships.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/care-relationships.ts#L715-L725). |
| FR & AR parity, true RTL, responsive (`375`, `768`, `1024`, `1280`, `1440px`), keyboard focus, reduced motion | **PASS** — Verified programmatically across all 5 widths (`scrollWidth <= clientWidth`), `Tab` focus movement, `prefers-reduced-motion: reduce`, `<html lang="ar" dir="rtl">`, and visual inspection of 12 screenshots. |

---

## 6. Verification Commands & Counts (Final State `4bb60224`)

All checks below ran cleanly after the final code edit against disposable loopback PostgreSQL, Redis, MinIO, and Mailpit services:

| Check | Command | Outcome & Counts |
| --- | --- | --- |
| Dependency consistency | `npm run deps:check` | **PASS** (`0` issues) |
| TypeScript | `npm run typecheck` (`npm run check`) | **PASS** (`tsc --noEmit`, `0` errors) |
| ESLint | `npm run lint` (`npm run check`) | **PASS** (`0` errors) |
| Unit tests | `npm run test:unit` (`npm run check`) | **PASS** — `414 passed`, `0 failed`, `0 skipped` (`7` suites) |
| Security tests | `npm run test:security` (`npm run check`) | **PASS** — `83 passed`, `0 failed`, `0 skipped` |
| Static security audit | `npm run security:audit` (`npm run check`) | **PASS** |
| Production build & standalone prep | `npm run build` (`npm run check`) | **PASS** |
| Full DB migrations & integration suite | `npm run db:migrate && npm run test:integration` (disposable `anei_p11_finint_*` PG DB) | **PASS** — `380 passed`, `0 failed`, `0 skipped` (`135105.23ms`) |
| Full E2E (`mobile-chromium`) | `npm run test:e2e:full` | **PASS** — `109 passed`, `0 failed`, `0 skipped` (`221067ms`) |
| Full E2E (`chromium` desktop) | `bash scripts/run-full-e2e.sh --project chromium` | **PASS** — `109 passed`, `0 failed`, `0 skipped` (`214336ms`). *(Note: an earlier combined `run-full-e2e.sh` run hit two transient 6-worker concurrency failures on `chromium` only — `assessment-experience.spec.ts:112` 5s row wait and `family-link-verification.spec.ts:171` `ECONNRESET`, with 1 skip inside that prior `chromium` batch; `mobile-chromium` passed `109/109` in the same run, and `--project chromium` re-run passed `109/109` with zero failures/skips on identical unedited code.)* |
| Real-HTTP `ENABLE_AI=true` E2E | `npm run test:e2e:ai-routes-enabled` | **PASS** — `1 passed`, `0 failed`, `0 skipped` (`5.7s`) |
| Degraded reporting E2E | `npm run test:e2e:reporting-degraded` | **PASS** — `1 passed`, `0 failed`, `0 skipped` (`9.4s`) |

---

## 7. Inspected Screenshots (`1440px` Desktop & `375px` Mobile, FR & AR RTL)

All screenshots were captured during `phase11-portals.spec.ts` runs and visually inspected in [`/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-11/`](file:///home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-11):

- `teacher-cohortes-fr-desktop-chromium.png` / `teacher-cohortes-ar-rtl-desktop-chromium.png`
- `teacher-cohortes-fr-mobile-mobile-chromium.png` / `teacher-cohortes-ar-rtl-mobile-mobile-chromium.png`
- `specialist-patients-fr-desktop-chromium.png` / `specialist-patients-ar-rtl-desktop-chromium.png`
- `specialist-patients-fr-mobile-mobile-chromium.png` / `specialist-patients-ar-rtl-mobile-mobile-chromium.png`
- `organization-tenant-fr-desktop-chromium.png` / `organization-tenant-ar-rtl-desktop-chromium.png`
- `organization-tenant-fr-mobile-mobile-chromium.png` / `organization-tenant-ar-rtl-mobile-mobile-chromium.png`

---

## 8. Remaining Limits & Non-Goals

- **Next.js App Router streamed `notFound()` status code:** Because `src/app/[locale]/loading.tsx` and `src/app/[locale]/(site)/loading.tsx` establish streaming Suspense boundaries, unauthorized cross-organization/suspended-organization visits render `SiteNotFound` (`Page introuvable`, `<meta name="robots" content="noindex" />`, zero tenant data) cleanly while the streamed HTTP header is already `200` on some browser navigations. REST endpoints (`/api/organizations/[id]`) return literal HTTP `404`.
- **Live external services & production load:** Live Cloudflare R2/Stream, WhatsApp Cloud API, OpenAI/Azure OpenAI providers, and multi-node production load testing remain **NOT RUN** (verification used disposable loopback PG, Redis, MinIO, Mailpit, and Playwright).
- **Phase 12 boundary:** Organization CRM workspaces remain intentionally untouched for Phase 12.
