import { count, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { courses, resources, webinars } from "@/server/db/schema";
import { getRedis } from "@/server/cache/redis";
import { listPublicPractitioners } from "@/server/practitioners/profile";

const HOME_STATS_CACHE_KEY = "cache:home:stats";
const HOME_STATS_TTL = 120; // 2 minutes

let memoryCache: { data: { courses: number; webinars: number; avs: number; resources: number }; expiresAt: number } | null = null;

async function fetchHomeStatsFromDb() {
  const [[courseRow], [webinarRow], avsResult, [resourceRow]] = await Promise.all([
    db.select({ value: count() }).from(courses).where(eq(courses.published, true)),
    db.select({ value: count() }).from(webinars).where(eq(webinars.published, true)),
    listPublicPractitioners({ certifiedOnly: true, page: 1, pageSize: 1 }),
    db.select({ value: count() }).from(resources).where(eq(resources.published, true)),
  ]);
  return {
    courses: courseRow?.value ?? 0,
    webinars: webinarRow?.value ?? 0,
    avs: avsResult.total,
    resources: resourceRow?.value ?? 0,
  };
}

export async function getHomeStats() {
  const now = Date.now();
  if (memoryCache && memoryCache.expiresAt > now) {
    return memoryCache.data;
  }

  try {
    const redis = await getRedis();
    if (redis) {
      const cached = await redis.get(HOME_STATS_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        memoryCache = { data: parsed, expiresAt: now + 300_000 };
        return parsed;
      }
    }
  } catch {
    // Redis unavailable: fall back to DB
  }

  const stats = await fetchHomeStatsFromDb();
  memoryCache = { data: stats, expiresAt: now + 300_000 };

  try {
    const redis = await getRedis();
    if (redis) {
      await redis.set(HOME_STATS_CACHE_KEY, JSON.stringify(stats), { EX: HOME_STATS_TTL });
    }
  } catch {
    // Non-blocking cache write failure
  }

  return stats;
}
