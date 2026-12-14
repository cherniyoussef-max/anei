# Phase 12 Report — Advanced CRM

- **Branch:** `feat/r2-quiz-course-experience`
- **Starting SHA (Phase 11 Report Commit):** `8023ee822a9694c2fdc1f1ff9c5b910d333c14d1` (Phase 11 implementation: `2891c54b0a8880c3e61a1e4df1d933b5ccb1efa5`)
- **Prior Phase 12 Revisions:**
  - Initial implementation `4f72ac8b454f66f35f962b418b36dcdd367deea8` / Report `45707c671b5bc6cbb6bdab75ddd5002dc7eebc80`
  - Review remediation `e9e72c581698f6b2f1a0150604112ef4d9ecda70` / Report `05146156e96d691a15ef9ceebb48519b990251aa` (starting HEAD for scalability work)
  - Scalability correction `8deccf117cf45ea1ac08ee01987d9e8bb4007a1d` / Report `efdbd57f784f858e1f8771f7bd926affd68c061c` (starting HEAD for finish correction)
- **Current Tested Implementation Commit SHA:** `c58520195728aefa8032871868379a59c78d216c` (`fix(crm): snapshot broadcast audience atomically and sample peak memory` — `2 files changed, 488 insertions(+), 137 deletions(-)`)
- **Report Commit:** Committed separately on `feat/r2-quiz-course-experience` immediately after `c58520195728aefa8032871868379a59c78d216c` (touching only `reports/antigravity/12-advanced-crm/REPORT.md`).
- **Protected Branch Boundaries:** `main` (`258c3ad2b0949c41d4c0d993c0273874b8d17d1f`) and `redesign-v4` (`3fb47774402219d2f667a665938286c81f4ab39e`) remain untouched.
- **Deployment & Feature Flags:** Stopped before Phase 13. No deployment, merge, live WhatsApp send, production data use, or AI/MCP flag change (`ENABLE_AI` and `ENABLE_MCP` remain disabled by default).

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
  - Real CRM domain transactions ([`crm.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm.ts), [`appointments.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/appointments.ts), [`learner-appointments.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/learner-appointments.ts), [`assessments.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/assessments.ts), [`admissions.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/admissions.ts)) call `enqueueMatchingCrmAutomations(tx, ...)` inside the database transaction.
  - On `POST /api/account/appointments` (`bookLearnerAppointment`), `enqueueMatchingCrmAutomations` runs inside the booking transaction with `sourceEventKey: \`appointment-created:\${row.id}\``, ensuring transaction atomicity and single-delivery idempotency.
  - Only `ACTIVE` rules enqueue a `crm_automation_run` + outbox `CRM_AUTOMATION_EXECUTE` job; no Meta API call ever occurs synchronously inside any HTTP handler or domain service.
  - `UNIQUE (rule_id, trigger_event_key)` plus `outbox_event.idempotency_key` guarantee duplicate trigger deliveries or outbox retries execute at most once.
  - **Loop Prevention:** When `executeCrmAutomationRun` runs `ATTACH_TAG`, it writes directly to `crm_contact_tag` and logs `TAG_ATTACHED` metadata `{ originAutomationRunId }` without calling `enqueueMatchingCrmAutomations`. Any caller passing `originAutomationRunId` returns `[]` immediately.
  - **Dispatch-Time Re-Verification:** [`crm-automations.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-automations.ts) and [`whatsapp-template-send.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/handlers/whatsapp-template-send.ts) recheck fresh DB contact consent (`ACTIVE`, `whatsappOptIn === true`, `whatsappOptOutAt === null`, `whatsappSuppressed === false`) AND fresh template `status === 'APPROVED'` at worker dispatch time, aborting non-retryably (`CONSENT_REVOKED` / `TEMPLATE_NOT_APPROVED`) before calling Meta.

### 1.3 Safe Organization-Scoped Broadcasts
- **Server-Side SQL `EXISTS` Tag Filter & Single-Pass CTE Classification (`buildClassifiedSegmentCte` / `summarizeBroadcastSegment` / `snapshotAndSummarizeBroadcastSegment`):**
  - Tag filtering uses an organization-scoped SQL `EXISTS (SELECT 1 FROM crm_contact_tag ct INNER JOIN crm_tag t ON t.id = ct.tag_id WHERE ct.contact_id = c.id AND ct.tag_id = $tagId AND t.organization_id = $organizationId)` predicate — eliminating Node `taggedIds` arrays and `inArray(...)` parameter lists.
  - `buildClassifiedSegmentCte` computes exact phone normalization in PostgreSQL (ASCII `'[^0123456789]'` strip, 8-digit non-`216`/no-`+` Tunisian rule, `11..15` digit length) matching [`normalizeWhatsAppPhone`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/whatsapp/phone.ts), applies `row_number() OVER (PARTITION BY norm_phone ORDER BY created_at ASC, id ASC)` for deterministic dedup, and evaluates blank template parameter validity (`NONE`, `CONTACT_FIRST_NAME`, `CONTACT_FULL_NAME`) identically across preview and enqueue.
- **Dry-Run Preview:** `POST /api/admin/crm/broadcasts/preview` executes one single-pass PostgreSQL query returning 1 summary row (7 integer counts) plus at most `CRM_BROADCAST_SAMPLE_LIMIT` (`20`) sample recipients in Node.js, making zero mutations and zero provider calls.
- **Early Quota Short-Circuit, Transaction-Local MVCC Snapshot, Bounded Cursor Batching & Bulk Inserts (`createAndQueueCrmBroadcast`):**
  - Preserves PostgreSQL `READ COMMITTED` transaction isolation so concurrent requests holding identical `requestId` serialize cleanly on `pg_advisory_xact_lock` and immediately see the committed campaign upon lock wake-up (`created: false`), without introducing `REPEATABLE READ` snapshot visibility hazards.
  - Acquires `pg_advisory_xact_lock` on `(organizationId, localRequestId)` for idempotency and then `(organizationId, dailyWindowKey)` (`req -> day`), reads `usedToday`, and if `remainingQuota <= 0` returns `daily_limit_exceeded` immediately **without scanning `crm_contact`**.
  - When `remainingQuota > 0`, runs `snapshotAndSummarizeBroadcastSegment`: creates session-private `pg_temp.crm_bcast_eligible (seq integer primary key, id text, first_name text, last_name text, norm_phone text) on commit drop` and executes **one single atomic MVCC data-modifying CTE statement** (`classified AS MATERIALIZED (...)`) that simultaneously classifies the segment, computes the 7 summary integer counters, and populates `pg_temp.crm_bcast_eligible` strictly when `0 < eligible_total <= remainingQuota` and `invalid_param_count = 0`. Rejects `empty_audience`, `invalid_parameters` (`422`), or `daily_limit_exceeded` with zero permanent writes and zero silent truncation.
  - Enforces `summary.stagedCount === summary.eligibleCount`, inserts `crm_broadcast` (`totalTargeted: summary.eligibleCount`), declares PostgreSQL `NO SCROLL CURSOR` `crm_bcast_rec_cursor` strictly against `pg_temp.crm_bcast_eligible ORDER BY seq ASC`, processes `FETCH FORWARD 250` (`CRM_BROADCAST_INSERT_BATCH_SIZE = 250`) chunks using bulk multi-row inserts into `whatsapp_message`, `crm_broadcast_recipient`, and [`enqueueOutboxEventsBatch`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/outbox.ts), and asserts `insertedTotal === summary.eligibleCount` after cursor close. Therefore post-snapshot `crm_contact` mutations under `READ COMMITTED` cannot create skew between `crm_broadcast.total_targeted`, persisted recipients/messages/outbox jobs, and daily quota accounting (while worker dispatch still rechecks live consent/template state).
  - Explicit bounds: `CRM_BROADCAST_DAILY_ORG_LIMIT` in [`src/server/env.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/env.ts) (default `500`, validated max `100_000`), `CRM_BROADCAST_INSERT_BATCH_SIZE = 250` (`<= 3,500` PG bind params/query, well under PG `65,535`), `CRM_BROADCAST_SCAN_BATCH_SIZE = 1000`, and `CRM_BROADCAST_MAX_MATERIALIZED_AUDIENCE = 100_000` on exported `evaluateBroadcastAudience` (keyset-paginated by `(created_at, id)`).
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

## 3. Changed Files

### 3.1 Initial Phase 12 Implementation (`8023ee82..4f72ac8b`)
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

### 3.2 Remediation Files (`45707c67..e9e72c58`)
`6` files modified (`394 insertions(+), 34 deletions(-)`):

- [`src/server/services/learner-appointments.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/learner-appointments.ts) — Enqueues `APPOINTMENT_CREATED` CRM automations atomically inside `bookLearnerAppointment` (`sourceEventKey: \`appointment-created:\${row.id}\``).
- [`src/server/services/crm-broadcasts.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-broadcasts.ts) — Adds `prepareBroadcastRecipients` preflight before any DB write/quota consumption across both `previewCrmBroadcast` and `createAndQueueCrmBroadcast`, and serializes `localRequestId` lookup behind `pg_advisory_xact_lock(hashtext('crm-broadcast-req:' || org || ':' || req))` prior to acquiring the daily quota advisory lock.
- [`tests/integration/phase12-advanced-crm.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/phase12-advanced-crm.test.ts) — Adds PostgreSQL regressions for `bookLearnerAppointment` automation trigger + rollback atomicity, blank/whitespace personalization preflight across preview and enqueue, concurrent identical `requestId` idempotency (`Promise.all`), and per-run unique `wamid` prefixes to prevent cross-run webhook dedup collisions on shared test DBs.
- [`tests/e2e/phase12-advanced-crm.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/phase12-advanced-crm.spec.ts) — Adds real-HTTP `Promise.all` `POST /api/admin/crm/broadcasts` idempotency regression asserting identical broadcast ID and single creation (`[c1.created, c2.created]` has exactly one `true`).
- [`tests/e2e/admin-connectivity-audit.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/admin-connectivity-audit.spec.ts) — Scopes `/fr/admin/users` navigation via `?q=${encodeURIComponent(admin.email)}` and `a[href*="/admin/users/${admin.userId}"]`.
- [`tests/e2e/admin-support-and-creation.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/admin-support-and-creation.spec.ts) — Scopes both `/fr/admin/users` (line 19) and `/ar/admin/users` (line 171) lookups via `?q=${encodeURIComponent(admin.email)}` and `a[href*="/admin/users/${admin.userId}"]`.

### 3.3 Scalability Correction Files (`05146156..8deccf11`)
`4` files modified (`849 insertions(+), 180 deletions(-)`):

- [`src/server/queue/outbox.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/outbox.ts) — Extracts shared `buildOutboxRow` and adds [`enqueueOutboxEventsBatch`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/outbox.ts) for bulk multi-row `outbox_event` insertion inside transactions.
- [`src/server/services/crm-broadcasts.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-broadcasts.ts) — Replaces `taggedRows` / `inArray` and full JS contact materialization with org-scoped SQL `EXISTS`, single-pass PostgreSQL CTE segment classification (`summarizeBroadcastSegment`), early quota exhaustion reject (`remainingQuota <= 0`), and PG `NO SCROLL CURSOR` (`FETCH FORWARD 250`) batched enqueue + keyset-paginated `evaluateBroadcastAudience`.
- [`tests/unit/phase12-advanced-crm.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/unit/phase12-advanced-crm.test.ts) — Adds static unit assertions banning `inArray` / `taggedRows` and requiring `crm_contact_tag` SQL `EXISTS` and `enqueueOutboxEventsBatch`.
- [`tests/integration/phase12-advanced-crm.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/phase12-advanced-crm.test.ts) — Adds 50,000-contact synthetic PostgreSQL parity, quota-exceeded, bounded-query, and multi-batch cursor test (`Broadcast scalability`), plus earlier `crm_contact_tag` cleanup before `crm_contact` teardown.

### 3.4 Finish Correction Files (`efdbd57f..c5852019`)
`2` files modified (`488 insertions(+), 137 deletions(-)`):

- [`src/server/services/crm-broadcasts.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-broadcasts.ts) — Adds `snapshotAndSummarizeBroadcastSegment` using `pg_temp.crm_bcast_eligible` (`ON COMMIT DROP`) populated in a single atomic MVCC statement (`classified AS MATERIALIZED`), and switches `createAndQueueCrmBroadcast` + `crm_bcast_rec_cursor` to consume strictly from the frozen staging table with staged/inserted count invariants.
- [`tests/integration/phase12-advanced-crm.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/phase12-advanced-crm.test.ts) — Adds `sampleMemoryPeak` (`5 ms` polling) for high-water heap/RSS deltas on `50k` preview and `976`-recipient batched enqueue (moving synthetic `computeReferenceForTag` computation after measured intervals), and adds deterministic PG regression `Broadcast snapshot consistency` (using an `AFTER INSERT ON crm_broadcast` trigger + concurrent `Promise.all` identical `requestId` + dispatch consent recheck).

---

## 4. Verification Results

All database-backed checks ran on disposable loopback infrastructure (`127.0.0.1`) with verified database identity prior to DDL, clean teardown on exit, and zero printed credentials.

### 4.1 Prior Remediation Checks (`e9e72c581698f6b2f1a0150604112ef4d9ecda70`)

| Check / Command | Scope | Outcome | Exact Counts / Identity / Evidence |
| --- | --- | --- | --- |
| `git diff --check` | All tracked edits | PASS (exit 0) | Clean formatting, zero conflict markers |
| `npm run deps:check` | Dependency versions | PASS (exit 0) | Lockfile & Next/React/Drizzle/Sharp baseline consistent |
| `npm run verify` | Repo invariants | PASS (exit 0) | `Repository verification passed. 75 migrations found.` |
| `npm run check` (`task-9243`) | Typecheck, lint, unit, security, audit, build | PASS (exit 0) | `tsc --noEmit`: 0 errors; `eslint .`: 0 errors (4 pre-existing warnings); `test:unit`: **423 / 423** across 7 suites (0 failed, 0 skipped); `test:security`: **83 / 83** (0 failed, 0 skipped); `security:audit`: **882 source files**, **199 mutating routes**; `next build`: **455 / 455** pages + standalone prepared |
| `npm run db:migrate` + focused `phase12-advanced-crm.test.ts` + full `npm run test:integration` (`task-9217`) | Disposable loopback PostgreSQL (`127.0.0.1:5432`) | PASS (exit 0) | DB: `anei_p12_rem_integ_1797265567_3136551`, user `anei`, `inet_server_addr` `172.24.0.4` (container bridge behind loopback); migrations `0000`–`0073` applied cleanly; focused Phase 12 integration: **6 / 6** pass (0 failed, 0 skipped); full `test:integration`: **386 / 386** pass (0 failed, 0 skipped, `158056ms`); post-exit `CLEANUP_DB_CHECK=0` |
| `npm run test:e2e:full` (`task-9247`) | Isolated PG + Redis + MinIO + SMTP across desktop & mobile (6 workers) | PASS (exit 0) | `chromium`: **110 / 110** pass (0 failed, 0 skipped, 0 flaky, `216178ms`); `mobile-chromium`: **110 / 110** pass (0 failed, 0 skipped, 0 flaky, `220450ms`); `phase12-advanced-crm.spec.ts` expected on both projects |

> **Note on intermediate failed runs preserved for honesty:**
> - **Intermediate PG Integration Runs (`task-9151`, `task-9171`, `task-9179`):** Initial test-assertion mismatches hit [`tests/integration/phase12-advanced-crm.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/phase12-advanced-crm.test.ts) (`task-9151` failed `5/6` focused at `:682` expecting prefixed `trigger_event_key`; `task-9171` failed `5/6` focused at `:717` on Drizzle-wrapped `cause.message`; `task-9179` failed `385/386` full at `:547` due to cross-run `whatsapp_webhook_event` dedup on hardcoded `wamid.bc.1`). Fixed and re-verified cleanly in `task-9217` (**6/6** focused, **386/386** full).
> - **PG Migration Rollback Drill (`task-9039` on `4f72ac8b`):** Applied `0073`, executed `drizzle/rollbacks/0073_advanced_crm_automations_broadcasts.down.sql` (`to_regclass('public.crm_automation_rule')` = NULL), and re-applied `0073` cleanly; no schema files changed after `4f72ac8b`.

### 4.2 Historical & Reproduced Mobile E2E Failure Attribution (Finding 4)
1. **Original Combined Run (`task-9071` on `4f72ac8b`):**
   - `chromium`: **110 / 110 passed**.
   - `mobile-chromium`: **108 / 110 passed**, **2 failed** (`tests/e2e/admin-connectivity-audit.spec.ts:5` and `tests/e2e/admin-support-and-creation.spec.ts:8`), both showing `ERREUR 404 Page introuvable` in `test-failed-1.png`.
   - Prior rerun (`task-9082`, `mobile-chromium` standalone): **110 / 110 passed**.
2. **Evidence & Cause Analysis:**
   - The `task-9071` failure screenshot proved a `404 Page introuvable` after clicking row `#1` on `/fr/admin/users`, **not** by itself which worker owned/deleted that row.
   - Code inspection ([`src/modules/admin/queries/admin-users.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/modules/admin/queries/admin-users.ts)) showed `getAdminUsers` defaults to `sort="joined"` (`u.created_at DESC`) with 60s cache TTL, so parallel Playwright workers creating and deleting ephemeral users share row `#1`.
   - **Live Reproduction During Remediation (`task-9228`):** After scoping `/fr/admin/users` via `?q=` in `admin-connectivity-audit.spec.ts` and Step 1 of `admin-support-and-creation.spec.ts`, Step 5 at line 171 of `admin-support-and-creation.spec.ts` had initially been left unfiltered (`page.goto("/ar/admin/users")` + `.first()`). Under parallel `mobile-chromium` execution (`task-9228`, `109 / 110`), Step 1 (filtered) passed while Step 5 (unfiltered) reproduced the exact `Erreur 404 Page introuvable` (`test-failed-1.png` + `error-context.md`).
   - Scoping Step 5 to `/ar/admin/users?q=${encodeURIComponent(admin.email)}` and `a[href*="/admin/users/${admin.userId}"]` removed the last shared-row collision, yielding **110 / 110** on both `chromium` and `mobile-chromium` in parallel reruns (`task-9247`, `task-9414`).

### 4.3 Post-Scalability Verification & Synthetic Benchmark (`8deccf117cf45ea1ac08ee01987d9e8bb4007a1d`)

| Check / Command | Scope | Outcome | Exact Counts / Identity / Evidence |
| --- | --- | --- | --- |
| `git diff --check` | All tracked edits | PASS (exit 0) | Clean formatting, zero conflict markers |
| `npm run deps:check` | Dependency versions | PASS (exit 0) | Consistent lockfile baseline |
| `npm run verify` | Repo invariants | PASS (exit 0) | `Repository verification passed. 75 migrations found.` |
| `npm run check` (`task-9408`) | Typecheck, lint, unit, security, audit, build | PASS (exit 0) | `tsc --noEmit`: 0 errors; `eslint .`: 0 errors (4 pre-existing warnings); `test:unit`: **423 / 423** across 7 suites (0 failed, 0 skipped); `test:security`: **83 / 83** (0 failed, 0 skipped); `security:audit`: **882 source files**, **199 mutating routes**; `next build`: **455 / 455** pages + standalone prepared |
| `npm run db:migrate` + focused `phase12-advanced-crm.test.ts` + full `npm run test:integration` (`task-9402`) | Disposable loopback PostgreSQL (`127.0.0.1:5432`) | PASS (exit 0) | DB: `anei_p12_scale_integ_1797268800_3268085`, user `anei`, `inet_server_addr` `172.24.0.4` (container bridge behind loopback); migrations `0000`–`0073` applied cleanly; focused Phase 12 integration: **7 / 7** pass (0 failed, 0 skipped, `36573.4ms`); full `test:integration`: **387 / 387** pass (0 failed, 0 skipped, `598996.6ms`); `CLEANUP_DB_CHECK=0` |
| `npm run test:e2e:full` (`task-9414`) | Isolated PG + Redis + MinIO + SMTP across desktop & mobile (6 workers) | PASS (exit 0) | `chromium`: **110 / 110** pass (0 failed, 0 skipped, 0 flaky, `260813ms`); `mobile-chromium`: **110 / 110** pass (0 failed, 0 skipped, 0 flaky, `219992ms`); `phase12-advanced-crm.spec.ts` expected on both projects |

**Recorded Synthetic Loopback Measurement (`task-9402` — `Broadcast scalability`):**
- **Setup:** Disposable local PostgreSQL (`127.0.0.1:5432`) seeded with **`50,000` org contacts** (`ARCHIVED`, `whatsapp_suppressed`, `whatsapp_opt_out_at`, `whatsapp_opt_in=false`, invalid phones `'123'` / `'+21 000 001'` / `'21600001'`, and mixed legacy/duplicate formats `+216 (22) ...`, `22 xxx xxx`, `00216 22...`, `22-xxxxxx`), `tagLarge` on `40,000` contacts (`38,400` ACTIVE, **`6,100` eligible**), `tagBatch` on `1,600` contacts (**`976` eligible**), plus `200` isolated `otherOrg` contacts; SQL query counts tracked on `PgClient.prototype.query`.
- **Measurements:**
  - **40k/50k Preview (`previewCrmBroadcast`):** **5 SQL queries**, `884.4 ms` (focused) / `890.6 ms` (parallel full suite); exact parity across all counters + 20 `sampleRecipients` vs JS reference evaluator.
  - **40k/50k Quota Exceeded (`createAndQueueCrmBroadcast`, `dailyLimit=500`, `usedToday=0`):** **8 SQL queries**, `842.5 ms` (focused) / `828.7 ms` (parallel full suite); returned `daily_limit_exceeded` (`requested=6100, remaining=500`), zero DB writes.
  - **Exhausted Quota Short-Circuit (`remaining=0`, `tagLarge` 40k):** **7 SQL queries** (short-circuits before scanning `crm_contact`).
  - **Multi-Batch Personalized Enqueue (`tagBatch`, `976` recipients, `CONTACT_FIRST_NAME`):** **28 SQL queries** across 4 cursor batches of 250 (`697.8 ms` focused / `754.8 ms` parallel full suite — vs >2,900 queries under N+1); 1:1 `contactId`, `normalizedPhone`, and `bodyParameters` match against JS reference evaluator.
  - **Node Process Memory:** `heapUsed` `69.6 MB` before -> `61.8 MB` after preview -> `71.1 MB` after enqueue (`rss = 186.6 MB`) in focused run; `53.0 MB -> 45.4 MB -> 54.7 MB` (`rss = 150.3 MB`) in parallel run.
- **Caveat:** These numbers measure correctness, O(1)/bounded memory, and query batching on a local loopback Docker PostgreSQL instance; they do **not** establish production cloud database capacity, connection-pool saturation, or Meta Cloud API send throughput.
- **Intermediate Scalability Verification Runs Preserved for Honesty:**
  - `task-9340`: `npm run security:audit` failed on two initial `sql.raw` calls in `crm-broadcasts.ts`; removed both `sql.raw` calls before `task-9351` passed `security:audit`.
  - `task-9357`: Focused (`7/7`) and full `test:integration` (`387/387`) passed (`CLEANUP_DB_CHECK=0`), but `pool.query` spy missed `PoolClient.query` inside `db.transaction` (`0` logged for `tx` counters) and `cleanupOrgsAndUsers` hit slow cascading teardown (`507s` in parallel). Fixed both in `tests/integration/phase12-advanced-crm.test.ts`.
  - `task-9391`: `pool.connect` wrapper conflicted with `node-pg` callback `pool.connect(cb)` (`TypeError` on `pool.query`); replaced with `PgClient.prototype.query` instrumentation cleanly in `task-9402`.

### 4.4 Finish Correction Verification & Sampled Peak Memory (`c58520195728aefa8032871868379a59c78d216c`)

| Check / Command | Scope | Outcome | Exact Counts / Identity / Evidence |
| --- | --- | --- | --- |
| `git diff --check` (`task-9532`) | All tracked edits | PASS (exit 0) | Clean formatting, zero conflict markers |
| `npm run deps:check` (`task-9532`) | Dependency versions | PASS (exit 0) | Consistent lockfile baseline |
| `npm run verify` (`task-9532`) | Repo invariants | PASS (exit 0) | `Repository verification passed. 75 migrations found.` |
| `npm run check` (`task-9532`) | Typecheck, lint, unit, security, audit, build | PASS (exit 0) | `tsc --noEmit`: 0 errors; `eslint .`: 0 errors (4 pre-existing warnings); `test:unit`: **423 / 423** (0 failed, 0 skipped); `test:security`: **83 / 83** (0 failed, 0 skipped); `security:audit`: **882 source files**, **199 mutating routes**; `next build`: **455 / 455** pages + standalone prepared |
| `npm run db:migrate` + focused `tsx --conditions=react-server --test tests/integration/phase12-advanced-crm.test.ts` + full `npm run test:integration` (`task-9532`) | Disposable loopback PostgreSQL (`127.0.0.1:5432`) | PASS (exit 0) | DB: `anei_p12_finish_db`, owner `anei`; migrations `0000`–`0073` applied cleanly; focused Phase 12 integration: **8 / 8** pass (0 failed, 0 skipped); full `test:integration`: **388 / 388** pass (0 failed, 0 skipped, `495476ms`); `CLEANUP_DB_CHECK: 0` |
| `npm run test:e2e:full` (`task-9558`, rerun) | Isolated PG + Redis + MinIO + SMTP across desktop & mobile (6 workers) | PASS (exit 0) | `chromium`: **110 / 110** pass (0 failed, 0 skipped, 0 flaky, `236659ms`); `mobile-chromium`: **110 / 110** pass (0 failed, 0 skipped, 0 flaky, `241581ms`); `phase12-advanced-crm.spec.ts` passed on both projects |

**Sampled High-Water Memory Measurement (`task-9532` — `Broadcast scalability`):**
- **Sampling Method & Heap Isolation:** `sampleMemoryPeak(fn)` polls `process.memoryUsage()` every **`5 ms`** from baseline through completion (plus final reading), recording high-water `heapUsed` and `rss` deltas relative to each operation's pre-call baseline. Both synthetic reference evaluators (`computeReferenceForTag(tagLarge.id)` and `computeReferenceForTag(tagBatch.id)`) run strictly **after** all measured preview, quota-reject, and batch-enqueue intervals, so zero synthetic contact arrays are retained in JS heap during measurement.
- **50,000-Contact Preview (`previewCrmBroadcast`, `tagLarge` `38,400` active / `6,100` eligible):** **5 SQL queries**, **`861.1 ms`** (`170` samples, focused) / **`995.5 ms`** (`196` samples, parallel full suite); `heapUsed` `40.5 -> 40.8 MB` (**`+0.4 MB`** peak delta focused; `45.9 -> 46.2 MB`, **`+0.4 MB`** parallel); `rss` `157.0 -> 157.0 MB` (**`0 MB`** focused; `138.2 -> 138.2 MB`, **`0 MB`** parallel).
- **50,000-Contact Quota-Exceeded Reject (`createAndQueueCrmBroadcast`, `dailyLimit=500`, `usedToday=0`):** **10 SQL queries** (`DROP TEMP TABLE` + `CREATE TEMP TABLE` + atomic CTE summary returning early without staging), **`879.1 ms`** (focused) / **`889.9 ms`** (parallel); `heapUsed` peak delta **`+0.5 MB`**, `rss` peak delta **`0 MB`**; zero permanent rows persisted.
- **Exhausted Quota Short-Circuit (`remaining=0`):** **7 SQL queries** (short-circuits before touching `crm_contact`).
- **Multi-Batch Personalized Enqueue (`tagBatch`, `976` eligible across 4 cursor batches of 250):** **30 SQL queries**, **`572.7 ms`** (`78` samples, focused) / **`1303.9 ms`** (`217` samples, parallel); `heapUsed` `41.3 -> 56.6 MB` (**`+15.3 MB`** peak delta focused) / `46.7 -> 50.2 MB` (**`+3.5 MB`** parallel); `rss` `157.0 -> 160.4 MB` (**`+3.4 MB`** focused) / `138.2 -> 142.7 MB` (**`+4.5 MB`** parallel).
- **Snapshot-Consistency Regression (`Broadcast snapshot consistency`, `task-9532` PASS):** Installs a PostgreSQL `AFTER INSERT ON crm_broadcast` trigger that revokes consent (`cRevoked`), blanks first name/corrupts phone (`cKeep`), and opts in a late contact (`cLate`) **after** `snapshotAndSummarizeBroadcastSegment` runs and **before** `crm_bcast_rec_cursor` consumes rows, combined with `Promise.all` concurrent duplicate `requestId`. Asserts: single `crm_broadcast` row with `total_targeted = 2`, `[created=true, false]`, `crm_broadcast_recipient = 2`, `whatsapp_message = 2` (retaining snapshot `'KeepName'` + `'21625200001'`), `outbox_event = 2`, quota `usedToday = 2` / `remainingToday = 0`, and dispatch-time consent recheck sending only `cKeep` (`providerCalls = 1`) while blocking `cRevoked` as `SKIPPED` / `CONSENT_REVOKED`.
- **Intermediate Failed Runs on `c5852019` Development Preserved for Honesty:**
  - `task-9509`: Direct `npx tsx --test` (missing `--conditions=react-server` used by `npm run test:integration`) hit `server-only` import guard, and initial snapshot assertion queried nonexistent `whatsapp_message.crm_contact_id` (`contact_id`). Fixed to use `tsx --conditions=react-server --test` and `contact_id`.
  - `task-9526`: Snapshot test passed `7/8` assertions but failed at `:1489` because post-enqueue quota `previewAfter` passed `parameterMode: "NONE"` against 1-parameter template `welcome_approved` (`invalid_parameters`). Updated to `parameterMode: "CONTACT_FIRST_NAME"`, passing **8/8** focused and **388/388** full in `task-9532`.
  - `task-9546` (First combined E2E run on `c5852019`): `mobile-chromium` passed **110 / 110** (`phase12-advanced-crm.spec.ts` passed), while `chromium` reported **108 passed, 1 failed, 1 did not run** (`tests/e2e/assessment-experience.spec.ts:112` timed out waiting 5s on `.assessment-attempt-table [role="row"]` to reach count 3, seeing 2 rows during concurrent worker load). Re-ran `npm run test:e2e:full` cleanly in `task-9558`: **`chromium` 110 / 110** and **`mobile-chromium` 110 / 110**.

---

## 5. Visual & Accessibility Verification (FR & AR RTL, Desktop & Mobile)

Fresh screenshots regenerated during `task-9558` (`c5852019`) under `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-12/` (`12` PNGs total) with FR and AR/RTL broadcast desktop (`1440px`) and mobile (`375px`) captures (`crm-broadcasts-fr-chromium.png`, `crm-broadcasts-ar-rtl-chromium.png`, `crm-broadcasts-fr-mobile-chromium.png`, `crm-broadcasts-ar-rtl-mobile-chromium.png`) visually inspected via `view_file`:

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

Verified programmatically across `[1440, 1280, 1024, 768, 375]`px in `tests/e2e/phase12-advanced-crm.spec.ts`: `scrollWidth <= clientWidth` (no horizontal overflow), true `dir="rtl"` mirrored Admin Console shell & `<span dir="ltr">` date ranges on reports, visible focus ring on `Tab` navigation, and `prefers-reduced-motion: reduce` media emulation.

---

## 6. Findings & Acceptance Criteria Traceability

| Finding / Requirement | Code Enforcement | Reproducible Test & Result |
| --- | --- | --- |
| **Finding 1:** Learner appointment booking triggers `APPOINTMENT_CREATED` automation atomically | `bookLearnerAppointment` calls `enqueueMatchingCrmAutomations` (`sourceEventKey: \`appointment-created:\${row.id}\``) inside `db.transaction` in [`learner-appointments.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/learner-appointments.ts) | `tests/integration/phase12-advanced-crm.test.ts` (`bookLearnerAppointment atomically triggers APPOINTMENT_CREATED automation once and rolls back booking if outbox persistence fails`): `task-9217`, `task-9402`, `task-9532` PASS |
| **Finding 2:** Broadcast parameter preflight & preview/enqueue atomicity | `summarizeBroadcastSegment` / `snapshotAndSummarizeBroadcastSegment` (`buildClassifiedSegmentCte`) + cursor batch `resolveContactTemplateParameters` validate every eligible recipient before any DB/quota write in [`crm-broadcasts.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-broadcasts.ts) | `tests/integration/phase12-advanced-crm.test.ts` (`Broadcast preview and enqueue agree on blank/whitespace personalization eligibility and leave zero partial rows on failure`): `task-9217`, `task-9402`, `task-9532` PASS |
| **Finding 3:** Concurrent broadcast `requestId` idempotency serialized safely | Per-request advisory lock `pg_advisory_xact_lock(hashtext('crm-broadcast-req:...'))` under `READ COMMITTED` acquired prior to lookup & daily quota lock in [`crm-broadcasts.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-broadcasts.ts) | `tests/integration/phase12-advanced-crm.test.ts` (`Promise.all` identical `requestId`: PASS in `task-9217`, `task-9402`, `task-9532`) + real-HTTP `Promise.all` `POST /api/admin/crm/broadcasts` in [`tests/e2e/phase12-advanced-crm.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/phase12-advanced-crm.spec.ts) (`task-9247`, `task-9414`, `task-9558` PASS) |
| **Finding 4:** Shared `/admin/users` parallel E2E race diagnosis & removal | Unique per-test user query `?q=${encodeURIComponent(admin.email)}` & user-ID link selector in [`admin-connectivity-audit.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/admin-connectivity-audit.spec.ts) and [`admin-support-and-creation.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/admin-support-and-creation.spec.ts) | Reproduced 404 in `task-9228`, eliminated in `task-9247`, `task-9414`, and `task-9558` (`110/110` `chromium`, `110/110` `mobile-chromium`) |
| **Scalability Finding & Sampled Peak Memory:** Bounded broadcast audience evaluation, org-scoped SQL `EXISTS`, early quota reject, cursor batching & 5ms sampled RSS/heap deltas | `buildOrgScopedTagExistsSql`, `summarizeBroadcastSegment`, `remainingQuota <= 0` early exit, `NO SCROLL CURSOR` `FETCH FORWARD 250`, [`enqueueOutboxEventsBatch`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queue/outbox.ts) | `tests/unit/phase12-advanced-crm.test.ts` + `tests/integration/phase12-advanced-crm.test.ts` (`Broadcast scalability`: `50k` contacts, `38.4k` tag segment, `previewQueries=5`, `quotaRejectQueries=10`, `batchQueries=30`, `zeroQuotaQueries=7`, `sampleMemoryPeak` `5ms` polling post-deferred ref arrays in `task-9532` PASS) |
| **Finish Finding (Audience Snapshot Race):** Summary, quota check, persisted campaign total, and queued recipients derive from one atomic MVCC snapshot | `snapshotAndSummarizeBroadcastSegment` writes `classified AS MATERIALIZED (...)` once into `pg_temp.crm_bcast_eligible (ON COMMIT DROP)`, preserves `READ COMMITTED` `requestId` lock visibility, and enforces `stagedCount === eligibleCount === insertedTotal` in [`crm-broadcasts.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/crm-broadcasts.ts) | `tests/integration/phase12-advanced-crm.test.ts` (`Broadcast snapshot consistency`: `AFTER INSERT ON crm_broadcast` trigger mutating consent/phone/name + late opt-in + concurrent `Promise.all` `requestId` + dispatch consent recheck in `task-9532` PASS) |
| Bounded automation triggers, actions, statuses, loop guard, dispatch consent/template rechecks, daily quota, TZ rollover, PG reporting, & cross-org/VIEWER denial | `permissions.ts`, `crm-automations.ts`, `crm-broadcasts.ts`, `whatsapp-template-send.ts`, `crm-advanced-auth.ts`, `crm-advanced.ts` | `tests/unit/phase12-advanced-crm.test.ts` + `tests/integration/phase12-advanced-crm.test.ts` (**8/8**) + `tests/e2e/phase12-advanced-crm.spec.ts` (desktop & mobile) |

---

## 7. Known Limits & Checks Explicitly NOT RUN

The following checks were **NOT RUN** in this local verification environment:
- **Live Meta Cloud API Delivery:** Live Meta Graph API sends using production credentials or external customer phone numbers were **NOT RUN** (integration tests stub `globalThis.fetch`; E2E runs with `ENABLE_WHATSAPP=false`).
- **Production Load Testing (`npm run test:load`):** **NOT RUN** (no production cluster or sustained k6 load target attached).
- **Remote CI Workflows:** **NOT RUN** (all runs executed locally on isolated loopback services).
- **Database Backup / Restore Drills:** **NOT RUN** (schema safety verified only via clean forward/rollback/reapply migration scripts on disposable local PostgreSQL).
