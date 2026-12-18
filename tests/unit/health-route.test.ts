import test, { after } from "node:test";
import assert from "node:assert/strict";
import { getHealthReport } from "@/server/observability/health";
import { GET } from "@/app/api/health/route";
import { pool } from "@/server/db";
import { redis } from "@/server/cache/redis";

after(async () => {
  await Promise.allSettled([
    pool.end(),
    redis?.isOpen ? redis.quit() : Promise.resolve(),
  ]);
});

test("health service reports ok when database and Redis are reachable without leaking secrets or versions", async () => {
  const startedAt = Date.now();
  const report = await getHealthReport({
    checkDatabase: async () => true,
    checkRedis: async () => ({ configured: true, available: true }),
    googleConfigured: false,
    payments: [
      { provider: "clictopay", configured: false },
      { provider: "mock", configured: true },
    ],
  });
  const elapsedMs = Date.now() - startedAt;

  assert.ok(elapsedMs < 200);
  assert.equal(report.ok, true);
  assert.equal(report.status, "ok");
  assert.equal(report.database, true);
  assert.deepEqual(report.redis, { configured: true, available: true });
  assert.equal(report.auth.emailPassword, true);
  assert.equal(typeof report.timestamp, "string");
  assert.equal("version" in report, false);
});

test("health service reports degraded status when Redis is configured but unavailable while DB is healthy", async () => {
  const report = await getHealthReport({
    checkDatabase: async () => true,
    checkRedis: async () => ({ configured: true, available: false }),
  });

  assert.equal(report.ok, true);
  assert.equal(report.status, "degraded");
  assert.equal(report.database, true);
  assert.deepEqual(report.redis, { configured: true, available: false });
});

test("health service reports unhealthy and never leaks connection strings or error messages on failures", async () => {
  const report = await getHealthReport({
    checkDatabase: async () => {
      throw new Error("connect ECONNREFUSED postgresql://anei_user:super_secret_pw@db.internal:5432/anei_prod");
    },
    checkRedis: async () => {
      throw new Error("connect ETIMEDOUT redis://:redis_secret_token@redis.internal:6379");
    },
  });

  assert.equal(report.ok, false);
  assert.equal(report.status, "unhealthy");
  assert.equal(report.database, false);
  assert.equal(report.redis.available, false);

  const serialized = JSON.stringify(report);
  for (const leaked of [
    "super_secret_pw",
    "redis_secret_token",
    "db.internal",
    "redis.internal",
    "postgresql://",
    "redis://",
    "ECONNREFUSED",
    "ETIMEDOUT",
    "version",
  ]) {
    assert.equal(serialized.includes(leaked), false, `Health payload must not contain ${leaked}`);
  }
});

test("GET /api/health requires no login, responds fast with no-store, and returns sanitized status JSON", async () => {
  const startedAt = Date.now();
  const response = await GET();
  const elapsedMs = Date.now() - startedAt;

  assert.ok(elapsedMs < 3_000, `Expected fast /api/health response, took ${elapsedMs}ms`);
  assert.ok(response.status === 200 || response.status === 503);
  assert.equal(response.headers.get("cache-control"), "no-store");

  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(typeof body.ok, "boolean");
  assert.ok(body.status === "ok" || body.status === "degraded" || body.status === "unhealthy");
  assert.equal(typeof body.database, "boolean");
  assert.equal(typeof body.redis, "object");
  assert.notEqual(body.redis, null);
  assert.equal("version" in body, false);

  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes("postgresql://"), false);
  assert.equal(serialized.includes("redis://"), false);
});
