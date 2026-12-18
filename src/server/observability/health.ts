import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/server/db";
import { checkRedis } from "@/server/cache/redis";
import { env, googleAuthConfigured } from "@/server/env";
import { getPaymentCapabilities } from "@/server/payments";

export type RedisHealth = {
  configured: boolean;
  available: boolean;
};

export type HealthStatus = "ok" | "degraded" | "unhealthy";

export type HealthReport = {
  ok: boolean;
  status: HealthStatus;
  database: boolean;
  redis: RedisHealth;
  auth: {
    emailPassword: boolean;
    googleConfigured: boolean;
  };
  payments: Array<{
    provider: string;
    configured: boolean;
  }>;
  timestamp: string;
};

const DEFAULT_DB_TIMEOUT_MS = 1_500;
const DEFAULT_REDIS_TIMEOUT_MS = 1_000;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function probeDatabase(timeoutMs = DEFAULT_DB_TIMEOUT_MS): Promise<boolean> {
  return withTimeout(
    db
      .execute(sql`select 1`)
      .then(() => true)
      .catch(() => false),
    timeoutMs,
    false,
  );
}

export async function probeRedis(timeoutMs = DEFAULT_REDIS_TIMEOUT_MS): Promise<RedisHealth> {
  const configured = Boolean(env.REDIS_URL);
  return withTimeout(
    checkRedis().catch(() => ({ configured, available: false })),
    timeoutMs,
    { configured, available: false },
  );
}

export type HealthDependencies = {
  checkDatabase?: () => Promise<boolean>;
  checkRedis?: () => Promise<RedisHealth>;
  googleConfigured?: boolean;
  payments?: Array<{ provider: string; configured: boolean }>;
};

export async function getHealthReport(deps: HealthDependencies = {}): Promise<HealthReport> {
  const checkDb = deps.checkDatabase ?? (() => probeDatabase());
  const checkRedisFn = deps.checkRedis ?? (() => probeRedis());

  const [database, redis] = await Promise.all([
    Promise.resolve()
      .then(() => checkDb())
      .catch(() => false),
    Promise.resolve()
      .then(() => checkRedisFn())
      .catch(() => ({ configured: Boolean(env.REDIS_URL), available: false })),
  ]);

  const status: HealthStatus = !database
    ? "unhealthy"
    : redis.configured && !redis.available
      ? "degraded"
      : "ok";

  return {
    ok: database,
    status,
    database,
    redis: {
      configured: Boolean(redis.configured),
      available: Boolean(redis.available),
    },
    auth: {
      emailPassword: true,
      googleConfigured: deps.googleConfigured ?? googleAuthConfigured,
    },
    payments: deps.payments ?? getPaymentCapabilities(),
    timestamp: new Date().toISOString(),
  };
}
