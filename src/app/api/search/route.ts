import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { consumeRateLimit, requestFingerprint } from "@/server/security/rate-limit";
import { getOrSetCache } from "@/server/cache/redis-cache";
import { logger } from "@/server/security/logger";
import { normalizeSearchText } from "@/lib/search/normalize";
import { parseSearchUrlParams } from "@/lib/search/validation";
import { searchSiteContent } from "@/server/search";

const SEARCH_RATE_LIMIT_PER_MIN = 60;
const SEARCH_CACHE_TTL_SECONDS = 45;

export async function GET(request: Request) {
  const rl = await consumeRateLimit(
    `search:${requestFingerprint(request)}`,
    SEARCH_RATE_LIMIT_PER_MIN,
    60,
  );

  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many search requests. Please try again shortly." },
      {
        status: 429,
        headers: {
          "Retry-After": String(rl.retryAfterSeconds),
          "X-RateLimit-Remaining": "0",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  const url = new URL(request.url);
  const parsed = parseSearchUrlParams(url.searchParams);

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid search parameters",
      },
      {
        status: 400,
        headers: {
          "X-RateLimit-Remaining": String(rl.remaining),
          "Cache-Control": "no-store",
        },
      },
    );
  }

  const { q, locale, type, limit } = parsed.data;
  const normKey = normalizeSearchText(q);
  const keyHash = crypto
    .createHash("sha256")
    .update(`${locale}|${type}|${limit}|${normKey}`)
    .digest("hex")
    .slice(0, 24);

  try {
    const result = await getOrSetCache(
      `search:v1:${locale}:${type}:${limit}:${keyHash}`,
      SEARCH_CACHE_TTL_SECONDS,
      () =>
        searchSiteContent({
          query: q,
          locale,
          type,
          limitPerGroup: limit,
        }),
    );

    return NextResponse.json(result, {
      status: 200,
      headers: {
        "X-RateLimit-Remaining": String(rl.remaining),
        "Cache-Control": "public, max-age=15, stale-while-revalidate=30",
      },
    });
  } catch (err) {
    logger.error("search.query_failed", {
      locale,
      type,
      error: err instanceof Error ? err.message : "unknown",
    });
    return NextResponse.json(
      { error: "Search is temporarily unavailable" },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  }
}
