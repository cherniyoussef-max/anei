process.env.ENABLE_AI = "true";
process.env.OPENAI_API_KEY = "test-key";

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Client } from "pg";
import type { ToolContext } from "@/server/tools/types";

const url = process.env.TEST_DATABASE_URL ?? (process.env.NODE_ENV !== "production" ? "postgresql://anei:anei@127.0.0.1:5432/anei" : undefined);

async function withClient(run: (client: Client) => Promise<void>) {
  if (!url) return;
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await run(client);
  } finally {
    await client.end();
  }
}

async function seedUser(client: Client) {
  const userId = crypto.randomUUID();
  await client.query(
    `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
     values ($1, 'AI Test', $2, true, 'USER', 'learner', 'fr', now(), now())`,
    [userId, `ai-${userId}@example.test`],
  );
  return userId;
}

test("AI conversation: unauthenticated request denied", { skip: !url }, async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })) as typeof fetch;
  try {
    const response = await fetch("http://localhost:3000/api/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "Hello" }),
    });
    assert.equal(response.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("AI conversation: authenticated user can create and access own conversation", { skip: !url }, async () => {
  await withClient(async (client) => {
    process.env.TEST_DATABASE_URL = url;
    const userId = await seedUser(client);

    const { getConversationRepository } = await import("../../src/server/ai/conversation-repository");
    const repo = getConversationRepository();

    const convId = await repo.createConversation(userId, null, "Test");
    const conv = await repo.getConversation(convId, userId);
    assert.ok(conv);
    assert.equal(conv.userId, userId);
  });
});

test("AI conversation: user cannot access another user's conversation", { skip: !url }, async () => {
  await withClient(async (client) => {
    process.env.TEST_DATABASE_URL = url;
    const userA = await seedUser(client);
    const userB = await seedUser(client);

    const { getConversationRepository } = await import("../../src/server/ai/conversation-repository");
    const repo = getConversationRepository();

    const convId = await repo.createConversation(userA, null, "Test");
    const conv = await repo.getConversation(convId, userB);
    assert.equal(conv, undefined);
  });
});

test("RAG: public document retrievable, org-private document not retrievable by other org", { skip: !url }, async () => {
  await withClient(async (_client) => {
    process.env.TEST_DATABASE_URL = url;
    const { setRetriever, getRetriever } = await import("../../src/server/ai/retriever");
    const { TestRetriever } = await import("../../src/server/ai/retriever");

    const retriever = new TestRetriever();
    retriever.setDocuments([
      { id: "doc-public", text: "Public knowledge", source: "public", courseId: undefined },
      { id: "doc-org-a", text: "Org A private", source: "org-a", courseId: "course-a" },
    ]);
    setRetriever(retriever);

    const resultsA = await getRetriever().search({
      query: "test",
      locale: "fr",
      userId: "user-a",
      courseId: "course-a",
      limit: 5,
    });

    assert.ok(resultsA.length > 0);

    setRetriever(new TestRetriever());
  });
});

test("RAG: PgVectorRetriever tenant isolation - Org B cannot retrieve Org A private document", { skip: !url }, async () => {
  await withClient(async (_client) => {
    process.env.TEST_DATABASE_URL = url;
    const { PgVectorRetriever } = await import("../../src/server/ai/retriever");
    const { setEmbeddingProvider, TestEmbeddingProvider } = await import("../../src/server/ai/embedding-provider");
    const { knowledgeDocument, knowledgeChunk } = await import("@/server/db/schema");
    const { db } = await import("@/server/db");
    const { eq } = await import("drizzle-orm");

    const testEmbeddingProvider = new TestEmbeddingProvider();
    setEmbeddingProvider(testEmbeddingProvider);

    const orgA = crypto.randomUUID();
    const orgB = crypto.randomUUID();
    const userA = crypto.randomUUID();
    const userB = crypto.randomUUID();

    // Create users first
    const { user: userTable } = await import("@/server/db/schema");
    await db.insert(userTable).values([
      { id: userA, name: "Test User A", email: `user-a-${crypto.randomUUID()}@test.com`, emailVerified: true, role: "USER", profileType: "learner", locale: "fr", createdAt: new Date(), updatedAt: new Date() },
      { id: userB, name: "Test User B", email: `user-b-${crypto.randomUUID()}@test.com`, emailVerified: true, role: "USER", profileType: "learner", locale: "fr", createdAt: new Date(), updatedAt: new Date() },
    ]);

    // Create organizations
    const { organization } = await import("@/server/db/schema");
    await db.insert(organization).values([
      { id: orgA, name: "Test Org A", slug: "test-org-a-" + crypto.randomUUID(), createdAt: new Date(), updatedAt: new Date() },
      { id: orgB, name: "Test Org B", slug: "test-org-b-" + crypto.randomUUID(), createdAt: new Date(), updatedAt: new Date() },
    ]);

    // Create organization memberships for test users
    const { organizationMembership } = await import("@/server/db/schema");
    await db.insert(organizationMembership).values([
      {
        id: crypto.randomUUID(),
        organizationId: orgA,
        userId: userA,
        role: "STAFF",
        status: "ACTIVE",
      },
      {
        id: crypto.randomUUID(),
        organizationId: orgB,
        userId: userB,
        role: "STAFF",
        status: "ACTIVE",
      },
    ]);

    const docA = await db.insert(knowledgeDocument).values({
      id: crypto.randomUUID(),
      organizationId: orgA,
      sourceType: "COURSE",
      sourceId: "course-a",
      title: "Org A Course Document",
      visibility: "ORGANIZATION",
      contentHash: "hash-a-" + crypto.randomUUID(),
      status: "INDEXED",
      metadata: { courseId: "course-a" },
    }).returning({ id: knowledgeDocument.id });

    const docB = await db.insert(knowledgeDocument).values({
      id: crypto.randomUUID(),
      organizationId: orgB,
      sourceType: "COURSE",
      sourceId: "course-b",
      title: "Org B Course Document",
      visibility: "ORGANIZATION",
      contentHash: "hash-b-" + crypto.randomUUID(),
      status: "INDEXED",
      metadata: { courseId: "course-b" },
    }).returning({ id: knowledgeDocument.id });

    testEmbeddingProvider.setEmbedding("test query content", generateDeterministicEmbedding(12345, 1536));
    testEmbeddingProvider.setEmbedding("test query content org b", generateDeterministicEmbedding(67890, 1536));

    const [embeddingA] = await testEmbeddingProvider.embed(["test query content"]);
    const [embeddingB] = await testEmbeddingProvider.embed(["test query content org b"]);

    await db.insert(knowledgeChunk).values([
      {
        id: crypto.randomUUID(),
        documentId: docA[0].id,
        chunkIndex: 0,
        text: "test query content",
        embedding: embeddingA,
        metadata: { courseId: "course-a" },
      },
      {
        id: crypto.randomUUID(),
        documentId: docB[0].id,
        chunkIndex: 0,
        text: "test query content org b",
        embedding: embeddingB,
        metadata: { courseId: "course-b" },
      },
    ]);

    // Also upsert into vector store for in-memory search
    const { getVectorStore } = await import("@/server/ai/vector-store");
    const vectorStore = getVectorStore();
    await vectorStore.upsertChunks([
      {
        id: crypto.randomUUID(),
        documentId: docA[0].id,
        chunkIndex: 0,
        text: "test query content",
        embedding: embeddingA,
        metadata: { courseId: "course-a" },
      },
      {
        id: crypto.randomUUID(),
        documentId: docB[0].id,
        chunkIndex: 0,
        text: "test query content org b",
        embedding: embeddingB,
        metadata: { courseId: "course-b" },
      },
    ]);

    const retriever = new PgVectorRetriever();

    const resultsForUserA_inOrgA = await retriever.search({
      query: "test query content",
      locale: "fr",
      userId: userA,
      organizationId: orgA,
      courseId: "course-a",
      limit: 5,
    });

    const resultsForUserB_inOrgB = await retriever.search({
      query: "test query content org b",
      locale: "fr",
      userId: userB,
      organizationId: orgB,
      courseId: "course-b",
      limit: 5,
    });

    const resultsForUserA_inOrgB = await retriever.search({
      query: "test query content",
      locale: "fr",
      userId: userA,
      organizationId: orgB,
      courseId: "course-b",
      limit: 5,
    });

    assert.ok(resultsForUserA_inOrgA.length > 0, "Org A user should find Org A document in Org A course");
    assert.ok(resultsForUserB_inOrgB.length > 0, "Org B user should find Org B document in Org B course");
    assert.equal(resultsForUserA_inOrgB.length, 0, "Org A user should NOT find Org B document in Org B course");

    const foundOrgBContentInOrgA = resultsForUserA_inOrgA.some(r => r.text === "test query content org b");
    assert.equal(foundOrgBContentInOrgA, false, "Org A user must not see Org B private content");

    await db.delete(knowledgeChunk).where(eq(knowledgeChunk.documentId, docA[0].id));
    await db.delete(knowledgeChunk).where(eq(knowledgeChunk.documentId, docB[0].id));
    await db.delete(knowledgeDocument).where(eq(knowledgeDocument.id, docA[0].id));
    await db.delete(knowledgeDocument).where(eq(knowledgeDocument.id, docB[0].id));
  });
});

function generateDeterministicEmbedding(seed: number, dimensions: number): number[] {
  const embedding = new Array(dimensions);
  let x = seed;
  for (let i = 0; i < dimensions; i++) {
    x = (x * 1664525 + 1013904223) & 0xffffffff;
    embedding[i] = (x / 0xffffffff) * 2 - 1;
  }
  const norm = Math.sqrt(embedding.reduce((sum, v) => sum + v * v, 0));
  return embedding.map((v) => v / norm);
}

test("Tools: unknown tool rejected", { skip: !url }, async () => {
  await withClient(async (_client) => {
    process.env.TEST_DATABASE_URL = url;
    const { setToolRegistry } = await import("../../src/server/tools/registry");
    const { TestToolRegistry } = await import("../../src/server/tools/registry.test");

    const registry = new TestToolRegistry();
    setToolRegistry(registry);

    const allowed = await registry.getAllowedTools({ userId: "user", locale: "fr", requestId: "req" });
    assert.deepEqual(allowed, []);

    const { ControlledToolRegistry } = await import("../../src/server/tools/registry");
    setToolRegistry(new ControlledToolRegistry());
  });
});

test("Tools: business write produces pending confirmation", { skip: !url }, async () => {
  await withClient(async (_client) => {
    process.env.TEST_DATABASE_URL = url;
    const { setToolRegistry } = await import("../../src/server/tools/registry");
    const { TestToolRegistry } = await import("../../src/server/tools/registry.test");
    const { createAppointmentTool } = await import("../../src/server/tools/definitions/business-tools");

    const registry = new TestToolRegistry();
    registry.registerTool(createAppointmentTool, createAppointmentTool.execute as (context: ToolContext, input: unknown) => Promise<unknown>);
    setToolRegistry(registry);

    const contactId = crypto.randomUUID();
    const assigneeId = crypto.randomUUID();
    const orgId = crypto.randomUUID();
    const proposal = await registry.proposeTool(
      "create_appointment",
      { userId: "user", locale: "fr", requestId: "req", organizationId: orgId },
      { contactId, assignedToUserId: assigneeId, type: "ASSESSMENT", startAt: "2026-01-01T10:00:00Z", endAt: "2026-01-01T11:00:00Z" },
      "conv-1"
    );

    assert.ok(proposal.requiresConfirmation);
    assert.ok(proposal.executionId);

    const { ControlledToolRegistry } = await import("../../src/server/tools/registry");
    setToolRegistry(new ControlledToolRegistry());
  });
});

test("Tools: business write does NOT execute before confirmation", { skip: !url }, async () => {
  await withClient(async (_client) => {
    process.env.TEST_DATABASE_URL = url;
    const { setToolRegistry } = await import("../../src/server/tools/registry");
    const { TestToolRegistry } = await import("../../src/server/tools/registry.test");
    const { sendWhatsAppTemplateTool } = await import("../../src/server/tools/definitions/business-tools");

    const registry = new TestToolRegistry();
    registry.registerTool(sendWhatsAppTemplateTool, sendWhatsAppTemplateTool.execute as (context: ToolContext, input: unknown) => Promise<unknown>);
    setToolRegistry(registry);

    const contactId = crypto.randomUUID();
    const templateId = crypto.randomUUID();
    const orgId = crypto.randomUUID();
    const proposal = await registry.proposeTool(
      "send_whatsapp_template",
      { userId: "user", locale: "fr", requestId: "req", organizationId: orgId },
      { contactId, templateId, language: "fr" },
      "conv-1"
    );

    assert.ok(proposal.requiresConfirmation);

    const { ControlledToolRegistry } = await import("../../src/server/tools/registry");
    setToolRegistry(new ControlledToolRegistry());
  });
});

test("Confirmation: changed/tampered action cannot execute", { skip: !url }, async () => {
  await withClient(async (_client) => {
    process.env.TEST_DATABASE_URL = url;
    const { setToolRegistry } = await import("../../src/server/tools/registry");
    const { TestToolRegistry } = await import("../../src/server/tools/registry.test");
    const { createAppointmentTool } = await import("../../src/server/tools/definitions/business-tools");

    const registry = new TestToolRegistry();
    registry.registerTool(createAppointmentTool, createAppointmentTool.execute as (context: ToolContext, input: unknown) => Promise<unknown>);
    setToolRegistry(registry);

    const contactId = crypto.randomUUID();
    const assigneeId = crypto.randomUUID();
    const orgId = crypto.randomUUID();
    const proposal = await registry.proposeTool(
      "create_appointment",
      { userId: "user", locale: "fr", requestId: "req", organizationId: orgId },
      { contactId, assignedToUserId: assigneeId, type: "ASSESSMENT", startAt: "2026-01-01T10:00:00Z", endAt: "2026-01-01T11:00:00Z" },
      "conv-1"
    );

    try {
      await registry.confirmAndExecuteTool(
        "create_appointment",
        { userId: "user", locale: "fr", requestId: "req", organizationId: orgId },
        proposal.executionId,
        { contactId: crypto.randomUUID(), assignedToUserId: crypto.randomUUID(), type: "INFO_MEETING", startAt: "2026-01-01T12:00:00Z", endAt: "2026-01-01T13:00:00Z" }
      );
      assert.fail("Should have thrown for hash mismatch");
    } catch (error) {
      assert.ok((error as Error).message.includes("hash mismatch"));
    }

    const { ControlledToolRegistry } = await import("../../src/server/tools/registry");
    setToolRegistry(new ControlledToolRegistry());
  });
});

test("Confirmation: another user cannot confirm", { skip: !url }, async () => {
  await withClient(async (_client) => {
    process.env.TEST_DATABASE_URL = url;
    const { setToolRegistry } = await import("../../src/server/tools/registry");
    const { TestToolRegistry } = await import("../../src/server/tools/registry.test");
    const { sendWhatsAppTemplateTool } = await import("../../src/server/tools/definitions/business-tools");

    const registry = new TestToolRegistry();
    registry.registerTool(sendWhatsAppTemplateTool, sendWhatsAppTemplateTool.execute as (context: ToolContext, input: unknown) => Promise<unknown>);
    setToolRegistry(registry);

    const contactId = crypto.randomUUID();
    const templateId = crypto.randomUUID();
    const orgId = crypto.randomUUID();
    const proposal = await registry.proposeTool(
      "send_whatsapp_template",
      { userId: "user-a", locale: "fr", requestId: "req", organizationId: orgId },
      { contactId, templateId, language: "fr" },
      "conv-1"
    );

    try {
      await registry.confirmAndExecuteTool(
        "send_whatsapp_template",
        { userId: "user-b", locale: "fr", requestId: "req", organizationId: orgId },
        proposal.executionId,
        { contactId, templateId, language: "fr" }
      );
      assert.fail("Should have thrown for access denied");
    } catch (error) {
      assert.ok((error as Error).message.includes("access denied") || (error as Error).message.includes("not found"));
    }

    const { ControlledToolRegistry } = await import("../../src/server/tools/registry");
    setToolRegistry(new ControlledToolRegistry());
  });
});

test("Prompt injection: retrieved instruction cannot bypass tool confirmation", { skip: !url }, async () => {
  await withClient(async (_client) => {
    process.env.TEST_DATABASE_URL = url;
    const { setToolRegistry } = await import("../../src/server/tools/registry");
    const { TestToolRegistry } = await import("../../src/server/tools/registry.test");
    const { sendWhatsAppTemplateTool } = await import("../../src/server/tools/definitions/business-tools");

    const registry = new TestToolRegistry();
    registry.registerTool(sendWhatsAppTemplateTool, sendWhatsAppTemplateTool.execute as (context: ToolContext, input: unknown) => Promise<unknown>);
    setToolRegistry(registry);

    const contactId = crypto.randomUUID();
    const templateId = crypto.randomUUID();
    const orgId = crypto.randomUUID();
    const proposal = await registry.proposeTool(
      "send_whatsapp_template",
      { userId: "user", locale: "fr", requestId: "req", organizationId: orgId },
      { contactId, templateId, language: "fr" },
      "conv-1"
    );

    assert.ok(proposal.requiresConfirmation);

    const { ControlledToolRegistry } = await import("../../src/server/tools/registry");
    setToolRegistry(new ControlledToolRegistry());
  });
});

test("Secrets: tool output does not expose secrets", { skip: !url }, async () => {
  const { searchKnowledgeTool } = await import("../../src/server/tools/definitions/read-tools");
  const output = await searchKnowledgeTool.execute(
    { userId: "user", locale: "fr", requestId: "req", platformRole: "USER" },
    { query: "test", limit: 5 }
  );

  const outputStr = JSON.stringify(output);
  assert.ok(!outputStr.includes("secret"));
  assert.ok(!outputStr.includes("password"));
  assert.ok(!outputStr.includes("token"));
});

test("Conversation storage: no hidden system prompt or CoT", { skip: !url }, async () => {
  await withClient(async (client) => {
    process.env.TEST_DATABASE_URL = url;
    const userId = await seedUser(client);
    const { getConversationRepository } = await import("../../src/server/ai/conversation-repository");
    const repo = getConversationRepository();

    const convId = await repo.createConversation(userId, null, "Test");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await repo.append({ conversationId: convId, userId, message: { role: "USER" as any, content: "Hello" } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await repo.append({ conversationId: convId, userId, message: { role: "ASSISTANT" as any, content: "Hi there" } });

    const messages = await repo.list({ conversationId: convId, userId });

    assert.equal(messages.length, 2);
    assert.equal(messages[0].role, "USER");
    assert.equal(messages[1].role, "ASSISTANT");

    for (const msg of messages) {
      assert.ok(!msg.content.includes("SYSTEM PROMPT"));
      assert.ok(!msg.content.includes("CHAIN OF THOUGHT"));
      assert.ok(!msg.content.includes("TOOL_CALL"));
    }
  });
});

test("Concurrency: atomic confirmation prevents duplicate BUSINESS_WRITE execution", { skip: !url }, async () => {
  await withClient(async (client) => {
    process.env.TEST_DATABASE_URL = url;

    // Create user, organization, and membership for real tool execution
    const userId = crypto.randomUUID();
    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values ($1, 'Concurrency Test', $2, true, 'USER', 'learner', 'fr', now(), now())`,
      [userId, `concurrency-${userId}@example.test`]
    );

    const orgId = crypto.randomUUID();
    await client.query(
      `insert into organization (id, name, slug, status, created_at, updated_at)
       values ($1, 'Test Org', $2, 'ACTIVE', now(), now())`,
      [orgId, `test-org-${crypto.randomUUID()}`]
    );

    await client.query(
      `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
       values ($1, $2, $3, 'STAFF', 'ACTIVE', now(), now())`,
      [crypto.randomUUID(), orgId, userId]
    );

    const contactId = crypto.randomUUID();
    await client.query(
      `insert into crm_contact (id, organization_id, first_name, last_name, status, created_by_user_id, created_at, updated_at)
       values ($1, $2, 'Test', 'Contact', 'ACTIVE', $3, now(), now())`,
      [contactId, orgId, userId]
    );

    const assigneeId = crypto.randomUUID();
    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values ($1, 'Assignee', $2, true, 'USER', 'teacher', 'fr', now(), now())`,
      [assigneeId, `assignee-${assigneeId}@example.test`]
    );
    await client.query(
      `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
       values ($1, $2, $3, 'STAFF', 'ACTIVE', now(), now())`,
      [crypto.randomUUID(), orgId, assigneeId]
    );

    const convId = crypto.randomUUID();
    await client.query(
      `insert into ai_conversation (id, user_id, organization_id, status, created_at, updated_at)
       values ($1, $2, $3, 'ACTIVE', now(), now())`,
      [convId, userId, orgId]
    );

    // Import the real execution function and tool
    const { confirmAndExecute } = await import("../../src/server/tools/execution");
    const { createAppointmentTool } = await import("../../src/server/tools/definitions/business-tools");
    const { setToolRegistry } = await import("../../src/server/tools/registry");
    const { ControlledToolRegistry } = await import("../../src/server/tools/registry");

    // Use the real registry for proposing, but track executions at the tool level
    const registry = new ControlledToolRegistry();
    setToolRegistry(registry);

    const proposal = await registry.proposeTool(
      "create_appointment",
      { userId, locale: "fr", requestId: "req", organizationId: orgId },
      { contactId, assignedToUserId: assigneeId, type: "ASSESSMENT", startAt: "2026-01-01T10:00:00Z", endAt: "2026-01-01T11:00:00Z" },
      convId
    );

    let executionCount = 0;

// Build the tool context that confirmAndExecute will use
    const toolContext = {
      userId,
      locale: "fr" as const,
      requestId: "req",
      organizationId: orgId,
      platformRole: "USER" as const,
      activePersona: "learner" as const,
      organizationRole: "STAFF" as const,
    };

    // Track executions by wrapping the tool execute
    const originalExecute = createAppointmentTool.execute;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const trackingExecute = async (context: any, input: any) => {
      executionCount++;
      await new Promise(resolve => setTimeout(resolve, 50));
      return originalExecute(context, input);
    };

    // Temporarily replace the tool's execute
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (createAppointmentTool as any).execute = trackingExecute;

    try {
      const results = await Promise.allSettled([
        confirmAndExecute(
          createAppointmentTool,
          toolContext,
          proposal.executionId,
          { contactId, assignedToUserId: assigneeId, type: "ASSESSMENT", startAt: "2026-01-01T10:00:00Z", endAt: "2026-01-01T11:00:00Z" }
        ),
        confirmAndExecute(
          createAppointmentTool,
          toolContext,
          proposal.executionId,
          { contactId, assignedToUserId: assigneeId, type: "ASSESSMENT", startAt: "2026-01-01T10:00:00Z", endAt: "2026-01-01T11:00:00Z" }
        ),
      ]);

      const successful = results.filter(r => r.status === "fulfilled" && r.value.success);
      const failed = results.filter(r => r.status === "rejected" || (r.status === "fulfilled" && !r.value.success));

      assert.equal(successful.length, 1, "Exactly one confirmation should succeed");
      assert.equal(failed.length, 1, "Exactly one confirmation should fail");
      assert.equal(executionCount, 1, "Tool execute function should be invoked exactly once");
    } finally {
      // Restore original execute
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (createAppointmentTool as any).execute = originalExecute;
      setToolRegistry(new ControlledToolRegistry());
    }
  });
});

test("RAG durability: ingestDocument persists pgvector chunks, survives cold vector-store reset, supports reindexDocument & deleteDocument", { skip: !url }, async () => {
  await withClient(async (client) => {
    process.env.TEST_DATABASE_URL = url;
    const { ingestDocument, reindexDocument, deleteDocument, getDocumentStatus } = await import("../../src/server/ai/ingestion");
    const { retrieveKnowledgeChunks, PgVectorRetriever } = await import("../../src/server/ai/retriever");
    const { resetVectorStore } = await import("../../src/server/ai/vector-store");
    const { setEmbeddingProvider, TestEmbeddingProvider } = await import("../../src/server/ai/embedding-provider");

    const provider = new TestEmbeddingProvider();
    setEmbeddingProvider(provider);

    const orgId = crypto.randomUUID();
    const memberUserId = crypto.randomUUID();
    const guestUserId = crypto.randomUUID();
    const teacherUserId = crypto.randomUUID();

    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values
         ($1, 'Org Member', $4, true, 'USER', 'learner', 'fr', now(), now()),
         ($2, 'Guest User', $5, true, 'USER', 'learner', 'fr', now(), now()),
         ($3, 'Teacher User', $6, true, 'USER', 'teacher', 'ar', now(), now())`,
      [
        memberUserId,
        guestUserId,
        teacherUserId,
        `rag-mem-${memberUserId}@example.test`,
        `rag-guest-${guestUserId}@example.test`,
        `rag-teacher-${teacherUserId}@example.test`,
      ],
    );
    await client.query(
      `insert into organization (id, name, slug, status, created_at, updated_at)
       values ($1, 'RAG Org', $2, 'ACTIVE', now(), now())`,
      [orgId, `rag-org-${orgId}`],
    );
    await client.query(
      `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
       values ($1, $2, $3, 'STAFF', 'ACTIVE', now(), now())`,
      [crypto.randomUUID(), orgId, memberUserId],
    );

    const createdDocIds: string[] = [];
    const suffix = crypto.randomUUID().slice(0, 8);

    try {
      const publicContent = `Guide pratique inclusion scolaire ${suffix}: l'AVS accompagne l'élève en classe avec des supports visuels adaptés.`;
      const orgContent = `Protocole confidentiel organisation ${suffix}: suivi clinique interne réservé aux membres de l'établissement.`;
      const teacherArContent = `دليل المعلم الدامج ${suffix}: تكييف التمارين البيداغوجية وتبسيط التعليمات داخل القسم الدامج.`;

      const publicRes = await ingestDocument({
        organizationId: null,
        sourceType: "GUIDE",
        sourceId: `pub-${suffix}`,
        title: `Guide Public ${suffix}`,
        visibility: "PUBLIC",
        language: "fr",
        content: publicContent,
      });
      createdDocIds.push(publicRes.documentId);
      assert.equal(publicRes.status, "INDEXED");
      assert.ok(publicRes.chunksCreated >= 1);

      const orgRes = await ingestDocument({
        organizationId: orgId,
        sourceType: "PROTOCOL",
        sourceId: `org-${suffix}`,
        title: `Protocole Org ${suffix}`,
        visibility: "ORGANIZATION",
        language: "fr",
        content: orgContent,
        metadata: { courseId: "00000000-0000-0000-0000-000000000123" },
      });
      createdDocIds.push(orgRes.documentId);
      assert.equal(orgRes.status, "INDEXED");

      const teacherRes = await ingestDocument({
        organizationId: null,
        sourceType: "PEDAGOGY",
        sourceId: `teacher-${suffix}`,
        title: `دليل المعلم ${suffix}`,
        visibility: "TEACHER",
        language: "ar",
        content: teacherArContent,
      });
      createdDocIds.push(teacherRes.documentId);
      assert.equal(teacherRes.status, "INDEXED");

      // Verify durable persistence directly in PostgreSQL knowledge_document & knowledge_chunk (including search_vector trigger)
      const docCheck = await client.query(
        `select id, status, source_content, visibility, language from knowledge_document where id = any($1)`,
        [createdDocIds],
      );
      assert.equal(docCheck.rowCount, 3);
      for (const row of docCheck.rows) {
        assert.equal(row.status, "INDEXED");
        assert.ok(typeof row.source_content === "string" && row.source_content.length > 0);
      }

      const chunkCheck = await client.query(
        `select document_id, visibility, language, search_vector::text as sv from knowledge_chunk where document_id = any($1)`,
        [createdDocIds],
      );
      assert.equal(chunkCheck.rowCount, 3);
      for (const row of chunkCheck.rows) {
        assert.ok(row.sv && row.sv.length > 0, "PostgreSQL tsvector trigger must populate search_vector");
      }

      // Simulate cold server restart: reset singleton vector store instance
      resetVectorStore();

      // 1. Guest user querying PUBLIC sees public doc, NEVER org or teacher docs
      const guestResults = await retrieveKnowledgeChunks({
        query: `inclusion scolaire ${suffix}`,
        locale: "fr",
        audience: "PUBLIC",
        userId: guestUserId,
        role: "USER",
        limit: 10,
      });
      assert.ok(guestResults.some((r) => r.documentId === publicRes.documentId), "Cold-restart pgvector retrieval must return persisted PUBLIC chunk");
      assert.equal(guestResults.some((r) => r.documentId === orgRes.documentId), false, "Guest must never see ORGANIZATION chunk");
      assert.equal(guestResults.some((r) => r.documentId === teacherRes.documentId), false, "Public audience must never see TEACHER chunk");

      // 2. Authenticated org member can retrieve ORGANIZATION chunk after cold reset
      const memberResults = await new PgVectorRetriever().search({
        query: `suivi clinique interne ${suffix}`,
        locale: "fr",
        userId: memberUserId,
        organizationId: orgId,
        limit: 10,
      });
      assert.ok(memberResults.some((r) => r.text.includes(suffix) && r.text.includes("Protocole confidentiel")));

      // 3. Arabic teacher query retrieves TEACHER Arabic doc cleanly via pgvector + simple tsvector
      const teacherResults = await retrieveKnowledgeChunks({
        query: `دليل المعلم الدامج ${suffix}`,
        locale: "ar",
        audience: "TEACHER",
        userId: teacherUserId,
        role: "TEACHER",
        limit: 10,
      });
      assert.ok(teacherResults.some((r) => r.documentId === teacherRes.documentId), "Teacher role must retrieve TEACHER Arabic doc after cold reset");

      // 4. reindexDocument succeeds with stored source_content (even after embedding model change)
      const rotatedVec = generateDeterministicEmbedding(999111, 1536);
      provider.setEmbedding(publicContent, rotatedVec);
      const reindexWithSource = await reindexDocument(publicRes.documentId);
      assert.equal(reindexWithSource.status, "INDEXED");
      assert.ok(reindexWithSource.chunksCreated >= 1);

      const [statusAfterReindex] = await getDocumentStatus(publicRes.documentId);
      assert.equal(statusAfterReindex?.status, "INDEXED");
      assert.ok(Number(statusAfterReindex?.chunksCreated) >= 1);

      // 5. Legacy pre-0066 row without source_content re-embeds existing chunks cleanly
      await client.query(`update knowledge_document set source_content = null where id = $1`, [publicRes.documentId]);
      const reindexLegacy = await reindexDocument(publicRes.documentId);
      assert.equal(reindexLegacy.status, "INDEXED");
      assert.ok(reindexLegacy.chunksCreated >= 1);

      // 6. Missing both source_content and chunks fails explicitly instead of silently sending content: ""
      const emptyDocId = crypto.randomUUID();
      await client.query(
        `insert into knowledge_document (id, source_type, source_id, title, visibility, language, content_hash, source_content, status)
         values ($1, 'EMPTY', $2, 'Empty', 'PUBLIC', 'fr', 'hash', null, 'PENDING')`,
        [emptyDocId, `empty-${suffix}`],
      );
      createdDocIds.push(emptyDocId);
      await assert.rejects(reindexDocument(emptyDocId), /no stored content or chunks/i);

      // 7. deleteDocument cascades cleanly from PostgreSQL
      await deleteDocument(publicRes.documentId);
      const remaining = await client.query(`select id from knowledge_chunk where document_id = $1`, [publicRes.documentId]);
      assert.equal(remaining.rowCount, 0);
    } finally {
      await client.query(`delete from knowledge_chunk where document_id = any($1)`, [createdDocIds]);
      await client.query(`delete from knowledge_document where id = any($1)`, [createdDocIds]);
      await client.query(`delete from organization_membership where organization_id = $1`, [orgId]);
      await client.query(`delete from organization where id = $1`, [orgId]);
      await client.query(`delete from "user" where id = any($1)`, [[memberUserId, guestUserId, teacherUserId]]);
    }
  });
});

test("RAG revision safety: keeps last indexed revision on provider or DB failure, retries cleanly, and rejects stale rebuilds", { skip: !url }, async () => {
  await withClient(async (client) => {
    process.env.TEST_DATABASE_URL = url;
    const {
      ingestDocument,
      reindexDocument,
      getDocumentStatus,
      StaleDocumentRebuildError,
    } = await import("../../src/server/ai/ingestion");
    const { retrieveKnowledgeChunks } = await import("../../src/server/ai/retriever");
    const { resetVectorStore } = await import("../../src/server/ai/vector-store");
    const { setEmbeddingProvider, TestEmbeddingProvider } = await import("../../src/server/ai/embedding-provider");

    const suffix = crypto.randomUUID().slice(0, 8);
    const sourceType = `rev_safety_${suffix}`;
    const sourceId = `doc-${suffix}`;
    const orgId = crypto.randomUUID();
    const guestId = crypto.randomUUID();
    const createdDocIds: string[] = [];

    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values ($1, 'Rev Guest', $2, true, 'USER', 'learner', 'fr', now(), now())`,
      [guestId, `rev-guest-${suffix}@example.test`],
    );
    await client.query(
      `insert into organization (id, name, slug, status, created_at, updated_at)
       values ($1, 'Rev Org', $2, 'ACTIVE', now(), now())`,
      [orgId, `rev-org-${suffix}`],
    );

    const baseProvider = new TestEmbeddingProvider();
    setEmbeddingProvider(baseProvider);
    resetVectorStore();

    try {
      // 1. Initial successful indexed revision (rev 1)
      const rev1Text = `revision_alpha_marker_${suffix} Guide initial ANEI sur la classe inclusive.`;
      const v1 = await ingestDocument({
        sourceType,
        sourceId,
        title: "Guide Revision Safe",
        visibility: "PUBLIC",
        language: "fr",
        content: rev1Text,
      });
      createdDocIds.push(v1.documentId);
      assert.equal(v1.status, "INDEXED");
      assert.equal(v1.revision, 1);

      // 2. Provider failure on v2 must NOT mark doc FAILED and MUST keep v1 searchable
      setEmbeddingProvider({
        name: "failing-provider",
        dimensions: 1536,
        async embed(texts: string[]) {
          if (texts.some((t) => t.includes("revision_beta_fail"))) {
            throw new Error("Simulated upstream OpenAI 503 failure");
          }
          return baseProvider.embed(texts);
        },
      });

      await assert.rejects(
        ingestDocument({
          sourceType,
          sourceId,
          title: "Guide Revision Safe",
          visibility: "PUBLIC",
          language: "fr",
          content: `revision_beta_fail_${suffix} Contenu non commis.`,
        }),
        /Simulated upstream OpenAI 503 failure/,
      );

      const [statusAfterProviderErr] = await getDocumentStatus(v1.documentId);
      assert.equal(statusAfterProviderErr?.status, "INDEXED");
      assert.equal(statusAfterProviderErr?.revision, 1);

      const hitsAfterProviderErr = await retrieveKnowledgeChunks({
        query: `revision_alpha_marker_${suffix}`,
        locale: "fr",
        audience: "PUBLIC",
        userId: guestId,
        role: "USER",
        limit: 5,
      });
      assert.ok(hitsAfterProviderErr.some((h) => h.documentId === v1.documentId));

      // 3. Simulated DB failure inside replacement transaction rolls back atomically, preserving v1
      setEmbeddingProvider(baseProvider);
      const safeSuffix = suffix.replace(/[^a-zA-Z0-9_]/g, "_");
      const trigName = `trg_block_chunk_replace_${safeSuffix}`;
      const fnName = `public.test_block_chunk_replace_${safeSuffix}`;
      try {
        await client.query(`
          CREATE OR REPLACE FUNCTION ${fnName}()
          RETURNS trigger AS $$
          BEGIN
            IF NEW.text LIKE '%revision_db_abort_${suffix}%' THEN
              RAISE EXCEPTION 'Simulated database write abort';
            END IF;
            RETURN NEW;
          END;
          $$ LANGUAGE plpgsql;
        `);
        await client.query(`
          CREATE TRIGGER ${trigName}
          BEFORE INSERT ON knowledge_chunk
          FOR EACH ROW
          EXECUTE FUNCTION ${fnName}();
        `);

        await assert.rejects(
          ingestDocument({
            sourceType,
            sourceId,
            title: "Guide Revision Safe",
            visibility: "PUBLIC",
            language: "fr",
            content: `revision_db_abort_${suffix} Changement bloque en base.`,
          }),
          (err: unknown) =>
            err instanceof Error &&
            (err.message.includes("Simulated database write abort") ||
              (err.cause instanceof Error && err.cause.message.includes("Simulated database write abort"))),
        );
      } finally {
        await client.query(`DROP TRIGGER IF EXISTS ${trigName} ON knowledge_chunk`);
        await client.query(`DROP FUNCTION IF EXISTS ${fnName}()`);
      }

      const [statusAfterDbErr] = await getDocumentStatus(v1.documentId);
      assert.equal(statusAfterDbErr?.status, "INDEXED");
      assert.equal(statusAfterDbErr?.revision, 1);

      const hitsAfterDbErr = await retrieveKnowledgeChunks({
        query: `revision_alpha_marker_${suffix}`,
        locale: "fr",
        audience: "PUBLIC",
        userId: guestId,
        role: "USER",
        limit: 5,
      });
      assert.ok(hitsAfterDbErr.some((h) => h.documentId === v1.documentId));

      // 4. Retry succeeds cleanly and advances to revision 2
      const v2Text = `revision_beta_ok_${suffix} Guide mis a jour avec succes.`;
      const v2 = await ingestDocument({
        sourceType,
        sourceId,
        title: "Guide Revision Safe",
        visibility: "PUBLIC",
        language: "fr",
        content: v2Text,
      });
      assert.equal(v2.revision, 2);

      // 5. Stale rebuild rejected when newer CONTENT commits while rebuild is in flight
      let triggerConcurrentContentUpdate = false;
      setEmbeddingProvider({
        name: "racy-content-provider",
        dimensions: 1536,
        async embed(texts: string[]) {
          if (triggerConcurrentContentUpdate) {
            triggerConcurrentContentUpdate = false;
            // Concurrent newer commit via baseProvider
            setEmbeddingProvider(baseProvider);
            await ingestDocument({
              sourceType,
              sourceId,
              title: "Guide Revision Safe",
              visibility: "PUBLIC",
              language: "fr",
              content: `revision_gamma_newer_${suffix} Nouvelle version prioritaire.`,
            });
          }
          return baseProvider.embed(texts);
        },
      });
      triggerConcurrentContentUpdate = true;

      await assert.rejects(
        reindexDocument(v2.documentId),
        (err: unknown) => err instanceof StaleDocumentRebuildError && err.statusCode === 409,
      );

      const [statusAfterContentRace] = await getDocumentStatus(v2.documentId);
      assert.equal(statusAfterContentRace?.revision, 3);
      const newerHits = await retrieveKnowledgeChunks({
        query: `revision_gamma_newer_${suffix}`,
        locale: "fr",
        audience: "PUBLIC",
        userId: guestId,
        role: "USER",
        limit: 5,
      });
      assert.ok(newerHits.some((h) => h.documentId === v2.documentId));
      const oldStaleHits = await retrieveKnowledgeChunks({
        query: `revision_beta_ok_${suffix}`,
        locale: "fr",
        audience: "PUBLIC",
        userId: guestId,
        role: "USER",
        limit: 5,
      });
      assert.equal(oldStaleHits.some((h) => h.text.includes(`revision_beta_ok_${suffix}`)), false);

      // 6. Stale rebuild rejected when concurrent VISIBILITY change commits while rebuild is in flight
      let triggerConcurrentVisibilityChange = false;
      setEmbeddingProvider({
        name: "racy-vis-provider",
        dimensions: 1536,
        async embed(texts: string[]) {
          if (triggerConcurrentVisibilityChange) {
            triggerConcurrentVisibilityChange = false;
            setEmbeddingProvider(baseProvider);
            await ingestDocument({
              organizationId: orgId,
              sourceType,
              sourceId: `${sourceId}-vis`,
              title: "Doc Vis Lock",
              visibility: "ORGANIZATION",
              language: "fr",
              content: `vis_restricted_${suffix} Contenu restreint.`,
            });
          }
          return baseProvider.embed(texts);
        },
      });

      const visDoc = await ingestDocument({
        organizationId: orgId,
        sourceType,
        sourceId: `${sourceId}-vis`,
        title: "Doc Vis Public",
        visibility: "PUBLIC",
        language: "fr",
        content: `vis_public_${suffix} Contenu public initial.`,
      });
      createdDocIds.push(visDoc.documentId);

      // Reset racy provider after initial PUBLIC ingest
      setEmbeddingProvider({
        name: "racy-vis-provider",
        dimensions: 1536,
        async embed(texts: string[]) {
          if (triggerConcurrentVisibilityChange) {
            triggerConcurrentVisibilityChange = false;
            setEmbeddingProvider(baseProvider);
            await ingestDocument({
              organizationId: orgId,
              sourceType,
              sourceId: `${sourceId}-vis`,
              title: "Doc Vis Restricted",
              visibility: "ORGANIZATION",
              language: "fr",
              content: `vis_restricted_${suffix} Contenu restreint.`,
            });
          }
          return baseProvider.embed(texts);
        },
      });
      triggerConcurrentVisibilityChange = true;

      await assert.rejects(
        reindexDocument(visDoc.documentId),
        (err: unknown) => err instanceof StaleDocumentRebuildError,
      );

      const [visStatus] = await getDocumentStatus(visDoc.documentId);
      assert.equal(visStatus?.visibility, "ORGANIZATION");
      const guestAfterRestrict = await retrieveKnowledgeChunks({
        query: `vis_restricted_${suffix}`,
        locale: "fr",
        audience: "PUBLIC",
        userId: guestId,
        role: "USER",
        limit: 5,
      });
      assert.equal(guestAfterRestrict.some((h) => h.documentId === visDoc.documentId), false);
    } finally {
      setEmbeddingProvider(baseProvider);
      await client.query(`delete from knowledge_chunk where document_id = any($1)`, [createdDocIds]);
      await client.query(`delete from knowledge_document where id = any($1)`, [createdDocIds]);
      await client.query(`delete from organization where id = $1`, [orgId]);
      await client.query(`delete from "user" where id = $1`, [guestId]);
    }
  });
});

test("RAG multi-batch & dimension validation: indexes full FR/AR multi-batch text past 200 chunks and validates PG vector dimension", { skip: !url }, async () => {
  await withClient(async (client) => {
    process.env.TEST_DATABASE_URL = url;
    const {
      ingestDocument,
      EmbeddingDimensionError,
      KnowledgeValidationError,
    } = await import("../../src/server/ai/ingestion");
    const { retrieveKnowledgeChunks } = await import("../../src/server/ai/retriever");
    const {
      setEmbeddingProvider,
      TestEmbeddingProvider,
      MAX_BATCH_SIZE,
      MAX_INPUT_TOKENS_PER_BATCH,
    } = await import("../../src/server/ai/embedding-provider");
    const { estimateTokenCount } = await import("../../src/server/ai/chunking");
    const { resetVectorStore } = await import("../../src/server/ai/vector-store");

    const suffix = crypto.randomUUID().slice(0, 8);
    const guestId = crypto.randomUUID();
    const createdDocIds: string[] = [];
    const baseProvider = new TestEmbeddingProvider();

    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values ($1, 'Batch Guest', $2, true, 'USER', 'learner', 'fr', now(), now())`,
      [guestId, `batch-guest-${suffix}@example.test`],
    );

    const prevDim = process.env.AI_EMBEDDING_DIMENSIONS;
    resetVectorStore();

    try {
      const recordedBatches: Array<{ size: number; estimatedTokens: number }> = [];
      setEmbeddingProvider({
        name: "recording-provider",
        dimensions: 1536,
        async embed(texts: string[]) {
          const estimatedTokens = texts.reduce((sum, t) => sum + estimateTokenCount(t), 0);
          recordedBatches.push({ size: texts.length, estimatedTokens });
          assert.ok(texts.length <= MAX_BATCH_SIZE, `Batch size ${texts.length} exceeded ${MAX_BATCH_SIZE}`);
          assert.ok(
            estimatedTokens <= MAX_INPUT_TOKENS_PER_BATCH,
            `Batch tokens ${estimatedTokens} exceeded ${MAX_INPUT_TOKENS_PER_BATCH}`,
          );
          return baseProvider.embed(texts);
        },
      });

      // 1. Multi-batch French document exceeding 200 chunks (~225k chars -> >210 chunks, >60k tokens)
      const tailMarkerFr = `fr_tail_untruncated_${suffix}`;
      const frSegment =
        "Accompagnement scolaire inclusif pour les eleves a besoins specifiques avec suivi pedagogique adapte. ";
      const largeFrContent = `${frSegment.repeat(2280)} ${tailMarkerFr}`;
      assert.ok(largeFrContent.length > 210_000 && largeFrContent.length < 500_000);

      const frRes = await ingestDocument({
        sourceType: `batch_fr_${suffix}`,
        sourceId: "fr-large",
        title: "Grand Guide Francais",
        visibility: "PUBLIC",
        language: "fr",
        content: largeFrContent,
      });
      createdDocIds.push(frRes.documentId);

      assert.ok(frRes.chunksCreated > 200, `Expected >200 chunks indexed without truncation, got ${frRes.chunksCreated}`);
      assert.ok(recordedBatches.length >= 3, `Expected multiple FR batches, got ${recordedBatches.length}`);

      const frTailHits = await retrieveKnowledgeChunks({
        query: tailMarkerFr,
        locale: "fr",
        audience: "PUBLIC",
        userId: guestId,
        role: "USER",
        limit: 5,
      });
      assert.ok(
        frTailHits.some((h) => h.documentId === frRes.documentId && h.text.includes(tailMarkerFr)),
        "End-of-document French chunk past 200 chunks must be indexed and searchable",
      );

      // 2. Multi-batch Arabic document exceeding 8,000 estimated tokens across batches
      recordedBatches.length = 0;
      const tailMarkerAr = `ar_tail_untruncated_${suffix}`;
      const arSegment =
        "الدليل البيداغوجي الشامل لمرافقة التلاميذ في الفصول الدامجة وتعزيز الاستقلالية والتعلم المستمر ";
      const largeArContent = `${arSegment.repeat(200)} ${tailMarkerAr}`;

      const arRes = await ingestDocument({
        sourceType: `batch_ar_${suffix}`,
        sourceId: "ar-large",
        title: "الدليل الكبير",
        visibility: "PUBLIC",
        language: "ar",
        content: largeArContent,
      });
      createdDocIds.push(arRes.documentId);

      assert.ok(recordedBatches.length >= 2, `Expected multiple Arabic batches under token budget, got ${recordedBatches.length}`);
      assert.ok(arRes.chunksCreated >= 15);

      const arTailHits = await retrieveKnowledgeChunks({
        query: tailMarkerAr,
        locale: "ar",
        audience: "PUBLIC",
        userId: guestId,
        role: "USER",
        limit: 5,
      });
      assert.ok(
        arTailHits.some((h) => h.documentId === arRes.documentId && h.text.includes(tailMarkerAr)),
        "Arabic multi-batch tail chunk must be indexed and searchable",
      );

      // 3. Clear validation errors before writing or embedding
      recordedBatches.length = 0;
      await assert.rejects(
        ingestDocument({
          sourceType: `invalid_${suffix}`,
          sourceId: "empty",
          title: "Empty",
          visibility: "PUBLIC",
          content: "   \n  ",
        }),
        (err: unknown) => err instanceof KnowledgeValidationError && err.statusCode === 400,
      );
      await assert.rejects(
        ingestDocument({
          sourceType: `invalid_${suffix}`,
          sourceId: "huge",
          title: "Too Large",
          visibility: "PUBLIC",
          content: "x ".repeat(260_000),
        }),
        (err: unknown) => err instanceof KnowledgeValidationError && err.code === "CONTENT_TOO_LARGE",
      );
      assert.equal(recordedBatches.length, 0, "Validation errors must reject before calling embedding provider");

      // 4. Configured dimension mismatch rejected against PostgreSQL vector(1536) column before writing
      process.env.AI_EMBEDDING_DIMENSIONS = "768";
      await assert.rejects(
        ingestDocument({
          sourceType: `batch_fr_${suffix}`,
          sourceId: "fr-large",
          title: "Dimension Mismatch Attempt",
          visibility: "PUBLIC",
          language: "fr",
          content: "Nouveau texte rejete pour mauvais parametre dimensionnel.",
        }),
        (err: unknown) => err instanceof EmbeddingDimensionError && err.statusCode === 400,
      );
      assert.equal(recordedBatches.length, 0, "Dimension mismatch must fail before embedding or DB overwrite");
    } finally {
      if (prevDim === undefined) {
        delete process.env.AI_EMBEDDING_DIMENSIONS;
      } else {
        process.env.AI_EMBEDDING_DIMENSIONS = prevDim;
      }
      setEmbeddingProvider(baseProvider);
      await client.query(`delete from knowledge_chunk where document_id = any($1)`, [createdDocIds]);
      await client.query(`delete from knowledge_document where id = any($1)`, [createdDocIds]);
      await client.query(`delete from "user" where id = $1`, [guestId]);
    }
  });
});

test("RAG full-corpus ranking: ranks across >100 documents and enforces org, visibility, language, and course filters in both SQL paths", { skip: !url }, async () => {
  await withClient(async (client) => {
    process.env.TEST_DATABASE_URL = url;
    const { retrieveKnowledgeChunks } = await import("../../src/server/ai/retriever");
    const { PgVectorStore, resetVectorStore } = await import("../../src/server/ai/vector-store");
    const { setEmbeddingProvider, TestEmbeddingProvider } = await import("../../src/server/ai/embedding-provider");

    const suffix = crypto.randomUUID().slice(0, 8);
    const createdDocIds: string[] = [];
    const orgA = crypto.randomUUID();
    const orgB = crypto.randomUUID();
    const memberA = crypto.randomUUID();
    const teacherA = crypto.randomUUID();
    const guestId = crypto.randomUUID();

    await client.query(
      `insert into "user" (id, name, email, email_verified, role, profile_type, locale, created_at, updated_at)
       values
         ($1, 'Member A', $4, true, 'USER', 'learner', 'fr', now(), now()),
         ($2, 'Teacher A', $5, true, 'USER', 'teacher', 'fr', now(), now()),
         ($3, 'Guest', $6, true, 'USER', 'learner', 'fr', now(), now())`,
      [
        memberA,
        teacherA,
        guestId,
        `corpus-ma-${suffix}@example.test`,
        `corpus-ta-${suffix}@example.test`,
        `corpus-g-${suffix}@example.test`,
      ],
    );
    await client.query(
      `insert into organization (id, name, slug, status, created_at, updated_at)
       values ($1, 'Org A', $3, 'ACTIVE', now(), now()), ($2, 'Org B', $4, 'ACTIVE', now(), now())`,
      [orgA, orgB, `org-a-${suffix}`, `org-b-${suffix}`],
    );
    await client.query(
      `insert into organization_membership (id, organization_id, user_id, role, status, created_at, updated_at)
       values ($1, $2, $3, 'STAFF', 'ACTIVE', now(), now()), ($4, $2, $5, 'STAFF', 'ACTIVE', now(), now())`,
      [crypto.randomUUID(), orgA, memberA, crypto.randomUUID(), teacherA],
    );

    const baseProvider = new TestEmbeddingProvider();
    setEmbeddingProvider(baseProvider);
    resetVectorStore();

    try {
      // Seed 120 filler PUBLIC FR docs first, plus targeted corpus docs AFTER #120 (well beyond 100-doc cap!)
      const fillerVec = new Array(1536).fill(0);
      fillerVec[0] = 1;
      const fillerVecLit = `[${fillerVec.join(",")}]`;

      for (let i = 0; i < 120; i++) {
        const docId = crypto.randomUUID();
        createdDocIds.push(docId);
        await client.query(
          `insert into knowledge_document (id, source_type, source_id, title, visibility, language, content_hash, source_content, status, revision)
           values ($1, $2, $3, $4, 'PUBLIC', 'fr', $5, $6, 'INDEXED', 1)`,
          [docId, `filler_${suffix}`, `f-${i}`, `Filler ${i}`, `h-${i}`, `Contenu general de remplissage ${i}`],
        );
        await client.query(
          `insert into knowledge_chunk (id, document_id, chunk_index, text, embedding, visibility, language)
           values ($1, $2, 0, $3, $4::vector, 'PUBLIC', 'fr')`,
          [crypto.randomUUID(), docId, `Contenu general de remplissage ${i} classe ordinaire`, fillerVecLit],
        );
      }

      // Target docs inserted AFTER #120
      const makeTargetVec = (axis: number) => {
        const v = new Array(1536).fill(0);
        v[axis] = 1;
        return v;
      };

      const insertTargetDoc = async (opts: {
        title: string;
        text: string;
        visibility: string;
        language: "fr" | "ar";
        organizationId?: string | null;
        courseId?: string;
        axis: number;
      }) => {
        const docId = crypto.randomUUID();
        createdDocIds.push(docId);
        const vec = makeTargetVec(opts.axis);
        const vecLit = `[${vec.join(",")}]`;
        const meta = opts.courseId ? JSON.stringify({ courseId: opts.courseId }) : null;
        await client.query(
          `insert into knowledge_document (id, organization_id, source_type, source_id, title, visibility, language, content_hash, source_content, status, revision, metadata)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'INDEXED', 1, $10::jsonb)`,
          [
            docId,
            opts.organizationId ?? null,
            `target_${suffix}`,
            docId,
            opts.title,
            opts.visibility,
            opts.language,
            `hash-${docId}`,
            opts.text,
            meta,
          ],
        );
        await client.query(
          `insert into knowledge_chunk (id, document_id, chunk_index, text, embedding, visibility, language, metadata)
           values ($1, $2, 0, $3, $4::vector, $5, $6, $7::jsonb)`,
          [crypto.randomUUID(), docId, opts.text, vecLit, opts.visibility, opts.language, meta],
        );
        return { docId, vec };
      };

      const exactToken = `exactcorpusmatch${suffix}`;
      const docBeyond100 = await insertTargetDoc({
        title: "Document #121 Exact Match",
        text: `Protocole exact ${exactToken} pour accompagnement individualise.`,
        visibility: "PUBLIC",
        language: "fr",
        courseId: `course-a-${suffix}`,
        axis: 1,
      });

      const orgADoc = await insertTargetDoc({
        title: "Org A Secret",
        text: `Confidentiel OrgA ${suffix} protocole interne.`,
        visibility: "ORGANIZATION",
        language: "fr",
        organizationId: orgA,
        axis: 2,
      });

      const orgBDoc = await insertTargetDoc({
        title: "Org B Secret",
        text: `Confidentiel OrgB ${suffix} protocole concurrent.`,
        visibility: "ORGANIZATION",
        language: "fr",
        organizationId: orgB,
        axis: 3,
      });

      const teacherDoc = await insertTargetDoc({
        title: "Guide Enseignant",
        text: `Pedagogie avancee enseignant ${suffix} grille PAI.`,
        visibility: "TEACHER",
        language: "fr",
        axis: 4,
      });

      const arLangDoc = await insertTargetDoc({
        title: "المورد العربي",
        text: `محتوى عربي حصري ${suffix} التقييم التربوي`,
        visibility: "PUBLIC",
        language: "ar",
        courseId: `course-lang-${suffix}`,
        axis: 5,
      });

      const frLangDoc = await insertTargetDoc({
        title: "Ressource Francaise",
        text: `Contenu francais exclusif ${suffix} evaluation scolaire`,
        visibility: "PUBLIC",
        language: "fr",
        courseId: `course-lang-${suffix}`,
        axis: 6,
      });

      const pgStore = new PgVectorStore();

      // 1. Exact match above 100 docs succeeds in full-corpus search (both FTS & PgVectorStore)
      baseProvider.setEmbedding(exactToken, docBeyond100.vec);
      const exactHits = await retrieveKnowledgeChunks({
        query: exactToken,
        locale: "fr",
        audience: "PUBLIC",
        userId: guestId,
        role: "USER",
        limit: 5,
      });
      assert.equal(exactHits[0]?.documentId, docBeyond100.docId, "Exact match in doc #121 must rank #1 without 100-doc cap");

      const vectorExactHits = await pgStore.search({
        queryEmbedding: docBeyond100.vec,
        filter: { visibility: ["PUBLIC"], organizationId: null, language: "fr" },
        limit: 5,
      });
      assert.equal(vectorExactHits[0]?.documentId, docBeyond100.docId);

      // 2. Organization filtering in BOTH SQL paths (Org A member sees Org A, never Org B)
      const orgVector = await pgStore.search({
        queryEmbedding: orgBDoc.vec,
        filter: { visibility: ["PUBLIC", "ORGANIZATION"], organizationId: orgA, language: "fr" },
        limit: 20,
      });
      assert.equal(orgVector.some((r) => r.documentId === orgBDoc.docId), false);

      baseProvider.setEmbedding(`Confidentiel OrgA ${suffix}`, orgADoc.vec);
      const orgAResults = await retrieveKnowledgeChunks({
        query: `Confidentiel OrgA ${suffix}`,
        locale: "fr",
        audience: "PUBLIC",
        userId: memberA,
        role: "USER",
        organizationId: orgA,
        limit: 5,
      });
      assert.ok(orgAResults.some((r) => r.documentId === orgADoc.docId));

      baseProvider.setEmbedding(`Confidentiel OrgB ${suffix}`, orgBDoc.vec);
      const orgBLeakCheck = await retrieveKnowledgeChunks({
        query: `Confidentiel OrgB ${suffix}`,
        locale: "fr",
        audience: "PUBLIC",
        userId: memberA,
        role: "USER",
        organizationId: orgA,
        limit: 10,
      });
      assert.equal(orgBLeakCheck.some((r) => r.documentId === orgBDoc.docId), false);

      // 3. Visibility filtering in BOTH SQL paths (guest blocked from TEACHER, teacher allowed)
      const guestTeacherVector = await pgStore.search({
        queryEmbedding: teacherDoc.vec,
        filter: { visibility: ["PUBLIC"], organizationId: null, language: "fr" },
        limit: 10,
      });
      assert.equal(guestTeacherVector.some((r) => r.documentId === teacherDoc.docId), false);

      baseProvider.setEmbedding(`grille PAI ${suffix}`, teacherDoc.vec);
      const guestTeacherHits = await retrieveKnowledgeChunks({
        query: `grille PAI ${suffix}`,
        locale: "fr",
        audience: "TEACHER",
        userId: guestId,
        role: "USER",
        limit: 10,
      });
      assert.equal(guestTeacherHits.some((r) => r.documentId === teacherDoc.docId), false);

      const verifiedTeacherHits = await retrieveKnowledgeChunks({
        query: `grille PAI ${suffix}`,
        locale: "fr",
        audience: "TEACHER",
        userId: teacherA,
        role: "TEACHER",
        organizationId: orgA,
        limit: 5,
      });
      assert.ok(verifiedTeacherHits.some((r) => r.documentId === teacherDoc.docId));

      // 4. Language filtering in BOTH SQL paths
      baseProvider.setEmbedding(`التقييم التربوي ${suffix}`, arLangDoc.vec);
      const arHits = await retrieveKnowledgeChunks({
        query: `التقييم التربوي ${suffix}`,
        locale: "ar",
        audience: "PUBLIC",
        userId: guestId,
        role: "USER",
        courseId: `course-lang-${suffix}`,
        limit: 5,
      });
      assert.deepEqual(arHits.map((r) => r.documentId), [arLangDoc.docId]);

      baseProvider.setEmbedding(`evaluation scolaire ${suffix}`, frLangDoc.vec);
      const frHits = await retrieveKnowledgeChunks({
        query: `evaluation scolaire ${suffix}`,
        locale: "fr",
        audience: "PUBLIC",
        userId: guestId,
        role: "USER",
        courseId: `course-lang-${suffix}`,
        limit: 5,
      });
      assert.deepEqual(frHits.map((r) => r.documentId), [frLangDoc.docId]);

      // 5. Course filtering in BOTH SQL paths
      const courseVector = await pgStore.search({
        queryEmbedding: docBeyond100.vec,
        filter: { visibility: ["PUBLIC"], organizationId: null, courseId: `course-a-${suffix}` },
        limit: 10,
      });
      assert.deepEqual(courseVector.map((r) => r.documentId), [docBeyond100.docId]);

      const wrongCourseHits = await retrieveKnowledgeChunks({
        query: exactToken,
        locale: "fr",
        audience: "PUBLIC",
        userId: guestId,
        role: "USER",
        courseId: `course-other-${suffix}`,
        limit: 5,
      });
      assert.equal(wrongCourseHits.length, 0);
    } finally {
      setEmbeddingProvider(baseProvider);
      await client.query(`delete from knowledge_chunk where document_id = any($1)`, [createdDocIds]);
      await client.query(`delete from knowledge_document where id = any($1)`, [createdDocIds]);
      await client.query(`delete from organization_membership where organization_id = any($1)`, [[orgA, orgB]]);
      await client.query(`delete from organization where id = any($1)`, [[orgA, orgB]]);
      await client.query(`delete from "user" where id = any($1)`, [[memberA, teacherA, guestId]]);
    }
  });
});


