import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  ANALYTICS_METRIC_DEFINITIONS,
  MAX_ANALYTICS_CUSTOM_DAYS,
  analyticsFilterQuerySchema,
  analyticsOrgListQuerySchema,
  countCalendarDaysInclusive,
  isValidCalendarDate,
  localMidnightToUtc,
  resolveAnalyticsWindow,
} from "@/modules/analytics/domain/filters";

test("Phase 13 filters: validates presets, custom ranges, calendar dates, bounds, and timezones", () => {
  assert.equal(isValidCalendarDate("2026-02-28"), true);
  assert.equal(isValidCalendarDate("2026-02-29"), false, "2026 is not a leap year");
  assert.equal(isValidCalendarDate("2024-02-29"), true, "2024 is a leap year");
  assert.equal(isValidCalendarDate("2026-04-31"), false);
  assert.equal(isValidCalendarDate("2019-12-31"), false);

  const okPreset = analyticsFilterQuerySchema.safeParse({
    period: "7d",
    timezone: "Africa/Tunis",
  });
  assert.equal(okPreset.success, true);

  const okAll = analyticsFilterQuerySchema.safeParse({
    organizationId: "all",
    period: "30d",
    timezone: "UTC",
  });
  assert.equal(okAll.success, true);

  const okCustom = analyticsFilterQuerySchema.safeParse({
    organizationId: "11111111-1111-4111-8111-111111111111",
    period: "custom",
    from: "2026-11-01",
    to: "2026-11-30",
    timezone: "Africa/Tunis",
  });
  assert.equal(okCustom.success, true);
  assert.equal(countCalendarDaysInclusive("2026-11-01", "2026-11-30"), 30);

  // Reject malformed / dangerous inputs
  assert.equal(analyticsFilterQuerySchema.safeParse({ organizationId: "not-a-uuid" }).success, false);
  assert.equal(analyticsFilterQuerySchema.safeParse({ organizationId: "*", period: "30d" }).success, false);
  assert.equal(analyticsFilterQuerySchema.safeParse({ period: "all" }).success, false);
  assert.equal(analyticsFilterQuerySchema.safeParse({ timezone: "Mars/Olympus" }).success, false);
  assert.equal(analyticsFilterQuerySchema.safeParse({ period: "custom", from: "2026-11-01" }).success, false);
  assert.equal(analyticsFilterQuerySchema.safeParse({ period: "30d", from: "2026-11-01", to: "2026-11-10" }).success, false);
  assert.equal(analyticsFilterQuerySchema.safeParse({ period: "custom", from: "2026-12-10", to: "2026-12-01" }).success, false);
  assert.equal(
    analyticsFilterQuerySchema.safeParse({ period: "custom", from: "2025-01-01", to: "2026-01-03" }).success,
    false,
    `Must reject custom ranges exceeding ${MAX_ANALYTICS_CUSTOM_DAYS} days`,
  );
  assert.equal(
    analyticsFilterQuerySchema.safeParse({ period: "30d", injected: "1" }).success,
    false,
    "Strict schema must reject unknown query keys",
  );
  assert.equal(
    analyticsFilterQuerySchema.safeParse({
      organizationId: "all",
      period: "30d",
      stagePage: "2",
      orgPage: "3",
      orgQ: "  Ecole Tunis  ",
    }).success,
    true,
  );
  assert.equal(analyticsFilterQuerySchema.safeParse({ stagePage: "0" }).success, false);
  assert.equal(analyticsFilterQuerySchema.safeParse({ orgPage: "0" }).success, false);
  assert.equal(analyticsFilterQuerySchema.safeParse({ orgQ: "x".repeat(101) }).success, false);

  const orgOnlyOk = analyticsOrgListQuerySchema.safeParse({ orgPage: "2", orgQ: "  Tunis  " });
  assert.equal(orgOnlyOk.success, true);
  if (orgOnlyOk.success) {
    assert.equal(orgOnlyOk.data.orgPage, 2);
    assert.equal(orgOnlyOk.data.orgQ, "Tunis");
  }
  assert.equal(analyticsOrgListQuerySchema.safeParse({ orgPage: "0" }).success, false);
});

test("Phase 13 window resolution: computes exact half-open [start, end) intervals in Africa/Tunis and UTC", () => {
  const tunisStart = localMidnightToUtc("2026-12-02", "Africa/Tunis");
  assert.equal(tunisStart.toISOString(), "2026-12-01T23:00:00.000Z");

  const utcStart = localMidnightToUtc("2026-12-02", "UTC");
  assert.equal(utcStart.toISOString(), "2026-12-02T00:00:00.000Z");

  const tunisWindow = resolveAnalyticsWindow({
    period: "custom",
    from: "2026-12-02",
    to: "2026-12-02",
    timezone: "Africa/Tunis",
  });
  assert.equal(tunisWindow.dayCount, 1);
  assert.equal(tunisWindow.exclusiveEndDate, "2026-12-03");
  assert.equal(tunisWindow.startIso, "2026-12-01T23:00:00.000Z");
  assert.equal(tunisWindow.endIso, "2026-12-02T23:00:00.000Z");
  assert.equal(tunisWindow.intervalSemantics, "half_open_[start,end)");

  // Preset 7d relative to 2026-12-14T23:30:00Z (which is already 2026-12-15 in Africa/Tunis UTC+1)
  const rolloverInstant = new Date("2026-12-14T23:30:00.000Z");
  const presetTunis = resolveAnalyticsWindow(
    { period: "7d", timezone: "Africa/Tunis" },
    rolloverInstant,
  );
  const presetUtc = resolveAnalyticsWindow(
    { period: "7d", timezone: "UTC" },
    rolloverInstant,
  );
  assert.equal(presetTunis.toDate, "2026-12-15");
  assert.equal(presetTunis.fromDate, "2026-12-09");
  assert.equal(presetUtc.toDate, "2026-12-14");
  assert.equal(presetUtc.fromDate, "2026-12-08");
});

test("Phase 13 metric dictionary and contracts: read-only routes, SQL aggregation only, zero SQL error leaks", async () => {
  assert.ok(ANALYTICS_METRIC_DEFINITIONS.length >= 5);
  for (const def of ANALYTICS_METRIC_DEFINITIONS) {
    assert.ok(def.titleFr.length > 0 && def.titleAr.length > 0);
    assert.ok(def.formulaFr.length > 0 && def.formulaAr.length > 0);
    assert.ok(def.sourceTables.length > 0);
  }

  const files = [
    "src/app/api/admin/analytics/route.ts",
    "src/app/api/admin/analytics/funnel/route.ts",
    "src/app/api/admin/analytics/cohorts/route.ts",
    "src/app/api/admin/analytics/usage/route.ts",
  ];
  for (const file of files) {
    const src = await readFile(file, "utf8");
    assert.match(src, /export async function GET\(/);
    for (const verb of ["POST", "PUT", "PATCH", "DELETE"]) {
      assert.equal(new RegExp(`export\\s+(async\\s+)?function\\s+${verb}\\b`).test(src), false, `${file} must be read-only (no ${verb})`);
    }
  }

  const [querySrc, httpSrc] = await Promise.all([
    readFile("src/server/queries/admin-cross-domain-analytics.ts", "utf8"),
    readFile("src/server/services/admin-analytics-http.ts", "utf8"),
  ]);
  assert.equal(querySrc.includes("sql.raw("), false);
  assert.equal(/select\s+\*\s+from/i.test(querySrc), false, "No SELECT * in production SQL");
  assert.equal(querySrc.includes("ALTER TABLE"), false);
  assert.equal(querySrc.includes("CREATE MATERIALIZED"), false);
  assert.equal(httpSrc.includes('"ANALYTICS_UNAVAILABLE"'), true);
  assert.equal(httpSrc.includes("Cache-Control"), true);
});
