# Phase 13 Report — Analytics

- **Branch:** `feat/r2-quiz-course-experience`
- **Starting SHA (Phase 12 Report Commit):** `4e9a40b3842302080696a19955a9de466b05f580` (Phase 12 tested implementation: `6db4974b9713e4c6d2078ccb39b90e754e072dea`)
- **Tested Implementation Commit SHA:** `103d2b0909e63237a01721d9da932797f207c9d9` (`feat(analytics): implement Phase 13 cross-domain analytics endpoints, org scoping, and FR/AR Admin Console UI` — `18 files changed, 4275 insertions(+)`)
- **Report Commit:** Committed separately immediately after `103d2b0909e63237a01721d9da932797f207c9d9` (touching only `reports/antigravity/13-analytics/REPORT.md`).
- **Protected Branch Boundaries:** `main` (`258c3ad2b0949c41d4c0d993c0273874b8d17d1f`) and `redesign-v4` (`3fb47774402219d2f667a665938286c81f4ab39e`) remain untouched.
- **Worktree / Deployment Posture:** Stopped after Phase 13, before Phase 14. Clean working tree aside from Phase 13 commits. No deploy, merge, production data access, live WhatsApp send, or AI/MCP flag change (`ENABLE_AI` and `ENABLE_MCP` remain disabled by default).

---

## 1. Roadmap Comparison & Design Scope Decisions

Comparing against `docs/premium/ROADMAP.md` (Phase 13 — Analytics):
- **Delivered:**
  - Read-only `GET /api/admin/analytics`, `/api/admin/analytics/funnel`, `/api/admin/analytics/cohorts`, and `/api/admin/analytics/usage` endpoints aggregating directly in PostgreSQL.
  - Cross-domain coverage across CRM intake -> appointments -> assessments -> admissions -> invitations -> cohort enrollments, cohort completion + certification, and organization usage + daily trend.
  - Organization-scoped isolation enforced in SQL before aggregation, with global cross-organization scope restricted strictly to `SUPER_ADMIN`.
  - Admin Console workspace inside `AdminShell` (`/[locale]/admin/analytics`), linked from `Pilotage > Analytics` and cross-linked from `/[locale]/admin/crm/[orgId]/reports`, without duplicating existing `/admin` overview, `/admin/learning`, `/admin/marketing`, or `/admin/crm/[orgId]/reports`.
- **Omitted Schema / Materialized Views (with Measured Rationale):**
  - **No new tables, materialized views (`CREATE MATERIALIZED VIEW`), or extra indexes** were added. `EXPLAIN (ANALYZE, BUFFERS)` measurements on representative funnel, cohort, and daily usage queries confirmed index-backed scans (`crm_contact_created_idx`, `cohort_org_course_idx`, `cohort_membership_cohort_idx`, `enrollments_pkey`, `crm_contact_activity_contact_idx`) executing in `0.025 ms`, `0.144 ms`, and `0.267 ms` respectively. Live SQL aggregation guarantees immediate read accuracy with zero refresh lag, zero cache staleness, and zero schema rollback surface.
- **Stage-to-Stage Historical Conversion Omitted / Reframed:**
  - `crm_contact.current_stage_id` stores only current mutable state; while `crm_contact_activity` records `STAGE_CHANGED` transitions (`metadata: { from, to }`), not every contact creation or stage assignment passes through sequential pipeline stages (admissions, appointments, and enrollments can also progress independently). Rather than fabricating stage-to-stage conversion percentages from current snapshots, Phase 13 exposes:
    1. strictly subset-bounded milestone reach rates over active contacts created in `[start, end)` (`withBookedAppointment`, `withCompletedAppointment`, `withCompletedAssessment`, `withAcceptedAdmission`, `withConsumedInvitation`, `withOrgEnrollment`),
    2. persisted within-entity transition rates (`appointments`, `assessments`, `admissions`, `invitations`), and
    3. an explicitly labeled **Current Pipeline Stage Snapshot** paired with recorded `STAGE_CHANGED` event counts in window.

---

## 2. Metric Dictionary (Grounded in Actual Schema & Transitions)

All time-windowed predicates use **half-open UTC intervals `[startUtc, endUtc)`** resolved from whole calendar dates in the selected documented timezone (`Africa/Tunis` UTC+1 default, or `UTC`), validated by [`filters.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/analytics/domain/filters.ts) (presets `7d | 30d | 90d | 365d` or bounded `custom` up to `366` inclusive calendar days).

| Metric Group | Metric | Source Tables & Columns | Unit | Numerator | Denominator | Included / Excluded States | Window & Timezone |
|---|---|---|---|---|---|---|---|
| Funnel Cohort | Intake-to-Enrollment Milestone Progression | `crm_contact` (`id, organization_id, status, linked_user_id, created_at`), `appointment`, `assessment`, `admission`, `account_invitation`, `crm_contact_activity`, `enrollments`, `cohort_membership`, `cohort` | Distinct CRM contacts (`crm_contact.id`) | Distinct contacts in denominator reaching milestone before `endUtc`: booked non-`CANCELLED` appt (`appointment.created_at < endUtc`), `COMPLETED` appt, `COMPLETED` assessment, `ACCEPTED` admission, `CONSUMED` invitation, or org enrollment (`COURSE_ENROLLED` activity `< endUtc` or `cohort_membership -> cohort.organization_id = c.organization_id` with non-`cancelled` enrollment `< endUtc`) | `crm_contact` in org scope with `status = 'ACTIVE'` and `created_at >= startUtc AND created_at < endUtc` | `ARCHIVED` contacts excluded from cohort & counted separately (`archivedContactsCreatedExcluded`); `CANCELLED` appointments & `cancelled` enrollments excluded; cross-org enrollments excluded by `ch.organization_id = ac.organization_id` | Cohort anchor: `[startUtc, endUtc)` in `Africa/Tunis` or `UTC`; downstream milestone cut-off `< endUtc` |
| Funnel Entities | Appointment Completion Rate | `appointment` (`id, organization_id, status, created_at`) | Appointments | `status = 'COMPLETED'` among window-created rows | Non-cancelled appointments created in `[startUtc, endUtc)` (`totalCreated - cancelled`) | `CANCELLED` excluded from denominator & reported separately; `null` when `0` | `appointment.created_at in [startUtc, endUtc)` |
| Funnel Entities | Assessment Completion Rate | `assessment` (`id, organization_id, status, created_at`) | Assessments | `status = 'COMPLETED'` among window-created rows | All assessments created in `[startUtc, endUtc)` | `DRAFT` vs `COMPLETED` explicitly shown; `null` when `0` | `assessment.created_at in [startUtc, endUtc)` |
| Funnel Entities | Admission Acceptance Rate | `admission` (`id, organization_id, decision, decided_at, created_at`) | Admissions | `decision = 'ACCEPTED'` with `decided_at` in window | Decided admissions (`ACCEPTED + REJECTED`) with `decided_at` in window | `PENDING` admissions created in window counted separately; excluded from decided denominator | `admission.decided_at in [startUtc, endUtc)` |
| Funnel Entities | Invitation Activation Rate | `account_invitation` (`id, organization_id, status, created_at`) | Invitations | `status = 'CONSUMED'` created in window | Non-revoked invitations created in window (`totalCreated - revoked`) | `REVOKED` excluded from denominator & reported separately | `account_invitation.created_at in [startUtc, endUtc)` |
| Funnel Snapshot | Current Pipeline Stage Distribution & Recorded Moves | `crm_pipeline`, `crm_pipeline_stage`, `crm_contact.current_stage_id`, `crm_contact_activity` (`type = 'STAGE_CHANGED'`) | Contacts / Activity events | Current `ACTIVE` contacts per stage (capped 50 rows); total `STAGE_CHANGED` events + distinct contacts moved | N/A (snapshot + event count) | `ARCHIVED` contacts excluded; explicitly labeled current snapshot | Snapshot current; `STAGE_CHANGED` in `[startUtc, endUtc)` |
| Cohort Completion | Overall & Per-Cohort Completion Rate | `cohort` (`id, organization_id, course_id, status, capacity, created_at`), `cohort_membership` (`cohort_id, enrollment_id, created_at`), `enrollments` (`id, user_id, course_id, status, progress_percent, enrolled_at, completed_at`), `courses`, `certificates` | Enrollments in cohorts | `enrollments.status = 'completed'` AND `coalesce(completed_at, enrolled_at) < endUtc` (matching real completion rule in `progress.ts` & `learning-assessments.ts`; passing quizzes / lesson views alone with `status = 'active'` never counts) | Non-cancelled cohort enrollments (`enrollments.status IN ('active','completed')` with `cm.created_at < endUtc`) | `cohort.status = 'ARCHIVED'` excluded & counted separately (`cohortsArchivedExcluded`); `enrollments.status = 'cancelled'` excluded & counted separately (`cancelledEnrollmentsExcluded`); `null` when denominator is `0`; summary computed across all org cohorts even when table is capped at 50 rows | Roster bounded `< endUtc`; `enrollmentsInWindow` / `completionsInWindow` filtered to `[startUtc, endUtc)` |
| Cohort Completion | Certificates Issued for Cohort Members | `certificates` (`id, user_id, course_id, issued_at`) | Cohort member enrollments | Non-cancelled cohort enrollments with matching `(user_id, course_id)` certificate `issued_at < endUtc` | N/A | Cancelled cohort enrollments excluded | `issued_at < endUtc` |
| Org Usage | Active Staff Contributor Adoption | `organization_membership` (`id, organization_id, user_id, role, status`), `crm_contact_activity`, `appointment_event` | Active membership seats | Distinct `ACTIVE` `organization_membership.id` appearing as `actor_user_id` on same-org `crm_contact_activity` or `appointment_event` inside `[startUtc, endUtc)` | Distinct `ACTIVE` `organization_membership.id` in scope | `REVOKED` memberships excluded & counted separately (`revokedMembersExcluded`); `null` when `0` active members | Activity timestamps in `[startUtc, endUtc)` |
| Org Usage | Operational Activity & Daily Trend | `crm_contact_activity`, `appointment_event`, `appointment`, `assessment`, `admission`, `whatsapp_message`, `crm_broadcast`, `crm_automation_run`, `cohort_membership`, `enrollments` | Persisted events / daily calendar buckets | Daily buckets (`generate_series`) mapped in selected IANA timezone (`(ts AT TIME ZONE $tz)::date`); WhatsApp outbound success = `(SENT + DELIVERED + READ) / (SENT + DELIVERED + READ + FAILED)` | Same-org records in `[startUtc, endUtc)` | `crm_broadcast.status = 'CANCELLED'` excluded; queued WhatsApp excluded from success/failure denominator | `[startUtc, endUtc)` bucketed in `Africa/Tunis` or `UTC` |

No learner or child personal fields (`first_name`, `last_name`, `email`, phone numbers) are selected or returned by any Phase 13 analytics query or UI surface.

---

## 3. Architecture, Authorization & Changed Files

### 3.1 Authorization Boundaries ([`admin-analytics-auth.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/admin-analytics-auth.ts))
1. **Platform session gate:** `getAdminSessionFor("overview.read")` (API routes) / `requireAdminPermission(locale, "overview.read")` (Admin Console page), plus explicit `overview.read`, `crm.read`, and `learning.read` checks inside `authorizeAdminAnalyticsAccess`. Plain `USER` accounts and unauthenticated requests are denied `403`.
2. **Global cross-organization boundary:** `organizationId` omitted or `organizationId === "all"` is permitted **exclusively** for `platformRole === "SUPER_ADMIN"`. Any non-`SUPER_ADMIN` caller requesting global/unscoped aggregates on `/api/admin/analytics*` receives `403 FORBIDDEN`; on `/[locale]/admin/analytics?organizationId=all`, non-`SUPER_ADMIN` triggers `notFound()` with zero global leakage.
3. **Specific-organization scoping:** Non-`SUPER_ADMIN` `ADMIN` callers must target an `ACTIVE` organization where they hold an `ACTIVE` `organization_membership` with `role >= STAFF` (`OWNER`, `MANAGER`, `STAFF`). `VIEWER`, `REVOKED` memberships, `SUSPENDED` organizations, and cross-organization non-members receive `403` on API routes and `404` (`notFound()`) on UI pages before any analytics query executes.
4. **Read-only & non-caching HTTP contracts:** All 4 routes under `src/app/api/admin/analytics/*` export `GET` only (`POST`/`PUT`/`PATCH`/`DELETE` return `405`), send `Cache-Control: private, no-store`, validate query parameters with strict Zod schemas (`400 INVALID_INPUT` on invalid UUIDs, out-of-range dates, `> 366` days, reversed ranges, invalid calendars, or unexpected extra parameters), and return `{ error: "ANALYTICS_UNAVAILABLE" }` (`503`) on database errors without exposing SQL, stack traces, or internal details.

### 3.2 Modified & Added Files (`4e9a40b3..103d2b09`)
- [`src/modules/analytics/domain/filters.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/analytics/domain/filters.ts) — Strict Zod query schema, Gregorian date validator, timezone-exact `localMidnightToUtc` (`Africa/Tunis` / `UTC`), half-open `[start, end)` resolver, and `ANALYTICS_METRIC_DEFINITIONS` dictionary.
- [`src/server/services/admin-analytics-auth.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/admin-analytics-auth.ts) — `authorizeAdminAnalyticsAccess` and bounded `listAuthorizedAnalyticsOrganizations`.
- [`src/server/queries/admin-cross-domain-analytics.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/admin-cross-domain-analytics.ts) — SQL-aggregated funnel, cohort completion, and organization usage/daily trend queries (`organization_id` filtered before aggregation, bounded `LIMIT 50` tables, `setCrossDomainAnalyticsDbForTests` failure test seam).
- [`src/server/services/admin-analytics-http.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/admin-analytics-http.ts) — Shared read-only `GET` handler for `overview`, `funnel`, `cohorts`, and `usage`.
- [`src/app/api/admin/analytics/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/analytics/route.ts), [`funnel/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/analytics/funnel/route.ts), [`cohorts/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/analytics/cohorts/route.ts), [`usage/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/analytics/usage/route.ts) — Read-only `GET` route handlers.
- [`src/modules/admin/components/AdminAnalyticsFilterBar.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/admin/components/AdminAnalyticsFilterBar.tsx) — Client filter controls (`>= 44px` touch targets, visible focus rings, org/period/timezone/custom date controls).
- [`src/modules/admin/components/AdminCrossDomainAnalyticsView.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/admin/components/AdminCrossDomainAnalyticsView.tsx) — Bilingual FR/AR RTL dashboard with accessible progress/bar charts, numeric fallback `<details>` daily table, and inline metric definitions dictionary.
- [`src/app/[locale]/admin/analytics/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/analytics/page.tsx) & [`loading.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/analytics/loading.tsx) — Admin Console server page with strict org fallback isolation, degraded DB alert, and skeleton state.
- [`src/modules/admin/components/AdminShell.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/admin/components/AdminShell.tsx) & [`src/app/[locale]/admin/crm/[orgId]/reports/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/crm/%5BorgId%5D/reports/page.tsx) — Added `Pilotage > Analytics` navigation item and cross-link from CRM reports.
- Tests: [`tests/unit/phase13-analytics.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/unit/phase13-analytics.test.ts), [`tests/security/phase13-analytics.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/security/phase13-analytics.test.ts), [`tests/integration/phase13-analytics.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/phase13-analytics.test.ts), [`tests/e2e/phase13-analytics.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/phase13-analytics.spec.ts).

---

## 4. Query Plan & Performance Measurements (Disposable Loopback PostgreSQL)

Executed against migrated disposable database `127.0.0.1:5432/anei_p13_integ_1797285696` (and cleaned up via `DROP DATABASE` on exit):

| Query Under Test | Plan Highlights | Buffers | Planning Time | Execution Time |
|---|---|---|---:|---:|
| Funnel intake cohort scan (`crm_contact` org + half-open UTC range + `status = 'ACTIVE'`) | `Index Scan using crm_contact_created_idx on crm_contact` | `shared hit=2` | `0.232 ms` | `0.025 ms` |
| Cohort completion aggregation (`cohort` + `cohort_membership` + `enrollments`, non-archived, `LIMIT 50`) | `Bitmap Index Scan` on `cohort_org_course_idx` & `cohort_membership_cohort_idx`, `Index Only Scan using enrollments_pkey` | `shared hit=14` | `0.332 ms` | `0.144 ms` |
| Daily CRM activity trend (`crm_contact_activity` joined to `crm_contact`, bucketed in `Africa/Tunis`) | `Index Scan using crm_contact_created_idx`, `Index Only Scan using crm_contact_activity_contact_idx` | `shared hit=10` | `0.228 ms` | `0.267 ms` |

Query counts per request: `overview` runs 7 SQL statements via 3 parallel sub-queries (`Promise.all`), zero N+1 loops, zero `SELECT *`.

---

## 5. Verification Matrix & Exact Command Results

| Check / Suite | Scope & Environment | Outcome | Counts (Pass / Fail / Skip) | Notes / Fixes |
|---|---|---|---:|---|
| Focused Phase 13 PG Integration (`npx tsx --conditions=react-server --test tests/integration/phase13-analytics.test.ts`) | Isolated disposable loopback PG `127.0.0.1:5432/anei_p13_integ_1797285696` (migrated via `scripts/migrate.ts`, dropped via `trap`) | PASS | `2 / 0 / 0` | Verified RBAC, cross-tenant isolation, `95%` quiz != completion, TZ rollover, non-mutation, and `EXPLAIN ANALYZE` plans |
| Full Integration Suite (`npm run test:integration`) | Isolated disposable loopback PG `127.0.0.1:5432/anei_p13_full_integ_1797285925` (dropped cleanly on exit) | PASS | `393 / 0 / 0` | Covers Phases 1–13; executed after all server/query/auth/integration test edits |
| Initial `npm run test:e2e:full` (Run 1) | Ephemeral isolated `anei_e2e_*` PG + Redis + MinIO + standalone Next server | FAIL | `chromium`: `110 / 1 / 0` · `mobile-chromium`: `110 / 1 / 0` | Failure at `phase13-analytics.spec.ts:247`: cloned `managerA`/`viewerA` inherited `SUPER_ADMIN` from `admin@anei.local`. Fixed fixture setup to set explicit `ADMIN` role |
| Second `npm run test:e2e:full` (Run 2) | Same isolated ephemeral runner | FAIL | `chromium`: `110 / 1 / 0` · `mobile-chromium`: `110 / 1 / 0` | Failure at `phase13-analytics.spec.ts:368`: Next.js streaming `loading.tsx` + `notFound()` served HTTP `200` initial shell while rendering `Erreur 404 / Page introuvable` UI cleanly in-stream. Updated spec to assert `Page introuvable` heading and absence of `Cohorte Beta` |
| Static Checks & Production Build (after final UI polish) (`git diff --check && npm run deps:check && npm run verify && npm run check`) | Host workspace against committed/final code (`typecheck`, `lint`, `test:unit`, `test:security`, `security:audit`, `build`) | PASS | Unit: `426 / 0 / 0` (7 suites) · Security: `86 / 0 / 0` · Audit: `895` files / `199` routes · Verify: `76` migrations | Exit code `0`; zero errors, warnings unchanged baseline only |
| Final `npm run test:e2e:full` (Run 3 — Post-final-edit) | Ephemeral isolated `anei_e2e_*` PG + Redis + MinIO + rebuilt standalone Next server | PASS | `chromium`: `111 / 0 / 0` (`237675 ms`) · `mobile-chromium`: `111 / 0 / 0` (`239747 ms`) · `flaky=0`, `didNotRun=0` | Reached full green on desktop and 375px mobile; verified real HTTP 403/400/404/405/200 boundaries, FR & AR RTL, keyboard focus, reduced motion, and zero overflow across `[375, 768, 1024, 1280, 1440]px` |

### Checks Not Run
- **Live Meta / WhatsApp production API delivery:** NOT RUN (provider calls remain isolated/mocked).
- **Production load / scale benchmark:** NOT RUN (local synthetic/fixture plans only).
- **Remote CI / Vercel / staging deployment:** NOT RUN.
- **Database backup / restore drill:** NOT RUN (existing repo `backup-restore-drill.test.ts` executed only within `test:integration`, not against external production backups).

---

## 6. Visual & Accessibility Inspection (Screenshots)

Captured from the final passing `npm run test:e2e:full` run (Run 3) and inspected directly:
- Desktop FR (`1440x900` fullPage): `analytics-fr-chromium.png`
- Mobile FR (`375x812`): `analytics-fr-mobile-chromium.png`
- Desktop AR RTL (`1440x900` fullPage): `analytics-ar-rtl-chromium.png`
- Mobile AR RTL (`375x812`): `analytics-ar-rtl-mobile-chromium.png`
  (stored in artifact directory `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-13/`)

Visual inspection highlights:
- During inspection of Run 2 AR RTL desktop screenshot, `"توقيت تونس Africa/Tunis (UTC+1)"` truncated inside the 4-column desktop `<select>`, and the daily activity bar flex container flowed RTL opposite to its `dir="ltr"` date axis labels underneath. Both were fixed (`"توقيت تونس (UTC+1)"` and `dir="ltr"` on the bar flex container), rebuilt, re-tested in Run 3, and confirmed clean in Run 3 screenshots.
- Verified true `dir="rtl"` & `lang="ar"` layout mirroring, legible French and Arabic typography, `>= 44px` control targets, accessible `<details>` daily data table focusable by keyboard, `prefers-reduced-motion: reduce` compatibility, and zero horizontal overflow across `375, 768, 1024, 1280, 1440px`.
