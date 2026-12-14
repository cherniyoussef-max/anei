import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

test("Phase 10F Security: confirmation & rejection routes enforce AI feature flag, trusted origin, fresh session, and rate limits", async () => {
  for (const relPath of [
    "src/app/api/ai/tools/confirm/route.ts",
    "src/app/api/ai/tools/reject/route.ts",
    "src/app/api/ai/chat/route.ts",
  ]) {
    const content = await readFile(path.resolve(process.cwd(), relPath), "utf8");
    assert.match(content, /env\.ENABLE_AI/, `${relPath} must check env.ENABLE_AI`);
    assert.match(content, /isTrustedMutation\s*\(/, `${relPath} must enforce isTrustedMutation`);
    assert.match(content, /getFreshSession\s*\(/, `${relPath} must enforce getFreshSession`);
    assert.match(content, /consumeRateLimit\s*\(/, `${relPath} must enforce consumeRateLimit`);
  }
});

test("Phase 10F Security: SENSITIVE tools cannot be listed over MCP or executed directly by LLM loop", async () => {
  const mcpAllowlist = await readFile(path.resolve(process.cwd(), "src/server/mcp/allowlist.ts"), "utf8");
  assert.doesNotMatch(mcpAllowlist, /name:\s*"assign_teacher"/);
  assert.doesNotMatch(mcpAllowlist, /name:\s*"end_teacher_assignment"/);

  const registrySource = await readFile(path.resolve(process.cwd(), "src/server/tools/registry.ts"), "utf8");
  assert.match(registrySource, /if\s*\(toolDef\.riskLevel\s*===\s*"SENSITIVE"\)\s*continue;/);

  const chatTurnSource = await readFile(path.resolve(process.cwd(), "src/server/ai/chat-turn.ts"), "utf8");
  assert.match(chatTurnSource, /tool\.riskLevel\s*===\s*"SENSITIVE"/);
  assert.match(chatTurnSource, /tool\.riskLevel\s*!==\s*"READ"\s*&&\s*tool\.riskLevel\s*!==\s*"LOW_RISK_WRITE"/);
});

test("Phase 10F Security: execution engine binds org/actor/tool/canonical hash and sanitizes audit logs", async () => {
  const execSource = await readFile(path.resolve(process.cwd(), "src/server/tools/execution.ts"), "utf8");
  assert.match(execSource, /orgMatchCondition\s*\(/);
  assert.match(execSource, /eq\(aiToolExecution\.toolName,\s*tool\.name\)/);
  assert.match(execSource, /eq\(aiToolExecution\.userId,\s*context\.userId\)/);
  assert.match(execSource, /eq\(aiToolExecution\.inputHash,\s*(expectedInputHash|inputHash)\)/);
  assert.match(execSource, /ai\.tool\.proposed/);
  assert.match(execSource, /ai\.tool\.approved/);
  assert.match(execSource, /ai\.tool\.rejected/);
  assert.match(execSource, /ai\.tool\.expired/);
  assert.match(execSource, /ai\.tool\.failed/);
  assert.match(execSource, /ai\.tool\.executed/);
  assert.match(execSource, /sanitizeLogPayload/);
});

test("Phase 10F Security: admin approval and AI proposal/pending routes enforce auth, origin, and rate limits without client confirm arguments", async () => {
  for (const relPath of [
    "src/app/api/admin/tool-approvals/route.ts",
    "src/app/api/admin/tool-approvals/[id]/confirm/route.ts",
    "src/app/api/admin/tool-approvals/[id]/reject/route.ts",
    "src/app/api/admin/tool-approvals/[id]/reconcile/route.ts",
  ]) {
    const content = await readFile(path.resolve(process.cwd(), relPath), "utf8");
    assert.match(content, /isTrustedMutation\s*\(/, `${relPath} must enforce isTrustedMutation`);
    assert.match(content, /getAdminSessionFor\s*\(/, `${relPath} must enforce getAdminSessionFor`);
    assert.match(content, /adminMutationRateLimit\s*\(/, `${relPath} must enforce adminMutationRateLimit`);
  }

  for (const relPath of [
    "src/app/api/ai/tools/propose/route.ts",
    "src/app/api/ai/tools/pending/route.ts",
  ]) {
    const content = await readFile(path.resolve(process.cwd(), relPath), "utf8");
    assert.match(content, /env\.ENABLE_AI/, `${relPath} must gate on env.ENABLE_AI`);
    assert.match(content, /getFreshSession\s*\(/, `${relPath} must enforce getFreshSession`);
  }

  const handlersSource = await readFile(path.resolve(process.cwd(), "src/server/tools/http-handlers.ts"), "utf8");
  assert.match(handlersSource, /adminConfirmBodySchema\s*=\s*z[\s\S]*expectedInputHash[\s\S]*\.strict\(\)/);
  const confirmSchemaSlice = handlersSource.slice(
    handlersSource.indexOf("const adminConfirmBodySchema"),
    handlersSource.indexOf("const adminProposeBodySchema"),
  );
  assert.doesNotMatch(confirmSchemaSlice, /\barguments\b/, "Admin confirm schema must never accept client arguments");

  // Shared server-side org authorization helper must guard both execution engine & HTTP handlers
  const execSource = await readFile(path.resolve(process.cwd(), "src/server/tools/execution.ts"), "utf8");
  assert.match(execSource, /export async function authorizeOrganizationProposalAccess/);
  for (const fnName of [
    "authorizeOrganizationProposalAccess",
    "handleAuthenticatedToolConfirm",
    "handleAuthenticatedToolReject",
    "handleAuthenticatedToolPendingList",
    "handleAdminGetApprovalGet",
    "handleAdminConfirmApprovalPost",
    "handleAdminRejectApprovalPost",
    "handleAdminReconcileApprovalPost",
  ]) {
    assert.match(handlersSource, new RegExp(fnName));
  }
  const authCallMatches = handlersSource.match(/authorizeOrganizationProposalAccess\s*\(/g) ?? [];
  assert.ok(authCallMatches.length >= 7, "All admin & AI proposal endpoints must invoke authorizeOrganizationProposalAccess");

  const sensitiveToolsSource = await readFile(
    path.resolve(process.cwd(), "src/server/tools/definitions/sensitive-tools.ts"),
    "utf8",
  );
  const endInputSlice = sensitiveToolsSource.slice(
    sensitiveToolsSource.indexOf("const EndTeacherAssignmentInput"),
    sensitiveToolsSource.indexOf("const EndTeacherAssignmentOutput"),
  );
  assert.doesNotMatch(
    endInputSlice,
    /\breason\b/,
    "EndTeacherAssignmentInput must not store unused free-text reason in validated_payload",
  );
});
