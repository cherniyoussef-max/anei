import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseSearchUrlParams } from "../../src/lib/search/validation";
import { setRateLimitRedisResolverForTests } from "../../src/server/security/rate-limit";
import { GET as searchGet } from "../../src/app/api/search/route";

test("search API query validation enforces q length 2..100, valid locale, and valid type", () => {
  assert.equal(parseSearchUrlParams(new URLSearchParams("q=")).success, false);
  assert.equal(parseSearchUrlParams(new URLSearchParams("q=a")).success, false);
  assert.equal(parseSearchUrlParams(new URLSearchParams("q=...")).success, false);
  assert.equal(parseSearchUrlParams(new URLSearchParams(`q=${"a".repeat(101)}`)).success, false);
  assert.equal(parseSearchUrlParams(new URLSearchParams("q=autisme&locale=es")).success, false);
  assert.equal(parseSearchUrlParams(new URLSearchParams("q=autisme&type=users")).success, false);

  const validFr = parseSearchUrlParams(new URLSearchParams("q=élève&locale=fr&type=formation&limit=5"));
  assert.equal(validFr.success, true);
  if (validFr.success) {
    assert.equal(validFr.data.q, "élève");
    assert.equal(validFr.data.locale, "fr");
    assert.equal(validFr.data.type, "formation");
    assert.equal(validFr.data.limit, 5);
  }

  const validAr = parseSearchUrlParams(new URLSearchParams("q=التوحد&locale=ar"));
  assert.equal(validAr.success, true);
  if (validAr.success) {
    assert.equal(validAr.data.locale, "ar");
    assert.equal(validAr.data.type, "all");
    assert.equal(validAr.data.limit, 3);
  }

  const max100 = parseSearchUrlParams(new URLSearchParams(`q=${"é".repeat(100)}`));
  assert.equal(max100.success, true);
});

test("GET /api/search rejects invalid input with 400 and enforces rate limiting with 429", async () => {
  // Force in-memory rate limiter so test never requires Redis
  setRateLimitRedisResolverForTests(async () => null);
  try {
    const uniqueIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    const makeReq = (q: string) =>
      new Request(`http://localhost:3203/api/search?q=${encodeURIComponent(q)}&locale=fr`, {
        headers: {
          "user-agent": `search-unit-test-${uniqueIp}`,
          "x-forwarded-for": uniqueIp,
        },
      });

    // Invalid short query returns 400
    const badRes = await searchGet(makeReq("a"));
    assert.equal(badRes.status, 400);

    // Exhaust 60 requests in the 60s window using invalid queries (fast, no DB needed)
    for (let i = 0; i < 59; i += 1) {
      const res = await searchGet(makeReq("a"));
      assert.equal(res.status, 400);
    }

    // 61st request must be rate limited (429) with Retry-After header
    const limitedRes = await searchGet(makeReq("autisme"));
    assert.equal(limitedRes.status, 429);
    assert.ok(Number(limitedRes.headers.get("retry-after")) >= 1);
    assert.equal(limitedRes.headers.get("x-ratelimit-remaining"), "0");
  } finally {
    setRateLimitRedisResolverForTests(null);
  }
});

test("server search index never selects private fields and filters unpublished content", async () => {
  const source = await readFile("src/server/search/index.ts", "utf8");
  assert.equal(source.includes("eq(courses.published, true)"), true);
  assert.equal(source.includes("eq(resources.published, true)"), true);
  assert.equal(source.includes("eq(newsPosts.published, true)"), true);
  assert.equal(source.includes("eq(avsProfiles.visible, true)"), true);
  assert.equal(source.includes("statement_timeout"), true);
  assert.equal(source.includes("SET LOCAL TRANSACTION READ ONLY"), true);

  // Private fields must never appear in select projections
  assert.equal(source.includes("avsProfiles.phone"), false);
  assert.equal(source.includes("avsProfiles.contactPhone"), false);
  assert.equal(source.includes("avsProfiles.whatsappPhone"), false);
  assert.equal(source.includes("avsProfiles.email"), false);
  assert.equal(source.includes("avsProfiles.licenseOrOrderNumber"), false);
  assert.equal(source.includes("resources.downloadUrl"), false);
});
