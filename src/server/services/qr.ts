import "server-only";
import crypto from "node:crypto";
import { getRedis } from "@/server/cache/redis";
import { buildQrVectorData, renderQrSvgString, type QrVectorData } from "@/lib/qr-core";

const MEMORY_CACHE_MAX = 500;
const REDIS_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const memoryVectorCache = new Map<string, QrVectorData>();
const memorySvgCache = new Map<string, string>();

function setBounded<T>(cache: Map<string, T>, key: string, value: T) {
  if (cache.size >= MEMORY_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

function hashPayload(payload: string): string {
  return crypto.createHash("sha256").update(payload).digest("hex").slice(0, 32);
}

/**
 * Returns cached QR vector path data (`viewBoxSize`, `pathD`) for inline JSX `<svg>` rendering.
 * Cached in Redis with an in-process bounded Map fallback when Redis is unavailable.
 */
export async function getCachedQrVectorData(payload: string): Promise<QrVectorData> {
  const key = hashPayload(payload);
  const mem = memoryVectorCache.get(key);
  if (mem) return mem;

  const redisKey = `anei:qr:vec:v1:${key}`;
  try {
    const redis = await getRedis();
    if (redis) {
      const cached = await redis.get(redisKey);
      if (cached) {
        const parsed = JSON.parse(cached) as QrVectorData;
        if (parsed && typeof parsed.pathD === "string" && typeof parsed.viewBoxSize === "number") {
          setBounded(memoryVectorCache, key, parsed);
          return parsed;
        }
      }
    }
  } catch {
    // Fall back to deterministic generation on Redis outage
  }

  const vector = buildQrVectorData(payload, 4);
  setBounded(memoryVectorCache, key, vector);

  try {
    const redis = await getRedis();
    if (redis) {
      await redis.set(redisKey, JSON.stringify(vector), { EX: REDIS_TTL_SECONDS });
    }
  } catch {
    // Non-fatal cache write failure
  }

  return vector;
}

/**
 * Returns a cached standalone SVG document for server-side QR download/serving.
 */
export async function getCachedQrSvg(
  payload: string,
  options?: { sizePx?: number; darkColor?: string; lightColor?: string; label?: string },
): Promise<string> {
  const sizePx = options?.sizePx ?? 280;
  const darkColor = options?.darkColor ?? "#0B172A";
  const lightColor = options?.lightColor ?? "#FFFFFF";
  const label = options?.label ?? "QR Code";
  const cacheKey = hashPayload(`${payload}|${sizePx}|${darkColor}|${lightColor}|${label}`);

  const mem = memorySvgCache.get(cacheKey);
  if (mem) return mem;

  const redisKey = `anei:qr:svg:v1:${cacheKey}`;
  try {
    const redis = await getRedis();
    if (redis) {
      const cached = await redis.get(redisKey);
      if (cached) {
        setBounded(memorySvgCache, cacheKey, cached);
        return cached;
      }
    }
  } catch {
    // Fall back to generation
  }

  const vector = await getCachedQrVectorData(payload);
  const svg = renderQrSvgString(vector, { sizePx, darkColor, lightColor, label });
  setBounded(memorySvgCache, cacheKey, svg);

  try {
    const redis = await getRedis();
    if (redis) {
      await redis.set(redisKey, svg, { EX: REDIS_TTL_SECONDS });
    }
  } catch {
    // Non-fatal cache write failure
  }

  return svg;
}
