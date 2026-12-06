import "server-only";
import crypto from "node:crypto";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { knowledgeChunk, knowledgeDocument } from "@/server/db/schema";
import { getEmbeddingProvider } from "@/server/ai/embedding-provider";
import { getVectorStore, PgVectorStore } from "@/server/ai/vector-store";
import { chunkText } from "./chunking";

const CHUNK_MAX_CHARS = 1200;
const CHUNK_OVERLAP_CHARS = 200;
const MAX_CHUNKS_PER_DOCUMENT = 200;

export type KnowledgeVisibility = "PUBLIC" | "TEACHER" | "PLATFORM" | "ORGANIZATION" | "PRIVATE";
export type KnowledgeLanguage = "fr" | "ar";

export interface IngestDocumentInput {
  organizationId?: string | null;
  sourceType: string;
  sourceId?: string;
  title: string;
  visibility: KnowledgeVisibility;
  language?: KnowledgeLanguage;
  content: string;
  metadata?: Record<string, unknown>;
  forceReindex?: boolean;
}

export interface IngestResult {
  documentId: string;
  chunksCreated: number;
  status: "INDEXED" | "FAILED";
}

function buildOrgMatchCondition(orgId: string | null) {
  return orgId
    ? eq(knowledgeDocument.organizationId, orgId)
    : sql`${knowledgeDocument.organizationId} is null`;
}

export async function ingestDocument(input: IngestDocumentInput): Promise<IngestResult> {
  const contentHash = crypto.createHash("sha256").update(input.content).digest("hex");
  const orgId = input.organizationId ?? null;
  const sourceId = input.sourceId ?? "";
  const language: KnowledgeLanguage = input.language === "ar" ? "ar" : "fr";

  const [existing] = await db
    .select({
      id: knowledgeDocument.id,
      status: knowledgeDocument.status,
      contentHash: knowledgeDocument.contentHash,
      sourceContent: knowledgeDocument.sourceContent,
      title: knowledgeDocument.title,
      visibility: knowledgeDocument.visibility,
      language: knowledgeDocument.language,
    })
    .from(knowledgeDocument)
    .where(
      and(
        eq(knowledgeDocument.sourceType, input.sourceType),
        eq(knowledgeDocument.sourceId, sourceId),
        buildOrgMatchCondition(orgId),
      ),
    )
    .limit(1);

  if (
    !input.forceReindex &&
    existing &&
    existing.status === "INDEXED" &&
    existing.contentHash === contentHash &&
    existing.sourceContent !== null &&
    existing.title === input.title &&
    existing.visibility === input.visibility &&
    existing.language === language
  ) {
    const [{ value: chunkCount }] = await db
      .select({ value: count() })
      .from(knowledgeChunk)
      .where(eq(knowledgeChunk.documentId, existing.id));

    if (chunkCount > 0) {
      return { documentId: existing.id, chunksCreated: 0, status: "INDEXED" };
    }
  }

  try {
    const chunks = chunkText(input.content, {
      maxChars: CHUNK_MAX_CHARS,
      overlapChars: CHUNK_OVERLAP_CHARS,
      maxChunks: MAX_CHUNKS_PER_DOCUMENT,
    });

    if (chunks.length === 0) {
      throw new Error("No valid chunks generated");
    }

    const embeddingProvider = getEmbeddingProvider();
    const chunkTexts = chunks.map((c) => c.text);
    const embeddings = await embeddingProvider.embed(chunkTexts);

    if (embeddings.length !== chunks.length) {
      throw new Error("Embedding count mismatch");
    }

    const vectorStore = getVectorStore();
    const pgStore = vectorStore instanceof PgVectorStore ? vectorStore : new PgVectorStore();
    const chunkMetadata = { ...input.metadata, source: input.sourceType };

    const persisted = await db.transaction(async (tx) => {
      const lockKey = `ai-ingest:${orgId ?? ""}:${input.sourceType}:${sourceId}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

      const [lockedExisting] = await tx
        .select({ id: knowledgeDocument.id })
        .from(knowledgeDocument)
        .where(
          and(
            eq(knowledgeDocument.sourceType, input.sourceType),
            eq(knowledgeDocument.sourceId, sourceId),
            buildOrgMatchCondition(orgId),
          ),
        )
        .limit(1);

      const docId = lockedExisting?.id ?? existing?.id ?? crypto.randomUUID();
      const now = new Date();

      if (lockedExisting) {
        await tx
          .update(knowledgeDocument)
          .set({
            title: input.title,
            visibility: input.visibility,
            language,
            contentHash,
            sourceContent: input.content,
            metadata: input.metadata ?? null,
            status: "INDEXED",
            updatedAt: now,
          })
          .where(eq(knowledgeDocument.id, docId));
      } else {
        await tx.insert(knowledgeDocument).values({
          id: docId,
          organizationId: orgId,
          sourceType: input.sourceType,
          sourceId,
          title: input.title,
          visibility: input.visibility,
          language,
          contentHash,
          sourceContent: input.content,
          metadata: input.metadata ?? null,
          status: "INDEXED",
        });
      }

      const chunkRecords = chunks.map((chunk, index) => ({
        id: crypto.randomUUID(),
        documentId: docId,
        chunkIndex: chunk.index,
        text: chunk.text,
        embedding: embeddings[index],
        visibility: input.visibility,
        language,
        metadata: chunkMetadata,
      }));

      await pgStore.deleteDocumentChunks(docId, tx);
      await pgStore.upsertChunks(chunkRecords, tx);

      return { docId, chunkRecords };
    });

    if (!(vectorStore instanceof PgVectorStore)) {
      await vectorStore.deleteDocumentChunks(persisted.docId);
      await vectorStore.upsertChunks(persisted.chunkRecords);
    }

    return {
      documentId: persisted.docId,
      chunksCreated: persisted.chunkRecords.length,
      status: "INDEXED",
    };
  } catch (error) {
    if (existing?.id) {
      await db
        .update(knowledgeDocument)
        .set({ status: "FAILED", updatedAt: new Date() })
        .where(eq(knowledgeDocument.id, existing.id));
    }
    throw error;
  }
}

export async function deleteDocument(documentId: string): Promise<void> {
  const vectorStore = getVectorStore();
  await db.delete(knowledgeDocument).where(eq(knowledgeDocument.id, documentId));
  if (!(vectorStore instanceof PgVectorStore)) {
    await vectorStore.deleteDocumentChunks(documentId);
  }
}

export async function reindexDocument(documentId: string): Promise<IngestResult> {
  const [doc] = await db
    .select()
    .from(knowledgeDocument)
    .where(eq(knowledgeDocument.id, documentId))
    .limit(1);

  if (!doc) {
    throw new Error("Document not found");
  }

  const language: KnowledgeLanguage = doc.language === "ar" ? "ar" : "fr";

  if (doc.sourceContent && doc.sourceContent.trim().length > 0) {
    return ingestDocument({
      organizationId: doc.organizationId,
      sourceType: doc.sourceType,
      sourceId: doc.sourceId ?? undefined,
      title: doc.title,
      visibility: doc.visibility as KnowledgeVisibility,
      language,
      content: doc.sourceContent,
      metadata: (doc.metadata as Record<string, unknown>) ?? undefined,
      forceReindex: true,
    });
  }

  // Fallback for pre-0066 indexed documents whose chunks exist in knowledge_chunk
  // without canonical source_content stored on knowledge_document.
  const existingChunks = await db
    .select({
      id: knowledgeChunk.id,
      chunkIndex: knowledgeChunk.chunkIndex,
      text: knowledgeChunk.text,
      metadata: knowledgeChunk.metadata,
    })
    .from(knowledgeChunk)
    .where(eq(knowledgeChunk.documentId, doc.id))
    .orderBy(asc(knowledgeChunk.chunkIndex));

  if (existingChunks.length === 0) {
    throw new Error("Document has no stored content or chunks to reindex");
  }

  const embeddings = await getEmbeddingProvider().embed(existingChunks.map((c) => c.text));
  if (embeddings.length !== existingChunks.length) {
    throw new Error("Embedding count mismatch");
  }

  const vectorStore = getVectorStore();
  const pgStore = vectorStore instanceof PgVectorStore ? vectorStore : new PgVectorStore();
  const chunkRecords = existingChunks.map((chunk, index) => ({
    id: chunk.id,
    documentId: doc.id,
    chunkIndex: chunk.chunkIndex,
    text: chunk.text,
    embedding: embeddings[index],
    visibility: doc.visibility,
    language,
    metadata: ((chunk.metadata as Record<string, unknown> | null) ?? undefined),
  }));

  await db.transaction(async (tx) => {
    await pgStore.upsertChunks(chunkRecords, tx);
    await tx
      .update(knowledgeDocument)
      .set({ status: "INDEXED", updatedAt: new Date() })
      .where(eq(knowledgeDocument.id, doc.id));
  });

  if (!(vectorStore instanceof PgVectorStore)) {
    await vectorStore.deleteDocumentChunks(doc.id);
    await vectorStore.upsertChunks(chunkRecords);
  }

  return {
    documentId: doc.id,
    chunksCreated: chunkRecords.length,
    status: "INDEXED",
  };
}

export async function getDocumentStatus(documentId: string) {
  const [doc] = await db
    .select({
      id: knowledgeDocument.id,
      status: knowledgeDocument.status,
      title: knowledgeDocument.title,
      visibility: knowledgeDocument.visibility,
    })
    .from(knowledgeDocument)
    .where(eq(knowledgeDocument.id, documentId))
    .limit(1);

  if (!doc) return [];

  const [{ value: chunksCreated }] = await db
    .select({ value: count() })
    .from(knowledgeChunk)
    .where(eq(knowledgeChunk.documentId, doc.id));

  return [{ ...doc, chunksCreated }];
}