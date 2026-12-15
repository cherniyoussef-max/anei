# Phase 13 Report — Analytics

- **Branch:** `feat/r2-quiz-course-experience`
- **Correction Starting SHA (Prior Phase 13 Report Commit):** `49dfbfa9f7bc83af77884879a06604f080ee7d65`
- **Prior Phase 13 Tested Implementation SHA:** `103d2b0909e63237a01721d9da932797f207c9d9` (Baseline Phase 12 starting report commit: `4e9a40b3842302080696a19955a9de466b05f580`, Phase 12 implementation: `6db4974b9713e4c6d2078ccb39b90e754e072dea`)
- **Final Tested Implementation Commit SHA (Post-Correction):** `fa48e46d704f34d5071fd3a04f7449a1ebda4630` (`fix(phase13): paginate and disclose truncated analytics stages and orgs` — `10 files changed, 867 insertions(+), 81 deletions(-)`)
- **Report Commit:** Committed separately immediately after `fa48e46d704f34d5071fd3a04f7449a1ebda4630` (touching only `reports/antigravity/13-analytics/REPORT.md`).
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

---

## 7. Phase 13 Completeness Correction (`49dfbfa9` -> `fa48e46d`)

### 7.1 Scope & Completeness Changes
1. **Honest & Paginated Pipeline Stage Snapshot ([`admin-cross-domain-analytics.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/admin-cross-domain-analytics.ts), [`AdminCrossDomainAnalyticsView.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/admin/components/AdminCrossDomainAnalyticsView.tsx)):**
   - Replaced silent `LIMIT 50` truncation with bounded page size `MAX_STAGE_SNAPSHOT_ROWS = 50`, `LIMIT stagePageSize + 1 OFFSET stageOffset` sentinel probing, deterministic `ORDER BY o.name ASC, p.name ASC, s.position ASC, s.id ASC`, and full-scope SQL `total_stages` count (`COUNT(*)` in `crm_pipeline_stage` inside the authorized scope).
   - Extended `currentStageSnapshot` with `totalStages`, `stagePage`, `stagePageSize`, `stagesTruncated` (`totalStages > stagePageSize`), and `hasMoreStages` (from the `51`st sentinel row).
   - Preserved full-scope aggregate metrics (cohort funnel totals, lifecycle rates, cohort summary KPIs, and usage/trend metrics) across all authorized rows regardless of `stagePage`.
   - Added bilingual partial-table disclosure `[data-testid="analytics-stage-truncation-notice"]` and accessible `>= 44px` pagination links (`Étapes précédentes` / `Étapes suivantes` in FR; `المراحل السابقة` / `المراحل التالية` in AR) preserving active org/period/search filters.
2. **Honest, Searchable & Paginated Organization Selector ([`admin-analytics-auth.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/admin-analytics-auth.ts), [`AdminAnalyticsFilterBar.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/admin/components/AdminAnalyticsFilterBar.tsx)):**
   - Replaced flat `limit(200)` organization list with bounded `AuthorizedOrganizationsPage` (`items`, `total`, `page`, `pageSize = 200`, `search`, `truncated`, `hasMore`) backed by SQL `COUNT(*)`, `pageSize + 1` sentinel probing, and wildcard-escaped `ILIKE` search across name and slug.
   - Added `getDefaultAuthorizedAnalyticsOrganizationId` so `?orgQ` / `?orgPage` browsing never breaks non-`SUPER_ADMIN` default org fallback, while preserving strict server-side `authorizeAdminAnalyticsAccess` checks on every requested `organizationId` (client selector list is never an authorization boundary).
   - Added bilingual `[data-testid="analytics-org-truncation-notice"]`, `#analytics-org-search`, clear control, `Orgs précédentes` / `Orgs suivantes` (`المؤسسات السابقة` / `المؤسسات التالية`) controls, and an explicit selected-organization `<option>` fallback if the active organization lies outside the current search/page slice.
3. **E2E Regression Discovery & Zod v4 Fix ([`filters.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/analytics/domain/filters.ts), [`page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/analytics/page.tsx)):**
   - During the first full E2E run on the completeness patch (`task-10458`), `/fr/admin/analytics?organizationId=all...` rendered the Admin error boundary (`Error: .pick() cannot be used on object schemas containing refinements` in `zod` `4.6.7`) because `page.tsx` called `analyticsFilterQuerySchema.pick(...)` on a `.superRefine(...)` schema.
   - Extracted unrefined `analyticsOrgListQuerySchema` (`orgPage`, `orgQ`), reused its shape in `analyticsFilterQuerySchema`, updated `page.tsx` to parse with `analyticsOrgListQuerySchema.safeParse(...)`, added unit test assertions in [`tests/unit/phase13-analytics.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/unit/phase13-analytics.test.ts), rebuilt, and re-ran every check cleanly after this final edit.

### 7.2 Changed Files in `fa48e46d` (`10 files changed, 867 insertions(+), 81 deletions(-)`)
- `src/modules/analytics/domain/filters.ts`
- `src/server/services/admin-analytics-auth.ts`
- `src/server/queries/admin-cross-domain-analytics.ts`
- `src/server/services/admin-analytics-http.ts`
- `src/app/[locale]/admin/analytics/page.tsx`
- `src/modules/admin/components/AdminAnalyticsFilterBar.tsx`
- `src/modules/admin/components/AdminCrossDomainAnalyticsView.tsx`
- `tests/unit/phase13-analytics.test.ts`
- `tests/integration/phase13-analytics.test.ts` (`50 vs 51` stages, cross-org stage isolation, full-scope invariants, `200 vs 201` org selector boundary & search)
- `tests/e2e/phase13-analytics.spec.ts` (`51` stages + `201` orgs FR/AR RTL HTTP + UI pagination & truncation checks)

### 7.3 Post-Final-Edit Verification Commands & Exact Results

| Check | Command | Environment / DB Target | Result | Counts (Pass / Fail / Skip) |
|---|---|---|---|---:|
| Patch Hygiene | `git diff --check` | Host workspace | PASS | `0` errors |
| Dependency Baseline | `npm run deps:check` | Host workspace | PASS | All baseline checks green |
| Repo Verification | `npm run verify` | Host workspace | PASS | `76` migrations verified |
| Static Typecheck & Lint | `npm run typecheck && npm run lint` (via `npm run check`) | Host workspace | PASS | `0` TS errors · `0` ESLint errors (`4` pre-existing warnings in unrelated `lesson-media.ts`, `brand-logo.spec.ts`, `admin-analytics-integrity.test.ts`) |
| Unit Tests | `npm run test:unit` (via `npm run check`) | Node `--test` | PASS | `426 / 0 / 0` (`7` suites) |
| Security Tests | `npm run test:security` (via `npm run check`) | Node `--test` | PASS | `86 / 0 / 0` |
| Security Static Audit | `npm run security:audit` (via `npm run check`) | Host workspace | PASS | `895` source files · `199` mutating routes |
| Production Build | `npm run build` (via `npm run check`) | Host workspace | PASS | `462/462` static pages + standalone runtime prepared |
| Full Integration Suite | `npm run test:integration` | Disposable loopback PG `127.0.0.1:5432/anei_p13_final_integ_1797291935_4161671` (migrated & dropped via `trap`) | PASS | `394 / 0 / 0` (`duration_ms 633628.828717`) |
| Full Desktop & Mobile E2E | `ANEI_P13_SCREENSHOT_DIR=/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-13 npm run test:e2e:full` | Ephemeral isolated PG + Redis + MinIO + SMTP + standalone server | PASS | `chromium`: `111 / 0 / 0` (`flaky=0`, `didNotRun=0`, `232835 ms`) · `mobile-chromium`: `111 / 0 / 0` (`flaky=0`, `didNotRun=0`, `216379 ms`) |

*Prior E2E failure preserved for honesty:* E2E Run 4 (`task-10458`, before the `analyticsOrgListQuerySchema` fix) failed on `[chromium]` and `[mobile-chromium]` `phase13-analytics.spec.ts:433` (`110 / 1 / 0`) due to Zod v4 `.pick()` on refined schema; resolved and re-verified `111/111` + `111/111` on `fa48e46d`. Focused Phase 13 suite (`tests/unit/phase13-analytics.test.ts` + `tests/security/phase13-analytics.test.ts` + `tests/integration/phase13-analytics.test.ts`) also ran `9 / 0 / 0` on disposable DB `anei_p13_fix_integ_1797290586_4104135` prior to adding `analyticsOrgListQuerySchema`, after which `npm run test` (`426 + 86`) and full `npm run test:integration` (`394`) re-verified the final code.

### 7.4 Updated FR & AR RTL Screenshots Inspected (`fa48e46d`)
All 8 screenshots captured by the passing `npm run test:e2e:full` run in `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-13/` were visually inspected:
- `analytics-fr-chromium.png` (1440px, Manager FR: stage banner `lignes 1–50 sur 51`, `Étapes suivantes`)
- `analytics-fr-mobile-chromium.png` (375px, Manager FR: stacked filter controls, zero horizontal overflow)
- `analytics-ar-rtl-chromium.png` (1440px, Manager AR RTL: Arabic stage banner `الصفوف 1–50 من إجمالي 51 مرحلة`, `المراحل التالية`, `dir="rtl"`)
- `analytics-ar-rtl-mobile-chromium.png` (375px, Manager AR RTL: zero horizontal overflow)
- `analytics-superadmin-orgs-fr-chromium.png` (1440px, `SUPER_ADMIN` FR: org search input, `Orgs précédentes` / `Orgs suivantes`, `Liste d’organisations partielle : éléments 1–200 sur 208 au total`)
- `analytics-superadmin-orgs-fr-mobile-chromium.png` (375px, `SUPER_ADMIN` FR mobile: org search & wrapped pagination controls, zero horizontal overflow)
- `analytics-superadmin-orgs-ar-rtl-chromium.png` (1440px, `SUPER_ADMIN` AR RTL: Arabic org search & partial list disclosure `قائمة المؤسسات جزئية: عرض 1–200 من إجمالي 205 مؤسسة مخوّلة`)
- `analytics-superadmin-orgs-ar-rtl-mobile-chromium.png` (375px, `SUPER_ADMIN` AR RTL mobile: zero horizontal overflow)

### 7.5 Known Limitations & Explicit Checks Not Run
- **Cohort table display cap:** `cohorts.cohorts` in `admin-cross-domain-analytics.ts` remains capped at `LIMIT 50` rows while `cohorts.summary` KPIs (`cohortsTotalNonArchived`, `completedEnrollments`, `completionRatePercent`, etc.) aggregate across all non-archived authorized cohorts.
- **Horizontal table wrapper at wide column sets:** When global `SUPER_ADMIN` displays long organization names inside the 6-column cohort breakdown table at `1440px`, the rightmost `Certificats` column scrolls inside the explicit `overflow-x-auto` table container (page-level horizontal overflow remains `0` across `[375, 768, 1024, 1280, 1440]px`).
- **Date range bounds:** Custom analytics queries remain bounded to calendar dates from `2020-01-01` onward and at most `366` inclusive calendar days.
- **Checks NOT RUN:** Live Meta / WhatsApp API delivery (NOT RUN — provider isolated/mocked), production load / scale benchmark (NOT RUN — local fixtures/disposable DB only), remote CI / Vercel / staging deployment (NOT RUN), and external production backup/restore drill (NOT RUN).
