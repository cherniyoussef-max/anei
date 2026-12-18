import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

function listE2eFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return listE2eFiles(full);
    return /\.(ts|mjs|js)$/.test(name) ? [full] : [];
  });
}

test("E2E tests and fixtures never use fixed waitForTimeout delays", () => {
  const offenders = listE2eFiles(path.resolve("tests/e2e")).filter((file) =>
    /\bwaitForTimeout\s*\(/.test(readFileSync(file, "utf8")),
  );
  assert.deepEqual(
    offenders,
    [],
    "replace fixed waitForTimeout sleeps with event/response/condition waits or Playwright clock.fastForward()",
  );
});
