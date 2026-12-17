import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

function listSpecFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return listSpecFiles(full);
    return /\.(ts|mjs|js)$/.test(name) ? [full] : [];
  });
}

test("E2E tests never write to a developer's home folder, so they run on CI and other machines", () => {
  const offenders = listSpecFiles(path.resolve("tests/e2e")).filter((file) =>
    /["'`]\/(home|Users)\/[^"'`]+["'`]/.test(readFileSync(file, "utf8")),
  );
  assert.deepEqual(offenders, [], "use reportScreenshotDir() from tests/e2e/fixtures/report-dir.ts");
});
