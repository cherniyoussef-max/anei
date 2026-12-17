import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  buildStreamIframeUrl,
  clampVideoDurationSeconds,
  classifyVideoUploadEndpoint,
  isLocalObjectBlobUrl,
  sanitizeDirectVideoUrl,
  sanitizeMediaPreviewUrl,
  sanitizeStreamHlsUrl,
  sanitizeStreamIframeUrl,
} from "../../src/lib/security/url-allowlist";
import { generateReferralCode } from "../../src/server/services/referrals";

test("Stream iframe & HLS URL allowlist admits signed Cloudflare Stream URLs and rejects bypasses", () => {
  const signedIframe = "https://customer-abc123.cloudflarestream.com/0123456789abcdef0123456789abcdef/iframe?token=eyJ.abc.def";
  assert.equal(sanitizeStreamIframeUrl(signedIframe), signedIframe);
  assert.equal(
    sanitizeStreamIframeUrl("https://iframe.videodelivery.net/0123456789abcdef0123456789abcdef?token=sig"),
    "https://iframe.videodelivery.net/0123456789abcdef0123456789abcdef?token=sig",
  );

  const resumed = buildStreamIframeUrl(signedIframe, 42.9);
  assert.ok(resumed);
  const parsedResumed = new URL(resumed);
  assert.equal(parsedResumed.searchParams.get("token"), "eyJ.abc.def");
  assert.equal(parsedResumed.searchParams.get("startTime"), "42s");

  const bypasses = [
    "https://cloudflarestream.com.attacker.test/uid/iframe",
    "https://attacker-cloudflarestream.com/uid/iframe",
    "https://iframe.videodelivery.net.attacker.test/uid",
    "https://user:pass@iframe.videodelivery.net/uid",
    "https://iframe.videodelivery.net:8443/uid",
    "https://iframe%2evideodelivery.net/uid",
    "https://iframe.videodelivery.net./uid",
    "http://iframe.videodelivery.net/uid",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "https://iframe.videodelivery.net\\@evil.test",
    "not a url",
  ];
  for (const payload of bypasses) {
    assert.equal(sanitizeStreamIframeUrl(payload), null, `Expected reject for iframe payload: ${payload}`);
    assert.equal(sanitizeStreamHlsUrl(payload), null, `Expected reject for HLS payload: ${payload}`);
  }
});

test("Direct media preview & upload endpoint validators block DOM/URL injection vectors", () => {
  assert.equal(sanitizeMediaPreviewUrl("/api/storage/files/video/demo.mp4"), "/api/storage/files/video/demo.mp4");
  assert.equal(sanitizeDirectVideoUrl("/demo/video.mp4"), "/demo/video.mp4");
  assert.equal(sanitizeMediaPreviewUrl("//attacker.test/video.mp4"), null);
  assert.equal(sanitizeMediaPreviewUrl("/api/storage/files/../../etc/passwd"), null);
  assert.equal(sanitizeMediaPreviewUrl("/api/storage/files/%2e%2e/secret"), null);
  assert.equal(sanitizeMediaPreviewUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeMediaPreviewUrl("https://attacker.test/thumb.png", { requireCloudflareHost: true }), null);
  assert.equal(
    sanitizeMediaPreviewUrl("https://customer-xyz.cloudflarestream.com/uid/thumbnails/thumbnail.jpg", {
      requireCloudflareHost: true,
    }),
    "https://customer-xyz.cloudflarestream.com/uid/thumbnails/thumbnail.jpg",
  );

  assert.equal(
    isLocalObjectBlobUrl("blob:https://anei.education/550e8400-e29b-41d4-a716-446655440000"),
    true,
  );
  assert.equal(isLocalObjectBlobUrl("javascript:alert(1)"), false);

  assert.deepEqual(classifyVideoUploadEndpoint("/api/storage/chunked-upload"), {
    kind: "local",
    url: "/api/storage/chunked-upload",
  });
  assert.deepEqual(classifyVideoUploadEndpoint("https://upload.videodelivery.net/abc123"), {
    kind: "remote",
    url: "https://upload.videodelivery.net/abc123",
  });
  assert.deepEqual(
    classifyVideoUploadEndpoint("https://acct.r2.cloudflarestorage.com/anei-bucket/course/a.mp4"),
    { kind: "remote", url: "https://acct.r2.cloudflarestorage.com/anei-bucket/course/a.mp4" },
  );
  assert.deepEqual(
    classifyVideoUploadEndpoint("http://127.0.0.1:9000/anei-bucket/course/a.mp4", "http://127.0.0.1:3000", {
      allowLoopbackPut: true,
    }),
    { kind: "remote", url: "http://127.0.0.1:9000/anei-bucket/course/a.mp4" },
  );
  assert.equal(
    classifyVideoUploadEndpoint("http://user:pass@127.0.0.1:9000/anei-bucket/course/a.mp4", "http://127.0.0.1:3000", {
      allowLoopbackPut: true,
    }),
    null,
  );
  assert.equal(classifyVideoUploadEndpoint("https://upload.videodelivery.net.attacker.test/local-upload"), null);
  assert.equal(classifyVideoUploadEndpoint("https://evil.test/api/storage/chunked-upload"), null);
  assert.equal(clampVideoDurationSeconds(120.7), 120);
  assert.equal(clampVideoDurationSeconds(Number.NaN), null);
  assert.equal(clampVideoDurationSeconds(-5), null);
});

test("Referral generator supports deterministic DI while enforcing CSPRNG by default", () => {
  let idx = 0;
  const deterministic = generateReferralCode(6, () => {
    const v = idx;
    idx += 1;
    return v;
  });
  assert.equal(deterministic, "ABCDEF");
});

test("CodeQL & CI security invariants remain enforced across source and workflows", async () => {
  const noMathRandomFiles = [
    "src/app/api/avs/bookings/route.ts",
    "src/server/services/avs-certification-engine.ts",
    "src/server/services/referrals.ts",
    "src/app/api/establishment/requests/route.ts",
    "src/app/api/parent/children/route.ts",
    "src/server/social/provider.ts",
  ];
  for (const file of noMathRandomFiles) {
    const src = await readFile(file, "utf8");
    assert.equal(src.includes("Math.random"), false, `Unexpected Math.random in ${file}`);
  }

  const streamPlayer = await readFile("src/components/learning/StreamLessonPlayer.tsx", "utf8");
  assert.equal(streamPlayer.includes('.includes("cloudflarestream.com")'), false);
  assert.equal(streamPlayer.includes('.includes("videodelivery.net")'), false);
  assert.equal(streamPlayer.includes('"*")'), false);

  const liveValidation = await readFile("src/lib/live-validation.ts", "utf8");
  assert.equal(liveValidation.includes("host.includes("), false);

  const careNotes = await readFile("src/server/services/care-notes-documents.ts", "utf8");
  const careMessages = await readFile("src/server/services/care-messaging.ts", "utf8");
  assert.equal(careNotes.includes(".replace(/<[^>]*>/g"), false);
  assert.equal(careMessages.includes(".replace(/<[^>]*>/g"), false);
  for (const file of ["src/lib/lesson-transcript.ts", "src/lib/news-editorial.ts"]) {
    const src = await readFile(file, "utf8");
    assert.equal(src.includes(".replace(/<[^>]*>/g"), false, `Regex tag stripping is back in ${file}`);
  }

  const secYml = await readFile(".github/workflows/security.yml", "utf8");
  const ciYml = await readFile(".github/workflows/ci.yml", "utf8");
  assert.equal(secYml.includes("|| true"), false);
  assert.equal(ciYml.includes("npm audit --omit=dev --audit-level=high || true"), false);
  assert.equal(ciYml.includes("pgvector/pgvector:0.8.6-pg17"), true);
});
