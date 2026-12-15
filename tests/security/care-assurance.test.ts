import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

async function collectRouteFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectRouteFiles(full)));
    } else if (entry.name === "route.ts") {
      files.push(full);
    }
  }
  return files.sort();
}

const PUBLIC_CARE_ROUTES = new Set(["src/app/api/care/specialists/route.ts"]);

test("F1: no route under src/app/api/care/** calls auth.api.getSession directly", async () => {
  const routes = await collectRouteFiles("src/app/api/care");
  assert.ok(routes.length >= 17, `expected at least 17 care routes, found ${routes.length}`);

  for (const file of routes) {
    const normalized = file.replace(/\\/g, "/");
    const source = await readFile(file, "utf8");
    assert.equal(
      /\bauth\.api\.getSession\b/.test(source),
      false,
      `${normalized} must not call auth.api.getSession directly (skips OTP assurance)`,
    );

    if (!PUBLIC_CARE_ROUTES.has(normalized)) {
      assert.match(
        source,
        /\bgetFreshSession\s*\(/,
        `${normalized} must enforce fresh assured session via getFreshSession()`,
      );
    }
  }
});

test("F1: auth.api.getSession is absent under src/app/api outside auth endpoints", async () => {
  const routes = await collectRouteFiles("src/app/api");
  const nonAuthViolations: string[] = [];
  for (const file of routes) {
    const normalized = file.replace(/\\/g, "/");
    if (normalized.startsWith("src/app/api/auth/")) continue;
    const source = await readFile(file, "utf8");
    if (/\bauth\.api\.getSession\s*\(/.test(source)) {
      nonAuthViolations.push(normalized);
    }
  }
  assert.deepEqual(nonAuthViolations, []);
});
