import test from "node:test";
import assert from "node:assert/strict";
import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";

const REMOVED_INTERNAL_AUTOMATION_PATHS = [
  "/api/internal/automation/appointments/state",
  "/api/internal/automation/executions/claim",
  "/api/internal/automation/executions/detail",
  "/api/internal/automation/executions/status",
  "/api/internal/automation/knowledge/ingest",
  "/api/internal/automation/notifications/request",
  "/api/internal/automation/onboarding/candidates",
] as const;

async function listFilesRecursive(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(full)));
    } else {
      files.push(full);
    }
  }
  return files;
}

test("removed /api/internal/automation/* route handlers are absent and not matched by any catch-all route", async () => {
  for (const absentPath of [
    "src/app/api/internal/automation",
    "src/server/automation/contracts.ts",
    "src/server/automation/internal-auth.ts",
    "n8n",
    "docs/premium/N8N_SETUP.md",
  ]) {
    await assert.rejects(access(absentPath), `Expected ${absentPath} to be removed`);
  }

  for (const routePath of REMOVED_INTERNAL_AUTOMATION_PATHS) {
    const relDir = path.join("src/app", routePath.slice(1));
    await assert.rejects(access(path.join(relDir, "route.ts")), `Expected ${routePath} route.ts to be removed`);
  }

  // Ensure no catch-all under src/app/api/ or src/app/api/internal/ can serve the removed paths
  const apiFiles = await listFilesRecursive("src/app/api");
  for (const file of apiFiles) {
    const normalized = file.replace(/\\/g, "/");
    assert.ok(!normalized.includes("/api/internal/automation/"), `Unexpected file under removed automation route: ${normalized}`);
    assert.ok(!/^src\/app\/api\/\[\.\.\./.test(normalized), `Unexpected API-level catch-all route: ${normalized}`);
    assert.ok(!/^src\/app\/api\/internal\/\[\.\.\./.test(normalized), `Unexpected internal catch-all route: ${normalized}`);
  }

  // If Next.js build output is present, verify none of the removed paths exist in app-path-routes-manifest.json
  try {
    const manifestRaw = await readFile(".next/app-path-routes-manifest.json", "utf8");
    const manifest = JSON.parse(manifestRaw) as Record<string, string>;
    const registeredRoutes = new Set(Object.values(manifest));
    for (const routePath of REMOVED_INTERNAL_AUTOMATION_PATHS) {
      assert.equal(registeredRoutes.has(routePath), false, `Removed route ${routePath} must not exist in .next manifest`);
    }
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code !== "ENOENT") throw err;
  }
});

test("removed /api/internal/automation/* paths return 404 over HTTP when live server URL is provided", { skip: !process.env.ANEI_TEST_BASE_URL }, async () => {
  const baseUrl = process.env.ANEI_TEST_BASE_URL!.replace(/\/+$/, "");
  for (const routePath of REMOVED_INTERNAL_AUTOMATION_PATHS) {
    const postRes = await fetch(`${baseUrl}${routePath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(postRes.status, 404, `Expected POST ${routePath} to return 404, got ${postRes.status}`);

    const getRes = await fetch(`${baseUrl}${routePath}`, { method: "GET" });
    assert.equal(getRes.status, 404, `Expected GET ${routePath} to return 404, got ${getRes.status}`);
  }
});

test("n8n settings, compose services, and n8n-only scopes are removed", async () => {
  for (const file of ["src/server/env.ts", ".env.example", ".env.production.example"]) {
    const content = await readFile(file, "utf8");
    for (const varName of [
      "N8N_WEBHOOK_BASE_URL",
      "ANEI_N8N_DISPATCH_TOKEN",
      "N8N_ANEI_SERVICE_TOKEN",
      "N8N_TIMEOUT_MS",
      "N8N_ENCRYPTION_KEY",
    ]) {
      assert.equal(content.includes(varName), false, `${varName} must be removed from ${file}`);
    }
  }

  const compose = await readFile("docker-compose.yml", "utf8");
  assert.equal(/\bn8n\b/.test(compose), false, "docker-compose.yml must not contain n8n services or networks");

  const scopes = await readFile("src/server/mcp/scopes.ts", "utf8");
  for (const retiredScope of [
    "automation:knowledge:ingest",
    "automation:appointments:read",
    "automation:onboarding:read",
    "automation:notifications:request",
    "automation:executions:update",
  ]) {
    assert.equal(scopes.includes(retiredScope), false, `Retired n8n scope ${retiredScope} must be removed from scopes.ts`);
  }
  for (const mcpScope of [
    "anei:knowledge:read",
    "anei:courses:read",
    "anei:students:read",
    "anei:appointments:read",
    "anei:crm:write",
    "anei:appointments:write",
  ]) {
    assert.equal(scopes.includes(mcpScope), true, `MCP scope ${mcpScope} must be preserved in scopes.ts`);
  }
});
