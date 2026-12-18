import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveAllowedVisibilities,
  calculateRRF,
} from "@/server/ai/retriever";
import {
  checkAndConsumeAiQuota,
  AI_QUOTA_LIMITS,
} from "@/server/ai/meter";
import {
  buildPublicAssistantPrompt,
  buildTeacherAssistantPrompt,
  formatRetrievedContext,
} from "@/server/ai/prompts";
import { calculateJitteredTtl } from "@/server/cache/redis-cache";
import { closeRedisForTests } from "../helpers/redis";

test.after(closeRedisForTests);

test("RAG Security: resolveAllowedVisibilities strictly isolates Public vs Teacher roles", () => {
  // 1. Unauthenticated or general public user
  const guestVisibilities = resolveAllowedVisibilities({
    audience: "PUBLIC",
    role: "USER",
  });
  assert.deepEqual(guestVisibilities, ["PUBLIC"]);

  // 2. Parent or learner attempting to query teacher audience
  const parentAttempt = resolveAllowedVisibilities({
    audience: "TEACHER",
    role: "USER",
  });
  assert.deepEqual(
    parentAttempt,
    ["PUBLIC"],
    "Public/learner user must never receive TEACHER visibility, even if requested",
  );

  // 3. Verified Teacher
  const teacherVisibilities = resolveAllowedVisibilities({
    audience: "TEACHER",
    role: "teacher",
  });
  assert.ok(teacherVisibilities.includes("PUBLIC"));
  assert.ok(teacherVisibilities.includes("TEACHER"));
  assert.ok(teacherVisibilities.includes("PLATFORM"));
  assert.equal(teacherVisibilities.includes("ORGANIZATION"), false);

  // 4. Verified Specialist with Organization membership
  const specialistOrgVisibilities = resolveAllowedVisibilities({
    audience: "TEACHER",
    role: "specialist",
    isOrgMember: true,
  });
  assert.ok(specialistOrgVisibilities.includes("ORGANIZATION"));

  // 5. Admin role
  const adminVisibilities = resolveAllowedVisibilities({
    audience: "TEACHER",
    role: "ADMIN",
  });
  assert.ok(adminVisibilities.includes("TEACHER"));
});

test("RAG Security: Reciprocal Rank Fusion (RRF) scores items with agreement higher", () => {
  const vectorRanks = new Map<string, number>([
    ["doc-both", 1],
    ["doc-vector-only", 2],
    ["doc-text-only", 10],
  ]);

  const textRanks = new Map<string, number>([
    ["doc-both", 1],
    ["doc-text-only", 2],
    ["doc-vector-only", 10],
  ]);

  const rrfScores = calculateRRF(vectorRanks, textRanks, 60);

  const scoreBoth = rrfScores.get("doc-both")!;
  const scoreVectorOnly = rrfScores.get("doc-vector-only")!;
  const scoreTextOnly = rrfScores.get("doc-text-only")!;

  assert.ok(scoreBoth > scoreVectorOnly, "High agreement in both vector and text must score highest");
  assert.ok(scoreBoth > scoreTextOnly);
  assert.equal(scoreBoth, 1 / 61 + 1 / 61);
});

test("RAG Security: Token-drain protection rate limits public guests", async () => {
  const testIp = "198.51.100.42";
  // Unique per run: the quota counter lives in Redis for a minute, so a fixed key would make
  // a second run within that minute start over the limit.
  const testUa = `Mozilla/5.0 TestBrowser/${crypto.randomUUID()}`;

  // Consume up to limit (10 for public guest)
  const results = [];
  for (let i = 0; i < AI_QUOTA_LIMITS.PUBLIC_GUEST.maxRequestsPerMinute; i++) {
    results.push(
      await checkAndConsumeAiQuota({
        audience: "PUBLIC",
        ip: testIp,
        userAgent: testUa,
      }),
    );
  }

  // All within limit should be allowed
  assert.ok(results.every((r) => r.allowed));

  // The 11th request must be rejected with 429 semantics
  const deniedResult = await checkAndConsumeAiQuota({
    audience: "PUBLIC",
    ip: testIp,
    userAgent: testUa,
  });

  assert.equal(deniedResult.allowed, false);
  assert.ok((deniedResult.retryAfterSeconds ?? 0) > 0);
});

test("RAG Security: Teacher Assistant requires authenticated user ID", async () => {
  const unauthedCheck = await checkAndConsumeAiQuota({
    audience: "TEACHER",
    userId: null,
  });

  assert.equal(unauthedCheck.allowed, false);
  assert.match(unauthedCheck.reason ?? "", /Authentication required/);
});

test("RAG Guardrails: Prompts contain strict non-hallucination and medical boundaries", () => {
  const mockChunks = [
    {
      id: "chunk-1",
      documentId: "doc-1",
      chunkIndex: 0,
      text: "L'ANEI propose des accompagnants scolaires qualifiés.",
      visibility: "PUBLIC",
      language: "fr",
      score: 0.95,
      source: "catalogue",
      title: "Guide AVS ANEI",
    },
  ];

  const formattedContext = formatRetrievedContext(mockChunks);
  assert.match(formattedContext, /Guide AVS ANEI/);
  assert.match(formattedContext, /chunk-1/);

  // French Public Prompt
  const frPrompt = buildPublicAssistantPrompt("fr", mockChunks);
  assert.match(frPrompt, /INTERDICTION ABSOLUE DU DIAGNOSTIC MÉDICAL/);
  assert.match(frPrompt, /ZÉRO HALLUCINATION/);
  assert.match(frPrompt, /Guide AVS ANEI/);

  // Arabic Public Prompt
  const arPrompt = buildPublicAssistantPrompt("ar", mockChunks);
  assert.match(arPrompt, /منع التشخيص الطبي/);
  assert.match(arPrompt, /الدقة والنزاهة/);

  // Teacher Prompts
  const frTeacherPrompt = buildTeacherAssistantPrompt("fr", mockChunks);
  assert.match(frTeacherPrompt, /Conseiller Pédagogique Spécialisé/);
  assert.match(frTeacherPrompt, /PAI, PPS, GEVA-Sco/);

  const arTeacherPrompt = buildTeacherAssistantPrompt("ar", mockChunks);
  assert.match(arTeacherPrompt, /المستشار البيداغوجي/);
});

test("Scalability: calculateJitteredTtl bounds jitter within ratio", () => {
  const baseTtl = 3600;
  const ratio = 0.15; // +/- 15% -> [3060, 4140]

  for (let i = 0; i < 50; i++) {
    const jittered = calculateJitteredTtl(baseTtl, ratio);
    assert.ok(jittered >= 3060, `Jittered TTL ${jittered} should be >= 3060`);
    assert.ok(jittered <= 4140, `Jittered TTL ${jittered} should be <= 4140`);
  }
});

test("RAG Ingestion: chunkText terminates cleanly without repeating short or final chunks", async () => {
  const { chunkText } = await import("@/server/ai/chunking");

  const shortChunks = chunkText("Guide court ANEI sur l'inclusion.", {
    maxChars: 1200,
    overlapChars: 200,
    maxChunks: 200,
  });
  assert.equal(shortChunks.length, 1);
  assert.equal(shortChunks[0].index, 0);

  const multiText = Array.from({ length: 60 }, (_, idx) => `Phrase pedagogique numero ${idx} pour classe inclusive.`).join(" ");
  const multiChunks = chunkText(multiText, {
    maxChars: 400,
    overlapChars: 100,
    maxChunks: 200,
  });
  assert.ok(multiChunks.length >= 2 && multiChunks.length < 30, `Expected bounded chunk count, got ${multiChunks.length}`);
  assert.notEqual(multiChunks[multiChunks.length - 1].text, multiChunks[multiChunks.length - 2].text);
});

test("RAG VectorStore: toPgVectorLiteral sanitizes non-finite entries and InMemoryVectorStore applies filters", async () => {
  const { InMemoryVectorStore, toPgVectorLiteral } = await import("@/server/ai/vector-store");

  assert.equal(toPgVectorLiteral([0.25, Number.NaN, -0.5]), "[0.25,0,-0.5]");
  assert.throws(() => toPgVectorLiteral([]), /non-empty/);

  const store = new InMemoryVectorStore();
  await store.upsertChunks([
    { id: "c1", documentId: "d1", chunkIndex: 0, text: "Public FR", embedding: [1, 0], visibility: "PUBLIC", language: "fr", metadata: { courseId: "c-a" } },
    { id: "c2", documentId: "d2", chunkIndex: 0, text: "Teacher AR", embedding: [1, 0], visibility: "TEACHER", language: "ar", metadata: { courseId: "c-b" } },
  ]);

  const filtered = await store.search({
    queryEmbedding: [1, 0],
    filter: { visibility: ["PUBLIC"], language: "fr", courseId: "c-a" },
    limit: 5,
  });
  assert.deepEqual(filtered.map((r) => r.id), ["c1"]);

  await store.deleteDocumentChunks("d1");
  const afterDelete = await store.search({
    queryEmbedding: [1, 0],
    filter: { visibility: ["PUBLIC"] },
    limit: 5,
  });
  assert.equal(afterDelete.length, 0);
});

test("RAG Batching & Validation: FR/AR token budgeting packs within 8000 tokens and validates dimensions", async () => {
  const { chunkText, estimateTokenCount } = await import("@/server/ai/chunking");
  const {
    buildEmbeddingBatches,
    getConfiguredEmbeddingDimensions,
    MAX_BATCH_SIZE,
    MAX_INPUT_TOKENS_PER_BATCH,
  } = await import("@/server/ai/embedding-provider");
  const { EmbeddingDimensionError, KnowledgeValidationError } = await import("@/server/ai/errors");
  const { toPgVectorLiteral } = await import("@/server/ai/vector-store");

  const frText = Array.from(
    { length: 220 },
    (_, i) => `Module pedagogique numero ${i}: accompagnement scolaire inclusif pour chaque eleve.`,
  ).join(" ");
  const frChunks = chunkText(frText, { maxChars: 1200, overlapChars: 200 }).map((c) => c.text);
  assert.ok(frChunks.length >= 10, `Expected multi-chunk FR text, got ${frChunks.length}`);
  const frBatches = buildEmbeddingBatches(frChunks, {
    maxBatchSize: MAX_BATCH_SIZE,
    maxInputTokensPerBatch: 2_500,
  });
  assert.ok(frBatches.length >= 2, "FR chunks must split into multiple batches when exceeding budget");
  for (const batch of frBatches) {
    assert.ok(batch.texts.length <= MAX_BATCH_SIZE);
    assert.ok(batch.estimatedTokens <= 2_500);
  }
  assert.deepEqual(
    frBatches.flatMap((b) => b.texts),
    frChunks,
  );

  // Arabic characters are multi-byte UTF-8 and tokenize far more densely than ASCII;
  // estimateTokenCount must pack conservatively well under 8,000 tokens.
  const arChunk = "الدليل البيداغوجي الشامل لمرافقة التلاميذ ذوي الاحتياجات الخاصة في المدرسة الدامجة ".repeat(14).trim();
  const arEst = estimateTokenCount(arChunk);
  assert.ok(arEst >= arChunk.length / 2, `Arabic estimator must not underestimate UTF-8 tokens (${arEst} vs len=${arChunk.length})`);

  const arChunks = Array.from({ length: 14 }, (_, i) => `${arChunk} ${i}`);
  const arBatches = buildEmbeddingBatches(arChunks);
  assert.ok(arBatches.length >= 2, "14 dense Arabic chunks must split across multiple batches under 8,000 tokens");
  for (const batch of arBatches) {
    assert.ok(batch.estimatedTokens <= MAX_INPUT_TOKENS_PER_BATCH);
  }

  assert.throws(
    () => buildEmbeddingBatches(["أ".repeat(8_500)]),
    (err: unknown) => err instanceof KnowledgeValidationError && err.statusCode === 400,
  );

  assert.throws(
    () => toPgVectorLiteral([0.1, 0.2, 0.3], 1536),
    (err: unknown) => err instanceof EmbeddingDimensionError,
  );

  const prevDim = process.env.AI_EMBEDDING_DIMENSIONS;
  try {
    process.env.AI_EMBEDDING_DIMENSIONS = "invalid-dim";
    assert.throws(() => getConfiguredEmbeddingDimensions(), EmbeddingDimensionError);
    process.env.AI_EMBEDDING_DIMENSIONS = "768";
    assert.equal(getConfiguredEmbeddingDimensions(), 768);
  } finally {
    if (prevDim === undefined) {
      delete process.env.AI_EMBEDDING_DIMENSIONS;
    } else {
      process.env.AI_EMBEDDING_DIMENSIONS = prevDim;
    }
  }
});

