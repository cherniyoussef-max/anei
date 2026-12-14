# Phase 10 Report — AI Core Alignment, Sensitive Tool Human Approval (10F) & Deterministic Safety Evals (10G)

- **Branch:** `feat/r2-quiz-course-experience`
- **Phase 09 Baseline SHA:** `1d5c939fc3fa5437f1b693a4aafcb5588c2e62cc` (`docs(reports): record cleanup PG query deadlines, reserved DB budget, and c9b507c verification`)
- **Initial Phase 10 Implementation SHA:** `ba55a3061290325b912616984e083b07e733784d` (`feat(ai,security): complete Phase 10F sensitive human-approval workflow and Phase 10G FR/AR safety evals`)
- **Phase 10F UI / Reconciliation SHA:** `c26578a2c07cd617f658eef9c9aaf49c0636bcfa` (`feat(ai,admin): add first-party Phase 10F approval UI, hash-bound confirmation, and post-commit audit reconciliation`)
- **Follow-up Starting Report SHA:** `1c018f72bd98739c9aba2f4abafdb1f497655ab5` (`docs(reports): record Phase 10F UI, hash-bound confirmation, reconcile verification, and c26578a`)
- **Final Tested Follow-up Implementation SHA:** `362c0b07617f532679a6cd0a0713406bf2a96188` (`fix(ai,admin): enforce shared org proposal auth across all read/mutation routes, remove unused end_teacher_assignment reason, and polish mobile RTL QA`)
- **Final Report Commit:** Committed separately on `feat/r2-quiz-course-experience` immediately after `362c0b07617f532679a6cd0a0713406bf2a96188` (touching only this report).
- **Boundary & Posture:** Stopped before Phase 11 for independent Codex review. Preserved `main` and `redesign-v4` untouched. No deployment was performed. `ENABLE_AI=false` and `ENABLE_MCP=false` remain off by default and enforced off in production ([`.env.example`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/.env.example), [`env.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/env.ts)).
- **Live AI Provider Verification Status:** **NOT RUN** (no live OpenAI/Azure OpenAI API keys configured or exercised; 10G evals use deterministic, provider-independent test doubles and frozen untrusted fixtures).
- **Production Load / Soak Verification Status:** **NOT RUN** (all functional, integration, and E2E verification ran against disposable isolated PostgreSQL, Redis, MinIO, Mailpit, and standalone Next.js instances).

---

## 1. Phase 10A–10G Acceptance Matrix

| Milestone | Scope | Outcome & Evidence |
| --- | --- | --- |
| **10A / 10B** | AI Core contracts (`LLMProvider`, `EmbeddingProvider`, `Retriever`, `ConversationRepository`, `ToolRegistry`, `AIUsageMeter`), pgvector RAG, `ai_tool_execution`, 4 READ + 3 `BUSINESS_WRITE` tools | [`contracts.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/ai/contracts.ts), [`rag-security.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/unit/rag-security.test.ts), [`ai-core.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/ai-core.test.ts), [`structured-tool-calling.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/structured-tool-calling.test.ts). |
| **10C** | Controlled tool expansion (`get_my_enrollments`, `get_student_progress`, `get_cohort_information`, `create_crm_note`, `add_crm_tag`, `enroll_student`) | [`read-expansion.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/tools/definitions/read-expansion.ts), [`low-risk-tools.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/tools/definitions/low-risk-tools.ts), [`business-expansion.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/tools/definitions/business-expansion.ts), [`tools-expansion.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/tools-expansion.test.ts). |
| **10D** | Single-registry MCP HTTP transport, actor-aware allowlist (`user` vs read-only `service`), scoped credential auth & dual-layer rate limits | [`server.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/mcp/server.ts), [`allowlist.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/mcp/allowlist.ts), [`mcp-single-registry.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/unit/mcp-single-registry.test.ts), [`mcp-http.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/mcp-http.test.ts), [`mcp-disabled.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/mcp-disabled.test.ts). `SENSITIVE` tools remain strictly excluded from MCP. |
| **10E** | Hardened n8n internal webhook auth, directional token split, atomic claim/status state transitions, node exclusions | [`executions.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/automation/executions.ts), [`automation.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/automation.test.ts), [`automation-repair.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/security/automation-repair.test.ts). |
| **10F** | Reachable human approval workflow for `SENSITIVE` tools (`assign_teacher`, `end_teacher_assignment`), shared active org-membership authorization across every read/mutation endpoint, hash-bound confirmation without client arguments, post-commit reconciliation, and FR/AR RTL Admin UI | [`AdminSensitiveApprovalsConsole.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/components/admin/AdminSensitiveApprovalsConsole.tsx), [`approvals/page.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/%5Blocale%5D/admin/approvals/page.tsx), [`http-handlers.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/tools/http-handlers.ts), [`execution.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/tools/execution.ts), [`sensitive-tools.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/tools/definitions/sensitive-tools.ts), [`0072_ai_tool_approval_ui_reconcile.sql`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/drizzle/0072_ai_tool_approval_ui_reconcile.sql), [`ai-sensitive-approval.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/ai-sensitive-approval.test.ts), [`admin-sensitive-approvals.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/admin-sensitive-approvals.spec.ts). |
| **10G** | Deterministic provider-independent FR/AR prompt-injection, retrieval exfiltration, cross-tenant, tool-bypass, unsafe-args, and disclosure evaluations | [`types.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/ai/evals/types.ts), [`fixtures.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/ai/evals/fixtures.ts), [`runner.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/ai/evals/runner.ts), [`run-ai-evals.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/scripts/run-ai-evals.ts), [`ai-safety-evals.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/unit/ai-safety-evals.test.ts). |

---

## 2. Phase 10F Architecture & Security Follow-up (`c26578a2` + `362c0b07`)

### 2.1 Autonomous LLM / MCP Exclusion Preserved + Scoped First-Party & Feature-Gated Routes
- `ControlledToolRegistry.getAllowedTools()`, `processAiChatTurn`, and `MCP_TOOLS` continue excluding `SENSITIVE` tools (`assign_teacher`, `end_teacher_assignment`).
- Authenticated, origin-checked (`isTrustedMutation`), RBAC-gated (`getAdminSessionFor("relationships.manage")`), rate-limited (`adminMutationRateLimit`) endpoints under `/api/admin/tool-approvals/*` work cleanly with `ENABLE_AI=false`; `/api/ai/tools/{propose,pending,confirm,reject}` remain strictly gated by `ENABLE_AI` (`403` when false).

### 2.2 Shared Server-Side Organization Authorization Rule (`362c0b07`)
- Added canonical [`authorizeOrganizationProposalAccess(userId, organizationId)`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/tools/execution.ts) requiring:
  - Live authenticated user record in `user`.
  - For any organization-scoped proposal (`organizationId !== null`): platform `hasAdminPermission(liveUser.role, "relationships.manage")`, active organization (`organization.status === "ACTIVE"`), and active `OWNER` or `MANAGER` membership (`organization_membership.status === "ACTIVE"` and `canManageTeacherAssignments(role)`) in that exact organization.
  - Explicitly preserves `organizationId === null` non-org actor-owned proposals under strict `eq(aiToolExecution.userId, userId)` + `isNull(aiToolExecution.organizationId)` isolation.
- Enforced this shared rule BEFORE any proposal read, lazy expiry transition (`PROPOSED -> EXPIRED`), confirmation, rejection, or reconciliation across:
  - [`http-handlers.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/tools/http-handlers.ts): `handleAdminGetApprovalGet`, `handleAdminConfirmApprovalPost`, `handleAdminRejectApprovalPost`, `handleAdminReconcileApprovalPost`, `handleAuthenticatedToolPendingList`, `handleAuthenticatedToolConfirm`, `handleAuthenticatedToolReject` (alongside `resolveAdminManagedOrganizations` in list/propose), returning `403` with zero summary data and zero DB/audit mutations when access is revoked or the organization is `SUSPENDED`.
  - [`execution.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/tools/execution.ts): `listActorToolProposals`, `getActorToolProposal`, `confirmReviewedProposal`, `rejectExecution`, `reconcileToolExecution`.

### 2.3 Unused Free-Text `reason` Removed From `end_teacher_assignment` (`362c0b07`)
- Because `endTeacherAssignment(actorUserId, assignmentId)` does not consume or persist a `reason` string, removed `reason` from [`EndTeacherAssignmentInput`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/tools/definitions/sensitive-tools.ts) (strict `.strict()` schema now rejects free-text `reason` with `400` so nothing unused is stored in `validated_payload`), removed `#composer-reason-input` from [`AdminSensitiveApprovalsConsole.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/components/admin/AdminSensitiveApprovalsConsole.tsx), set `hasRedactedNotes: false` in `endTeacherAssignmentTool.summarize`, and updated [`EVAL-CT-AR-01`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/ai/evals/runner.ts) & tests cleanly.

### 2.4 UI Settling, Mobile `375px` RTL Fix & Screenshot Inspection (`362c0b07`)
- Synchronized `handleProposeSubmit`, `handleConfirm`, `handleReject`, and `handleReconcile` in [`AdminSensitiveApprovalsConsole.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/components/admin/AdminSensitiveApprovalsConsole.tsx) so `await loadWorkspace(...)` and `await loadSelectedDetail(...)` complete *before* showing confirmation feedback, and split `actingAction` busy labels (`Exécution...` vs `Rejet...` vs `Réconciliation...`).
- Replaced `shrink-0` on the header controls wrapper with `w-full min-w-0 flex-col sm:flex-row sm:items-end md:w-auto` and gave `#approvals-org-select` `w-full min-w-0 max-w-full truncate text-xs sm:text-sm` + `dir="auto"` on options so Latin/French org names under Arabic RTL at `375px` start cleanly without left-edge clipping or horizontal overflow.
- Visually inspected updated desktop and explicit `375x812` mobile screenshots captured after settled queue waits:
  - [`approvals-fr-chromium.png`](file:///home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-10f-v2/approvals-fr-chromium.png)
  - [`approvals-ar-rtl-chromium.png`](file:///home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-10f-v2/approvals-ar-rtl-chromium.png)
  - [`approvals-fr-mobile-chromium.png`](file:///home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-10f-v2/approvals-fr-mobile-chromium.png)
  - [`approvals-ar-rtl-mobile-chromium.png`](file:///home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-10f-v2/approvals-ar-rtl-mobile-chromium.png)

---

## 3. Git Diff Totals & Changed Files

- **`ba55a3061290325b912616984e083b07e733784d`**: `23 files changed, 3218 insertions(+), 429 deletions(-)`
- **`c26578a2c07cd617f658eef9c9aaf49c0636bcfa`**: `22 files changed, 3933 insertions(+), 165 deletions(-)`
- **Follow-up `362c0b07617f532679a6cd0a0713406bf2a96188` (`git show --shortstat`):** `8 files changed, 681 insertions(+), 82 deletions(-)` — all Modified (`M`):
  - `src/components/admin/AdminSensitiveApprovalsConsole.tsx`
  - `src/server/ai/evals/runner.ts`
  - `src/server/tools/definitions/sensitive-tools.ts`
  - `src/server/tools/execution.ts`
  - `src/server/tools/http-handlers.ts`
  - `tests/e2e/admin-sensitive-approvals.spec.ts`
  - `tests/integration/ai-sensitive-approval.test.ts`
  - `tests/security/ai-sensitive-approval.test.ts`

---

## 4. Reproducible Verification Results (All Run Against Final `362c0b07` Code)

| Check | Exact Command / Environment | Result & Exact Counts |
| --- | --- | --- |
| Diff hygiene | `git diff --check 1c018f72bd98739c9aba2f4abafdb1f497655ab5` | PASS (exit `0`, clean) |
| Dependencies | `npm run deps:check` | PASS (`Dependency baseline is consistent.`) |
| Combined check & build | `npm run check` (`typecheck`, `lint`, `test:unit`, `test:security`, `security:audit`, `build`) | PASS (`tsc --noEmit` exit `0`; `eslint` `0` errors; `test:unit`: `410` passed, `0` failed, `0` skipped; `test:security`: `83` passed, `0` failed, `0` skipped; `security:audit` PASS; `build` standalone PASS) |
| Deterministic 10G eval CLI | `./node_modules/.bin/tsx --conditions=react-server scripts/run-ai-evals.ts` | PASS (`16/16` passed, `0` failed across `6` categories and `fr`/`ar` locales; `liveModelQualityEvaluated: false`) |
| Isolated migration & rollback drill (`0000` -> `0072`) | Isolated PG `anei_p10f_fu_*`: `npm run db:migrate`, `0072.down.sql` (`remaining_0072_cols = 0`), re-apply `0072.sql` | PASS (`0000`..`0072` applied, rolled back, and re-applied cleanly; temp DB dropped on exit) |
| Focused AI/MCP/Automation integration | Isolated migrated PG: `ai-sensitive-approval.test.ts`, `ai-core.test.ts`, `tools-expansion.test.ts`, `structured-tool-calling.test.ts`, `mcp-http.test.ts`, `mcp-disabled.test.ts`, `automation.test.ts` | PASS (`75` passed, `0` failed, `0` skipped) |
| Full integration suite | `TEST_DATABASE_URL=$ISO_URL DATABASE_URL=$ISO_URL npm run test:integration` | PASS (`377` passed, `0` failed, `0` skipped, `131192.99ms`) |
| Full E2E (`chromium` & `mobile-chromium`) | `ANEI_E2E_JSON_DIR=/tmp/anei-p10f-e2e-v2 npm run test:e2e:full` | **`chromium` PASS** (`passed=105`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=105`, `durationMs=196820`); **`mobile-chromium` PASS** (`passed=105`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=105`, `durationMs=200882`) |
| Degraded reporting E2E | `npm run test:e2e:reporting-degraded` | PASS (`1` passed, `0` failed, `0` skipped in `9.2s`) |
| Live LLM / OpenAI / Azure provider tests | — | **NOT RUN** (no authorized live vendor API keys configured or used) |
| Production load / soak testing | — | **NOT RUN** (disposable local services only) |

---

## 5. Remaining Limits

- **Live Model / Provider Verification (`NOT RUN`):** `ENABLE_AI` and `ENABLE_MCP` remain disabled by default and blocked in production ([`env.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/env.ts)); deterministic test doubles do not benchmark live LLM vendor quality or latency.
- **Production Concurrency Load (`NOT RUN`):** Revocation, organization deactivation, concurrent confirm, and trigger-based post-commit reconciliation tests validate correctness on isolated disposable local PostgreSQL, not under multi-instance production load.
