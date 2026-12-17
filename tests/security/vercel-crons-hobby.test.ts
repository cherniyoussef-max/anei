import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Vercel Hobby rejects any cron that runs more than once a day, which fails the whole deploy.
// Frequent jobs run from .github/workflows/booking-holds-cron.yml instead.
test("vercel.json crons run at most once a day (Vercel Hobby limit)", async () => {
  const config = JSON.parse(await readFile("vercel.json", "utf8")) as {
    crons?: Array<{ path: string; schedule: string }>;
  };
  for (const cron of config.crons ?? []) {
    const [minute, hour, ...rest] = cron.schedule.trim().split(/\s+/);
    assert.equal(rest.length, 3, `${cron.path}: expected a 5-field cron, got "${cron.schedule}"`);
    assert.match(minute, /^\d{1,2}$/, `${cron.path}: minute must be one fixed value, got "${minute}"`);
    assert.match(hour, /^\d{1,2}$/, `${cron.path}: hour must be one fixed value, got "${hour}"`);
  }
});

test("booking-holds endpoint is still called every 5 minutes from GitHub Actions", async () => {
  const workflow = await readFile(".github/workflows/booking-holds-cron.yml", "utf8");
  assert.match(workflow, /cron:\s*"\*\/5 \* \* \* \*"/);
  assert.match(workflow, /\/api\/cron\/booking-holds/);
  assert.match(workflow, /Authorization: Bearer \$\{CRON_SECRET\}/);
});
