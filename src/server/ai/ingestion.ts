import "server-only";
import crypto from "node:crypto";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { knowledgeChunk, knowledgeDocument } from "@/server/db/schema";
import {
  buildEmbeddingBatches,
  getEmbeddingProvider,
} from "@/server/ai/embedding-provider";
import type { EmbeddingProvider } from "@/server/ai/contracts";
import {
  assertPgEmbeddingDimensionMatch,
  getVectorStore,
  PgVectorStore,
} from "@/server/ai/vector-store";
import {
  EmbeddingDimensionError,
  KnowledgeValidationError,
  StaleDocumentRebuildError,
} from "@/server/ai/errors";
import { chunkText } from "./chunking";

export {
  EmbeddingDimensionError,
  KnowledgeValidationError,
  StaleDocumentRebuildError,
} from "@/server/ai/errors";

export const CHUNK_MAX_CHARS = 1200;
export const CHUNK_OVERLAP_CHARS = 200;
export const MAX_ACCEPTED_CONTENT_CHARS = 500_000;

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
  expectedDocumentId?: string;
  expectedRevision?: number;
}

export interface IngestResult {
  documentId: string;
  chunksCreated: number;
  status: "INDEXED" | "FAILED";
  revision: number;
}

function buildOrgMatchCondition(orgId: string | null) {
  return orgId
    ? eq(knowledgeDocument.organizationId, orgId)
    : sql`${knowledgeDocument.organizationId} is null`;
}

function buildLockKey(orgId: string | null, sourceType: string, sourceId: string): string {
  return `ai-ingest:${orgId ?? ""}:${sourceType}:${sourceId}`;
}

function normalizeAcceptedInput(input: IngestDocumentInput) {
  if (typeof input.sourceType !== "string" || input.sourceType.trim().length === 0) {
    throw new KnowledgeValidationError("sourceType must be a non-empty string.");
  }
  if (typeof input.title !== "string" || input.title.trim().length === 0) {
    throw new KnowledgeValidationError("title must be a non-empty string.");
  }
  if (typeof input.content !== "string" || input.content.trim().length === 0) {
    throw new KnowledgeValidationError("content must be non-empty.");
  }
  if (input.content.length > MAX_ACCEPTED_CONTENT_CHARS) {
    throw new KnowledgeValidationError(
      `content length ${input.content.length} exceeds maximum accepted limit of ${MAX_ACCEPTED_CONTENT_CHARS} characters.`,
      "CONTENT_TOO_LARGE",
    );
  }
}

async function embedInTokenBudgetBatches(
  provider: EmbeddingProvider,
  texts: string[],
  expectedDimensions: number,
): Promise<number[][]> {
  const batches = buildEmbeddingBatches(texts);
  const allEmbeddings: number[][] = [];

  for (const batch of batches) {
    const batchEmbeddings = await provider.embed(batch.texts);
    if (!Array.isArray(batchEmbeddings) || batchEmbeddings.length !== batch.texts.length) {
      throw new EmbeddingDimensionError(
        `Embedding batch count mismatch: expected ${batch.texts.length}, got ${Array.isArray(batchEmbeddings) ? batchEmbeddings.length : 0}.`,
      );
    }

    for (const vec of batchEmbeddings) {
      if (!Array.isArray(vec) || vec.length !== expectedDimensions) {
        throw new EmbeddingDimensionError(
          `Embedding dimension mismatch: expected ${expectedDimensions}, got ${Array.isArray(vec) ? vec.length : "non-array"}.`,
        );
      }
      if (vec.some((v) => !Number.isFinite(v))) {
        throw new EmbeddingDimensionError("Embedding vector contains non-finite numeric values.");
      }
    }

    allEmbeddings.push(...batchEmbeddings);
  }

  return allEmbeddings;
}

export async function ingestDocument(input: IngestDocumentInput): Promise<IngestResult> {
  normalizeAcceptedInput(input);

  const chunks = chunkText(input.content, {
    maxChars: CHUNK_MAX_CHARS,
    overlapChars: CHUNK_OVERLAP_CHARS,
  });
  if (chunks.length === 0) {
    throw new KnowledgeValidationError("No valid chunks generated from content.");
  }

  const chunkTexts = chunks.map((c) => c.text);
  // Pre-validate batch token budgets before calling provider or touching database.
  buildEmbeddingBatches(chunkTexts);

  const embeddingProvider = getEmbeddingProvider();
  const expectedDimensions = await assertPgEmbeddingDimensionMatch(embeddingProvider.dimensions, db);

  const contentHash = crypto.createHash("sha256").update(input.content).digest("hex");
  const orgId = input.organizationId ?? null;
  const sourceId = input.sourceId ?? "";
  const language: KnowledgeLanguage = input.language === "ar" ? "ar" : "fr";

  const [existing] = await db
    .select({
      id: knowledgeDocument.id,
      status: knowledgeDocument.status,
      revision: knowledgeDocument.revision,
      contentHash: knowledgeDocument.contentHash,
      sourceContent: knowledgeDocument.sourceContent,
      title: knowledgeDocument.title,
      visibility: knowledgeDocument.visibility,
      language: knowledgeDocument.language,
      metadata: knowledgeDocument.metadata,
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

  if (input.expectedDocumentId !== undefined) {
    if (!existing || existing.id !== input.expectedDocumentId) {
      throw new StaleDocumentRebuildError(
        `Document ${input.expectedDocumentId} was removed or replaced before rebuild could proceed.`,
      );
    }
    if (input.expectedRevision !== undefined && existing.revision !== input.expectedRevision) {
      throw new StaleDocumentRebuildError(
        `Document ${input.expectedDocumentId} advanced from revision ${input.expectedRevision} to ${existing.revision}.`,
      );
    }
  }

  const sameMetadata =
    JSON.stringify(existing?.metadata ?? null) === JSON.stringify(input.metadata ?? null);

  if (
    !input.forceReindex &&
    existing &&
    existing.status === "INDEXED" &&
    existing.contentHash === contentHash &&
    existing.sourceContent !== null &&
    existing.title === input.title &&
    existing.visibility === input.visibility &&
    existing.language === language &&
    sameMetadata
  ) {
    const [{ value: chunkCount }] = await db
      .select({ value: count() })
      .from(knowledgeChunk)
      .where(eq(knowledgeChunk.documentId, existing.id));

    if (chunkCount > 0) {
      return {
        documentId: existing.id,
        chunksCreated: 0,
        status: "INDEXED",
        revision: existing.revision,
      };
    }
  }

  const expectedDocId = input.expectedDocumentId ?? existing?.id ?? null;
  const expectedRevision = input.expectedRevision ?? existing?.revision ?? null;

  // Compute all embeddings BEFORE opening any transaction or altering existing indexed rows.
  // If embedding fails, the last successful INDEXED revision stays intact and searchable.
  const embeddings = await embedInTokenBudgetBatches(
    embeddingProvider,
    chunkTexts,
    expectedDimensions,
  );

  if (embeddings.length !== chunks.length) {
    throw new EmbeddingDimensionError(
      `Embedding count mismatch: expected ${chunks.length}, received ${embeddings.length}.`,
    );
  }

  const vectorStore = getVectorStore();
  const pgStore = vectorStore instanceof PgVectorStore ? vectorStore : new PgVectorStore();
  const chunkMetadata = { ...input.metadata, source: input.sourceType };

  const persisted = await db.transaction(async (tx) => {
    const lockKey = buildLockKey(orgId, input.sourceType, sourceId);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const [lockedExisting] = await tx
      .select({
        id: knowledgeDocument.id,
        revision: knowledgeDocument.revision,
      })
      .from(knowledgeDocument)
      .where(
        and(
          eq(knowledgeDocument.sourceType, input.sourceType),
          eq(knowledgeDocument.sourceId, sourceId),
          buildOrgMatchCondition(orgId),
        ),
      )
      .for("update")
      .limit(1);

    if (expectedDocId !== null) {
      if (!lockedExisting || lockedExisting.id !== expectedDocId) {
        throw new StaleDocumentRebuildError(
          `Stale rebuild rejected: document ${expectedDocId} no longer exists.`,
        );
      }
      if (expectedRevision !== null && lockedExisting.revision !== expectedRevision) {
        throw new StaleDocumentRebuildError(
          `Stale rebuild rejected: document ${expectedDocId} moved from revision ${expectedRevision} to ${lockedExisting.revision}.`,
        );
      }
    } else if (lockedExisting) {
      throw new StaleDocumentRebuildError(
        `Stale create rejected: document ${lockedExisting.id} was created concurrently.`,
      );
    }

    const docId = lockedExisting?.id ?? crypto.randomUUID();
    const nextRevision = lockedExisting ? lockedExisting.revision + 1 : 1;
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
          revision: nextRevision,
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
        revision: nextRevision,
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

    return { docId, chunkRecords, revision: nextRevision };
  });

  if (!(vectorStore instanceof PgVectorStore)) {
    await vectorStore.deleteDocumentChunks(persisted.docId);
    await vectorStore.upsertChunks(persisted.chunkRecords);
  }

  return {
    documentId: persisted.docId,
    chunksCreated: persisted.chunkRecords.length,
    status: "INDEXED",
    revision: persisted.revision,
  };
}

export async function deleteDocument(documentId: string): Promise<void> {
  const vectorStore = getVectorStore();
  await db.transaction(async (tx) => {
    const [doc] = await tx
      .select({
        id: knowledgeDocument.id,
        organizationId: knowledgeDocument.organizationId,
        sourceType: knowledgeDocument.sourceType,
        sourceId: knowledgeDocument.sourceId,
      })
      .from(knowledgeDocument)
      .where(eq(knowledgeDocument.id, documentId))
      .limit(1);

    if (doc) {
      const lockKey = buildLockKey(doc.organizationId, doc.sourceType, doc.sourceId ?? "");
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
      await tx.delete(knowledgeDocument).where(eq(knowledgeDocument.id, doc.id));
    }
  });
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
    throw new KnowledgeValidationError("Document not found", "DOCUMENT_NOT_FOUND");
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
      expectedDocumentId: doc.id,
      expectedRevision: doc.revision,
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
    throw new KnowledgeValidationError(
      "Document has no stored content or chunks to reindex",
      "DOCUMENT_EMPTY",
    );
  }

  const embeddingProvider = getEmbeddingProvider();
  const expectedDimensions = await assertPgEmbeddingDimensionMatch(embeddingProvider.dimensions, db);
  const chunkTexts = existingChunks.map((c) => c.text);
  buildEmbeddingBatches(chunkTexts);

  const embeddings = await embedInTokenBudgetBatches(
    embeddingProvider,
    chunkTexts,
    expectedDimensions,
  );
  if (embeddings.length !== existingChunks.length) {
    throw new EmbeddingDimensionError(
      `Embedding count mismatch: expected ${existingChunks.length}, received ${embeddings.length}.`,
    );
  }

  const vectorStore = getVectorStore();
  const pgStore = vectorStore instanceof PgVectorStore ? vectorStore : new PgVectorStore();

  const persisted = await db.transaction(async (tx) => {
    const lockKey = buildLockKey(doc.organizationId, doc.sourceType, doc.sourceId ?? "");
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const [lockedDoc] = await tx
      .select({
        id: knowledgeDocument.id,
        revision: knowledgeDocument.revision,
        visibility: knowledgeDocument.visibility,
        language: knowledgeDocument.language,
      })
      .from(knowledgeDocument)
      .where(eq(knowledgeDocument.id, doc.id))
      .for("update")
      .limit(1);

    if (!lockedDoc || lockedDoc.revision !== doc.revision) {
      throw new StaleDocumentRebuildError(
        `Stale reindex rejected: document ${doc.id} changed concurrently from revision ${doc.revision}.`,
      );
    }

    const nextRevision = lockedDoc.revision + 1;
    const lockedLanguage: KnowledgeLanguage = lockedDoc.language === "ar" ? "ar" : "fr";

    const chunkRecords = existingChunks.map((chunk, index) => ({
      id: chunk.id,
      documentId: doc.id,
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      embedding: embeddings[index],
      visibility: lockedDoc.visibility,
      language: lockedLanguage,
      metadata: ((chunk.metadata as Record<string, unknown> | null) ?? undefined),
    }));

    await pgStore.upsertChunks(chunkRecords, tx);
    await tx
      .update(knowledgeDocument)
      .set({
        status: "INDEXED",
        revision: nextRevision,
        updatedAt: new Date(),
      })
      .where(eq(knowledgeDocument.id, doc.id));

    return { chunkRecords, revision: nextRevision };
  });

  if (!(vectorStore instanceof PgVectorStore)) {
    await vectorStore.deleteDocumentChunks(doc.id);
    await vectorStore.upsertChunks(persisted.chunkRecords);
  }

  return {
    documentId: doc.id,
    chunksCreated: persisted.chunkRecords.length,
    status: "INDEXED",
    revision: persisted.revision,
  };
}

export async function getDocumentStatus(documentId: string) {
  const [doc] = await db
    .select({
      id: knowledgeDocument.id,
      status: knowledgeDocument.status,
      revision: knowledgeDocument.revision,
      title: knowledgeDocument.title,
      visibility: knowledgeDocument.visibility,
      language: knowledgeDocument.language,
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