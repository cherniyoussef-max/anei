# Phase 12 Report — Advanced CRM

- **Branch:** `feat/r2-quiz-course-experience`
- **Starting SHA (Phase 11 Report Commit):** `8023ee822a9694c2fdc1f1ff9c5b910d333c14d1` (Phase 11 implementation: `2891c54b0a8880c3e61a1e4df1d933b5ccb1efa5`)
- **Tested Implementation Commit SHA:** `4f72ac8b454f66f35f962b418b36dcdd367deea8` (`feat(phase12): add org-scoped CRM automations, WhatsApp broadcasts, and PG reporting` — `38 files changed, 5920 insertions(+), 17 deletions(-)`)
- **Report Commit:** Committed separately on `feat/r2-quiz-course-experience` immediately after `4f72ac8b454f66f35f962b418b36dcdd367deea8` (touching only this report).
- **Protected Branch Boundaries:** `main` (`258c3ad2b0949c41d4c0d993c0273874b8d17d1f`) and `redesign-v4` (`3fb47774402219d2f667a665938286c81f4ab39e`) remain completely untouched.
- **Deployment & Feature Flags:** Stopped before Phase 13. No deployment, merge, live WhatsApp send, or AI/MCP flag change (`ENABLE_AI` and `ENABLE_MCP` remain disabled by default).

---

## 1. Architecture & Data Flow

### 1.1 Schema Justification & Migration `0073`
Existing CRM models (`crm_contact`, `whatsapp_template`, `crm_pipeline`, `crm_contact_activity`, `outbox_event`) lacked dedicated persistence for:
1. explicit WhatsApp marketing/automation opt-in (`whatsapp_opt_in`, `whatsapp_opt_in_at`, `whatsapp_opt_out_at`, `whatsapp_suppressed`) on `crm_contact`,
2. bounded organization-scoped automation definitions (`crm_automation_rule`) and deduplicated execution ledgers (`crm_automation_run` with `UNIQUE (rule_id, trigger_event_key)`),
3. broadcast campaign headers (`crm_broadcast` with `UNIQUE (organization_id, local_request_id)` and indexed `(organization_id, daily_window_key)`), and
4. per-recipient broadcast tracking (`crm_broadcast_recipient` with `UNIQUE (broadcast_id, contact_id)`).

- **Forward Migration:** `drizzle/0073_advanced_crm_automations_broadcasts.sql`
  - Adds consent/suppression columns and partial eligible index `crm_contact_org_whatsapp_eligible_idx` on `crm_contact`.
  - Adds composite `(id, organization_id)` unique constraints on `crm_tag` and `whatsapp_template` for tenant-safe foreign keys.
  - Creates minimal, tenant-indexed tables `crm_automation_rule`, `crm_automation_run`, `crm_broadcast`, and `crm_broadcast_recipient`.
  - Extends `outbox_event_event_type_check` with `'CRM_AUTOMATION_EXECUTE'`.
- **Reversible Rollback:** `drizzle/rollbacks/0073_advanced_crm_automations_broadcasts.down.sql`
  - Drops `crm_broadcast_recipient`, `crm_broadcast`, `crm_automation_run`, `crm_automation_rule`, composite indexes, consent/suppression columns on `crm_contact`, and restores the pre-0073 `outbox_event_event_type_check` constraint.

### 1.2 Bounded CRM Automations
- **Strict Allowlists:** [`src/modules/crm/domain/permissions.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/crm/domain/permissions.ts) defines fixed enums:
  - Triggers: `CONTACT_CREATED`, `STAGE_CHANGED`, `TAG_ATTACHED`, `APPOINTMENT_CREATED`, `ASSESSMENT_COMPLETED`, `ADMISSION_ACCEPTED`, `ADMISSION_REJECTED`.
  - Actions: `SEND_WHATSAPP_TEMPLATE` (`APPROVED` WhatsApp templates with `0` or `1` body variable mapped to `NONE`, `CONTACT_FIRST_NAME`, or `CONTACT_FULL_NAME`), and `ATTACH_TAG`.
  - Rule states: `DRAFT`, `ACTIVE`, `PAUSED`.
- **Transaction-Atomic Enqueue & Idempotent Execution:**
  - Real CRM domain transactions (`crm.ts`, `appointments.ts`, `assessments.ts`, `admissions.ts`) call `enqueueMatchingCrmAutomations(tx, ...)` inside the database transaction.
  - Only `ACTIVE` rules enqueue a `crm_automation_run` + outbox `CRM_AUTOMATION_EXECUTE` job; no Meta API call ever occurs synchronously inside any HTTP handler or domain service.
  - `UNIQUE (rule_id, trigger_event_key)` plus `outbox_event.idempotency_key` guarantee duplicate trigger deliveries or outbox retries execute at most once.
  - **Loop Prevention:** When `executeCrmAutomationRun` runs `ATTACH_TAG`, it writes directly to `crm_contact_tag` and logs `TAG_ATTACHED` metadata `{ originAutomationRunId }` without calling `enqueueMatchingCrmAutomations` (also avoided any circular import between `crm.ts` and `crm-automations.ts`). Any caller passing `originAutomationRunId` returns `[]` immediately.
  - **Dispatch-Time Re-Verification:** [`crm-automations.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-automations.ts) and [`whatsapp-template-send.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/handlers/whatsapp-template-send.ts) recheck fresh DB contact consent (`ACTIVE`, `whatsappOptIn === true`, `whatsappOptOutAt === null`, `whatsappSuppressed === false`) AND fresh template `status === 'APPROVED'` at worker dispatch time, aborting non-retryably (`CONSENT_REVOKED` / `TEMPLATE_NOT_APPROVED`) before calling Meta.

### 1.3 Safe Organization-Scoped Broadcasts
- **Server-Side Segment & Deduplication (`evaluateBroadcastAudience`):** Evaluates contacts strictly within `organizationId` using optional allowlisted `stageId` / `tagId` filters, skipping archived contacts, non-consented contacts (`!whatsappOptIn`), opted-out/suppressed contacts, invalid phone numbers (`normalizeWhatsAppPhone`), and normalized duplicate phone numbers. Cross-organization contacts cannot match.
- **Dry-Run Preview + Confirmation:** `POST /api/admin/crm/broadcasts/preview` returns exact segment size, eligible count, skip counters, sample recipients, and quota remaining without mutating DB state or calling Meta.
- **Concurrency-Safe Daily Rate Limit:** `CRM_BROADCAST_DAILY_ORG_LIMIT` (default `500`) and `CRM_BROADCAST_TIMEZONE` (default `"Africa/Tunis"`, validated IANA timezone in [`src/server/env.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/env.ts)). `createAndQueueCrmBroadcast` acquires `pg_advisory_xact_lock(hashtext('crm-broadcast:' || organizationId || ':' || dailyWindowKey))` inside `db.transaction` so concurrent requests cannot exceed the per-org daily limit. `dailyWindowKey` uses `Intl.DateTimeFormat("en-CA", { timeZone })` for midnight rollover in the configured timezone.
- **Real Persisted Delivery Tracking:** `whatsappTemplateSendHandler`, `whatsapp.ts`, and `whatsapp-webhook.ts` monotonically sync `crm_broadcast_recipient` (`QUEUED -> SENT -> DELIVERED -> READ` or terminal `FAILED` / `SKIPPED`) and recompute parent `crm_broadcast.status` (`QUEUED`, `PROCESSING`, `COMPLETED`, `PARTIAL_FAILURE`).

### 1.4 PostgreSQL-Aggregated Pipeline Reporting
- [`getCrmPipelineReport`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/crm-advanced.ts) aggregates all counts directly in PostgreSQL (`COUNT(*) FILTER`, `GROUP BY`) across `crm_contact`, `crm_pipeline_stage`, `crm_contact_activity`, `assessment`, `admission`, `appointment`, `whatsapp_message`, `crm_broadcast`, and `crm_automation_run`, filtered strictly by `organizationId` and explicit UTC window bounds (`7d`, `30d`, `90d`, `all`). Zero bulk contact datasets are loaded into Node.js.

---

## 2. Authorization Model

- Shared server-side guard [`authorizeAdminCrmOrgAccess`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-advanced-auth.ts):
  1. Authenticated fresh Admin Console session with live platform permission (`crm.read` for reads/reports, `crm.manage` for automation writes & broadcast previews/enqueues).
  2. Target `organization.status === "ACTIVE"`.
  3. Caller holds an `ACTIVE` `organization_membership` row in that exact `organizationId` with role `>= STAFF` (`STAFF`, `MANAGER`, `OWNER`).
- `VIEWER`, `REVOKED` memberships, `SUSPENDED` organizations, cross-organization admins without membership in the target organization, and unprivileged platform users receive `403` on API routes (with zero leaked counts/summaries and zero mutations) and `404` (`notFound()`) on Admin Console App Router pages.
- All mutating API routes retain `isTrustedMutation`, `readLimitedJson`, `adminMutationRateLimit`, strict Zod `.strict()` schemas, and persisted `audit_logs` records.

---

## 3. Changed Files (`8023ee82..4f72ac8b`)

`38` files changed (`18` modified, `20` added; `5920 insertions(+), 17 deletions(-)`):

- [`drizzle/0073_advanced_crm_automations_broadcasts.sql`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/drizzle/0073_advanced_crm_automations_broadcasts.sql) — Forward schema migration (`crm_contact` consent fields, composite FKs, 4 new tables, outbox type check).
- [`drizzle/rollbacks/0073_advanced_crm_automations_broadcasts.down.sql`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/drizzle/rollbacks/0073_advanced_crm_automations_broadcasts.down.sql) — Clean reversible down migration.
- [`src/server/db/schema.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/db/schema.ts) — Drizzle schema definitions matching 0073.
- [`src/server/env.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/env.ts) — Validated `CRM_BROADCAST_DAILY_ORG_LIMIT` (default `500`) and IANA `CRM_BROADCAST_TIMEZONE` (default `"Africa/Tunis"`).
- [`src/modules/crm/domain/permissions.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/crm/domain/permissions.ts) — Allowlists, consent eligibility helper, parameter resolver, role helpers, timezone day-window helper.
- [`src/server/queue/event-types.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/event-types.ts) — Strict Zod schema & payload mapping for `CRM_AUTOMATION_EXECUTE`.
- [`src/server/queue/handlers/crm-automation-execute.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/handlers/crm-automation-execute.ts) — Outbox handler with `onTerminalFailure` run synchronization.
- [`src/server/queue/handlers/index.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/handlers/index.ts) — Registry wiring for `CRM_AUTOMATION_EXECUTE`.
- [`src/server/queue/handlers/whatsapp-template-send.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/handlers/whatsapp-template-send.ts) — Dispatch-time `APPROVED` template & fresh contact consent verification for broadcasts and automations.
- [`src/server/services/crm-advanced-auth.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-advanced-auth.ts) — Shared `authorizeAdminCrmOrgAccess` authorization guard.
- [`src/server/services/crm-automations.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-automations.ts) — Rule CRUD, atomic trigger enqueueing, idempotent execution, loop prevention, terminal failure tracking.
- [`src/server/services/crm-broadcasts.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-broadcasts.ts) — Audience segment evaluator, preview, advisory-locked quota enqueue, monotonic delivery status sync.
- [`src/server/services/crm.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm.ts) — Contact WhatsApp consent/suppression updates and atomic automation triggers on `CONTACT_CREATED`, `STAGE_CHANGED`, `TAG_ATTACHED`.
- [`src/server/services/appointments.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/appointments.ts) — Atomic `APPOINTMENT_CREATED` trigger.
- [`src/server/services/assessments.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/assessments.ts) — Atomic `ASSESSMENT_COMPLETED` trigger.
- [`src/server/services/admissions.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/admissions.ts) — Atomic `ADMISSION_ACCEPTED` / `ADMISSION_REJECTED` triggers.
- [`src/server/services/whatsapp.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/whatsapp.ts) — Broadcast & automation sync on outbound send / failure.
- [`src/server/services/whatsapp-webhook.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/whatsapp-webhook.ts) — Broadcast recipient & campaign status sync on Meta webhook status updates.
- [`src/server/queries/crm-advanced.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/crm-advanced.ts) — Scoped read queries and PostgreSQL-aggregated `getCrmPipelineReport`.
- [`src/app/api/admin/crm/contacts/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/crm/contacts/route.ts) & [`[id]/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/crm/contacts/%5Bid%5D/route.ts) — Optional `whatsappOptIn` / `whatsappSuppressed` schema fields.
- [`src/app/api/admin/crm/automations/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/crm/automations/route.ts) & [`[id]/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/crm/automations/%5Bid%5D/route.ts) — Automation APIs (`GET`, `POST`, `PATCH`).
- [`src/app/api/admin/crm/broadcasts/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/crm/broadcasts/route.ts) & [`preview/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/crm/broadcasts/preview/route.ts) — Broadcast APIs (`GET`, `POST`, `POST /preview`).
- [`src/app/api/admin/crm/reports/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/crm/reports/route.ts) — Org-scoped reporting API (`GET`).
- [`src/components/admin/AdminCrmAutomationsClient.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/components/admin/AdminCrmAutomationsClient.tsx) — Admin Console automations builder, rule table, pause/activate controls, and outbox run feed.
- [`src/components/admin/AdminCrmBroadcastsClient.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/components/admin/AdminCrmBroadcastsClient.tsx) — Admin Console broadcast composer, approved-only template selection, server-side preview + skip counts, confirmation checkbox, campaign status table, recipient drilldown.
- [`src/components/admin/AdminCrmContactActions.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/components/admin/AdminCrmContactActions.tsx) — WhatsApp opt-in & suppression controls on contact detail.
- [`src/app/[locale]/admin/crm/[orgId]/automations/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/crm/%5BorgId%5D/automations/page.tsx), [`broadcasts/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/crm/%5BorgId%5D/broadcasts/page.tsx), [`reports/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/crm/%5BorgId%5D/reports/page.tsx), [`page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/crm/%5BorgId%5D/page.tsx), [`whatsapp/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/crm/%5BorgId%5D/whatsapp/page.tsx), [`contacts/[contactId]/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/crm/%5BorgId%5D/contacts/%5BcontactId%5D/page.tsx) — Admin Console App Router screens and navigation links.
- [`tests/unit/phase12-advanced-crm.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/unit/phase12-advanced-crm.test.ts), [`tests/integration/phase12-advanced-crm.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/phase12-advanced-crm.test.ts), [`tests/e2e/phase12-advanced-crm.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/phase12-advanced-crm.spec.ts) — Unit, PostgreSQL integration, and Playwright E2E coverage.

---

## 4. Verification Results (All Run Against `4f72ac8b454f66f35f962b418b36dcdd367deea8`)

All checks ran against disposable loopback services (`127.0.0.1`) with verified database ownership before DDL. Temporary test databases, containers, and capture files were torn down cleanly on exit.

### 4.1 Static, Unit, Security, Audit & Build (`task-9067`)
| Command | Outcome | Exact Counts / Notes |
| --- | --- | --- |
| `git diff --check` | PASS (exit 0) | Clean formatting, no trailing blank lines or conflict markers |
| `npm run deps:check` | PASS (exit 0) | Consistent package lockfile baseline |
| `npm run typecheck` | PASS (exit 0) | `tsc --noEmit` — 0 errors |
| `npm run lint` | PASS (exit 0) | 0 errors, 4 pre-existing unused-var warnings (`lesson-media.ts`, `brand-logo.spec.ts`, `admin-analytics-integrity.test.ts`) |
| `npm run test:unit` | PASS (exit 0) | **423 / 423** passing across 7 suites (0 failed, 0 skipped), including Phase 12 unit tests |
| `npm run test:security` | PASS (exit 0) | **83 / 83** passing (0 failed, 0 skipped) |
| `npm run security:audit` | PASS (exit 0) | Passed across **882 source files** and **199 mutating routes** |
| `npm run build` | PASS (exit 0) | Production Next.js build + standalone runtime compiled |

### 4.2 Disposable PostgreSQL Migration Drill & Full Integration Suite (`task-9039`)
- **Ownership & Loopback Verification:** Confirmed `127.0.0.1:5432` loopback host, created ephemeral DB `anei_p12_final_integ_*`, verified `current_database() = anei_p12_final_integ_*` and `current_user = anei`.
- **Migration 0073 Drill:** Applied `0000`–`0073` via `npm run db:migrate` (PASS); executed `drizzle/rollbacks/0073_advanced_crm_automations_broadcasts.down.sql` and verified `to_regclass('public.crm_automation_rule')` returned NULL; re-applied `0073` via `npm run db:migrate` (PASS).
- **Full Integration Suite (`npm run test:integration`):** **383 / 383** passing (`0 failed`, `0 skipped`, `duration: 157443ms`), including `whatsapp.test.ts`, `outbox-worker.test.ts`, `crm.test.ts`, and `phase12-advanced-crm.test.ts`. Zero live Meta API requests occurred (`globalThis.fetch` double verified).

### 4.3 Full Playwright E2E Runs (`task-9071` & `task-9082`)
1. **Combined Full Run (`npm run test:e2e:full`, `task-9071`):**
   - `chromium`: **110 / 110 passed** (`0 failed`, `0 skipped`, `duration: 209110ms`) — includes `tests/e2e/phase12-advanced-crm.spec.ts`.
   - `mobile-chromium`: **108 / 110 passed**, **2 failed** (`tests/e2e/admin-connectivity-audit.spec.ts:5` and `tests/e2e/admin-support-and-creation.spec.ts:8`). Both `mobile-chromium` failures opened row #1 on `/fr/admin/users` concurrently while a parallel E2E worker deleted its ephemeral test user (`test-failed-1.png` confirmed `ERREUR 404 Page introuvable`). `phase12-advanced-crm.spec.ts` passed on `mobile-chromium`.
2. **Reproducible Mobile Rerun (`npm run test:e2e:full -- --project=mobile-chromium`, `task-9082`):**
   - `mobile-chromium`: **110 / 110 passed** (`0 failed`, `0 skipped`, `duration: 215241ms`).

---

## 5. Visual & Accessibility Verification (FR & AR RTL, Desktop & Mobile)

Fresh screenshots saved under `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-12/` and visually inspected via `view_file`:

- Desktop (`1440px`) French:
  - `crm-automations-fr-chromium.png`
  - `crm-broadcasts-fr-chromium.png`
  - `crm-reports-fr-chromium.png`
- Desktop (`1440px`) Arabic RTL (`dir="rtl"`):
  - `crm-automations-ar-rtl-chromium.png`
  - `crm-broadcasts-ar-rtl-chromium.png`
  - `crm-reports-ar-rtl-chromium.png`
- Mobile (`375px`) French:
  - `crm-automations-fr-mobile-chromium.png`
  - `crm-broadcasts-fr-mobile-chromium.png`
  - `crm-reports-fr-mobile-chromium.png`
- Mobile (`375px`) Arabic RTL (`dir="rtl"`):
  - `crm-automations-ar-rtl-mobile-chromium.png`
  - `crm-broadcasts-ar-rtl-mobile-chromium.png`
  - `crm-reports-ar-rtl-mobile-chromium.png`

Verified across `[1440, 1280, 1024, 768, 375]`px: `scrollWidth <= clientWidth` on all pages, true RTL layout and `<span dir="ltr">` date ranges on reports, visible focus on `Tab` navigation, and `prefers-reduced-motion: reduce` media emulation.

---

## 6. Acceptance Criteria Traceability

| Requirement | Code Enforcement | Automated Verification |
| --- | --- | --- |
| Bounded automation triggers, actions & statuses (no arbitrary SQL/rules) | [`permissions.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/crm/domain/permissions.ts), [`automations/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/crm/automations/route.ts) | `phase12-advanced-crm.test.ts` (unit & integration), `phase12-advanced-crm.spec.ts` |
| Idempotent outbox dispatch, retry dedup & anti-loop guard | [`crm-automations.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-automations.ts), [`crm-automation-execute.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/handlers/crm-automation-execute.ts) | `phase12-advanced-crm.test.ts` (duplicate `sourceEventKey` & `TAG_ATTACHED` loop check) |
| Broadcasts reject non-approved templates & exclude non-consented/suppressed/invalid/duplicate/archived/cross-org contacts | [`crm-broadcasts.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-broadcasts.ts), [`broadcasts/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/admin/crm/broadcasts/route.ts) | `phase12-advanced-crm.test.ts`, `phase12-advanced-crm.spec.ts` (`422` on `PENDING` template + UI preview checks) |
| Consent & template revocation after enqueue blocks dispatch | [`whatsapp-template-send.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/handlers/whatsapp-template-send.ts) | `phase12-advanced-crm.test.ts` (`CONSENT_REVOKED`, `TEMPLATE_NOT_APPROVED`, zero `fetch` calls) |
| Concurrency-safe per-org daily limit & timezone rollover | `pg_advisory_xact_lock` + `computeDailyBroadcastWindowKey` in [`crm-broadcasts.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-broadcasts.ts) | `phase12-advanced-crm.test.ts` (`Promise.all` contention + `Africa/Tunis` midnight rollover) |
| Cross-org & `VIEWER` denial without data leakage or mutation | [`crm-advanced-auth.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-advanced-auth.ts) | `phase12-advanced-crm.test.ts`, `phase12-advanced-crm.spec.ts` (`403` HTTP assertions) |
| PostgreSQL-aggregated org-scoped reporting | [`crm-advanced.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/crm-advanced.ts), [`reports/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/crm/%5BorgId%5D/reports/page.tsx) | `phase12-advanced-crm.test.ts` (Org A vs Org B), `phase12-advanced-crm.spec.ts` |
| Zero live provider sends during tests | Stubbed `globalThis.fetch` in integration; `ENABLE_WHATSAPP=false` in E2E | `phase12-advanced-crm.test.ts` (`fetchCalls` assertions), `phase12-advanced-crm.spec.ts` |

---

## 7. Known Limits & Checks Not Run
- **Live Meta Cloud API Delivery:** Meta Graph API sends were exercised via `globalThis.fetch` test doubles and webhook payload simulation (`ingestWebhookEvents`). Live delivery using production Meta credentials and real customer phone numbers was intentionally not run per Phase 12 boundaries.
- **Production Load Testing (`npm run test:load`):** Not run against production infrastructure (no production deployment or sustained throughput test environment attached).
