import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import { POST } from "@/app/api/webhooks/cloudflare-stream/route";

function signBody(rawBody: string, secret: string, timestampSeconds: number) {
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${timestampSeconds}.${rawBody}`)
    .digest("hex");
  return `time=${timestampSeconds},sig1=${sig}`;
}

test("F4: Cloudflare Stream webhook returns 503 when CLOUDFLARE_STREAM_WEBHOOK_SECRET is missing", async () => {
  const previous = process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET;
  delete process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET;
  try {
    const req = new Request("http://localhost:3201/api/webhooks/cloudflare-stream", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const res = await POST(req);
    assert.equal(res.status, 503);
  } finally {
    if (previous !== undefined) process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET = previous;
  }
});

test("F4: Cloudflare Stream webhook rejects stale timestamp older than 5 minutes", async () => {
  const previous = process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET;
  const secret = "test-cf-stream-webhook-secret";
  process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET = secret;
  try {
    const body = JSON.stringify({});
    const staleTime = Math.floor(Date.now() / 1000) - 301;
    const signature = signBody(body, secret, staleTime);
    const req = new Request("http://localhost:3201/api/webhooks/cloudflare-stream", {
      method: "POST",
      headers: { "Webhook-Signature": signature },
      body,
    });
    const res = await POST(req);
    assert.equal(res.status, 401);
  } finally {
    if (previous !== undefined) process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET = previous;
    else delete process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET;
  }
});

test("F4: Cloudflare Stream webhook rejects bad signature and accepts valid fresh signature", async () => {
  const previous = process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET;
  const secret = "test-cf-stream-webhook-secret";
  process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET = secret;
  try {
    const body = JSON.stringify({ ignored: true });
    const freshTime = Math.floor(Date.now() / 1000);

    const badReq = new Request("http://localhost:3201/api/webhooks/cloudflare-stream", {
      method: "POST",
      headers: { "Webhook-Signature": `time=${freshTime},sig1=${"0".repeat(64)}` },
      body,
    });
    const badRes = await POST(badReq);
    assert.equal(badRes.status, 401);

    const goodReq = new Request("http://localhost:3201/api/webhooks/cloudflare-stream", {
      method: "POST",
      headers: { "Webhook-Signature": signBody(body, secret, freshTime) },
      body,
    });
    const goodRes = await POST(goodReq);
    assert.equal(goodRes.status, 200);
  } finally {
    if (previous !== undefined) process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET = previous;
    else delete process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET;
  }
});

test("F4: Cloudflare Stream webhook route never logs the signature", async () => {
  const source = await readFile("src/app/api/webhooks/cloudflare-stream/route.ts", "utf8");
  assert.equal(/logger\.\w+\([^)]*\bsignature\b/.test(source), false);
});
