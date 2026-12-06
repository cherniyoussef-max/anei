import { and, asc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db";
import { knowledgeChunk, knowledgeDocument } from "@/server/db/schema";

type DbClient = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface VectorStoreChunk {
  id: string;
  documentId: string;
  chunkIndex: number;
  text: string;
  embedding: number[];
  visibility?: string;
  language?: string;
  metadata?: Record<string, unknown>;
}

export interface VectorStoreSearchInput {
  queryEmbedding: number[];
  filter?: {
    organizationId?: string | null;
    visibility?: string[];
    documentIds?: string[];
    language?: "fr" | "ar";
    courseId?: string;
  };
  limit: number;
}

export interface VectorStoreSearchResult {
  id: string;
  documentId: string;
  chunkIndex: number;
  text: string;
  score: number;
  visibility?: string;
  language?: string;
  metadata?: Record<string, unknown>;
}

export interface VectorStore {
  upsertChunks(chunks: VectorStoreChunk[]): Promise<void>;
  search(input: VectorStoreSearchInput): Promise<VectorStoreSearchResult[]>;
  deleteDocumentChunks(documentId: string): Promise<void>;
  close(): Promise<void>;
}

export function toPgVectorLiteral(embedding: number[]): string {
  if (!Array.isArray(embedding) || embedding.length === 0) {
    throw new Error("Embedding vector must be non-empty");
  }
  const normalized = embedding.map((value) => (Number.isFinite(value) ? value : 0));
  return `[${normalized.join(",")}]`;
}

export class PgVectorStore implements VectorStore {
  async upsertChunks(chunks: VectorStoreChunk[], txClient: DbClient = db): Promise<void> {
    if (chunks.length === 0) return;

    const missingMetaDocIds = Array.from(
      new Set(
        chunks
          .filter((c) => !c.visibility || !c.language)
          .map((c) => c.documentId),
      ),
    );

    const docMetaMap = new Map<string, { visibility: string; language: string }>();
    if (missingMetaDocIds.length > 0) {
      const docs = await txClient
        .select({
          id: knowledgeDocument.id,
          visibility: knowledgeDocument.visibility,
          language: knowledgeDocument.language,
        })
        .from(knowledgeDocument)
        .where(inArray(knowledgeDocument.id, missingMetaDocIds));
      for (const d of docs) {
        docMetaMap.set(d.id, { visibility: d.visibility, language: d.language });
      }
    }

    const rows = chunks.map((chunk) => {
      const parent = docMetaMap.get(chunk.documentId);
      return {
        id: chunk.id,
        documentId: chunk.documentId,
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
        embedding: chunk.embedding,
        visibility: chunk.visibility ?? parent?.visibility ?? "PUBLIC",
        language: chunk.language ?? parent?.language ?? "fr",
        metadata: chunk.metadata ?? null,
      };
    });

    await txClient
      .insert(knowledgeChunk)
      .values(rows)
      .onConflictDoUpdate({
        target: knowledgeChunk.id,
        set: {
          documentId: sql`excluded.document_id`,
          chunkIndex: sql`excluded.chunk_index`,
          text: sql`excluded.text`,
          embedding: sql`excluded.embedding`,
          visibility: sql`excluded.visibility`,
          language: sql`excluded.language`,
          metadata: sql`excluded.metadata`,
        },
      });
  }

  async search(input: VectorStoreSearchInput): Promise<VectorStoreSearchResult[]> {
    const safeLimit = Math.min(Math.max(1, Math.trunc(input.limit || 5)), 100);
    if (!input.queryEmbedding?.length) return [];
    if (input.filter?.documentIds && input.filter.documentIds.length === 0) return [];
    if (input.filter?.visibility && input.filter.visibility.length === 0) return [];

    const conditions: SQL[] = [eq(knowledgeDocument.status, "INDEXED")];

    if (input.filter?.documentIds?.length) {
      conditions.push(inArray(knowledgeChunk.documentId, input.filter.documentIds));
    }

    if (input.filter?.visibility?.length) {
      conditions.push(inArray(knowledgeChunk.visibility, input.filter.visibility));
      conditions.push(inArray(knowledgeDocument.visibility, input.filter.visibility));
    }

    if (input.filter?.organizationId !== undefined) {
      if (typeof input.filter.organizationId === "string" && input.filter.organizationId.length > 0) {
        conditions.push(
          or(
            inArray(knowledgeDocument.visibility, ["PUBLIC", "TEACHER", "PLATFORM"]),
            and(
              eq(knowledgeDocument.visibility, "ORGANIZATION"),
              eq(knowledgeDocument.organizationId, input.filter.organizationId),
            ),
          )!,
        );
      } else {
        conditions.push(inArray(knowledgeDocument.visibility, ["PUBLIC", "TEACHER", "PLATFORM"]));
      }
    }

    if (input.filter?.language) {
      conditions.push(eq(knowledgeChunk.language, input.filter.language));
    }

    if (input.filter?.courseId) {
      conditions.push(sql`${knowledgeChunk.metadata}->>'courseId' = ${input.filter.courseId}`);
    }

    const vectorLiteral = toPgVectorLiteral(input.queryEmbedding);
    const distanceExpr = sql<number>`(${knowledgeChunk.embedding} <=> ${vectorLiteral}::vector)`;
    const scoreExpr = sql<number>`CASE WHEN (${knowledgeChunk.embedding} <=> ${vectorLiteral}::vector)::text = 'NaN' THEN 0.0 ELSE greatest(0.0, least(1.0, 1.0 - (${knowledgeChunk.embedding} <=> ${vectorLiteral}::vector))) END`;

    const rows = await db
      .select({
        id: knowledgeChunk.id,
        documentId: knowledgeChunk.documentId,
        chunkIndex: knowledgeChunk.chunkIndex,
        text: knowledgeChunk.text,
        score: scoreExpr,
        visibility: knowledgeChunk.visibility,
        language: knowledgeChunk.language,
        metadata: knowledgeChunk.metadata,
      })
      .from(knowledgeChunk)
      .innerJoin(knowledgeDocument, eq(knowledgeChunk.documentId, knowledgeDocument.id))
      .where(and(...conditions))
      .orderBy(asc(distanceExpr), asc(knowledgeChunk.chunkIndex))
      .limit(safeLimit);

    return rows.map((row) => ({
      id: row.id,
      documentId: row.documentId,
      chunkIndex: row.chunkIndex,
      text: row.text,
      score: Number.isFinite(Number(row.score)) ? Number(row.score) : 0,
      visibility: row.visibility,
      language: row.language,
      metadata: (row.metadata as Record<string, unknown>) ?? undefined,
    }));
  }

  async deleteDocumentChunks(documentId: string, txClient: DbClient = db): Promise<void> {
    await txClient.delete(knowledgeChunk).where(eq(knowledgeChunk.documentId, documentId));
  }

  async close(): Promise<void> {
    // PostgreSQL pool lifecycle is managed by src/server/db.
  }
}

export class InMemoryVectorStore implements VectorStore {
  private chunks: VectorStoreChunk[] = [];

  async upsertChunks(chunks: VectorStoreChunk[]): Promise<void> {
    for (const chunk of chunks) {
      const existingIndex = this.chunks.findIndex((c) => c.id === chunk.id);
      if (existingIndex >= 0) {
        this.chunks[existingIndex] = chunk;
      } else {
        this.chunks.push(chunk);
      }
    }
  }

  async search(input: VectorStoreSearchInput): Promise<VectorStoreSearchResult[]> {
    let candidates = this.chunks;

    if (input.filter?.documentIds) {
      if (input.filter.documentIds.length === 0) return [];
      candidates = candidates.filter((c) => input.filter!.documentIds!.includes(c.documentId));
    }

    if (input.filter?.visibility) {
      if (input.filter.visibility.length === 0) return [];
      candidates = candidates.filter((c) => !c.visibility || input.filter!.visibility!.includes(c.visibility));
    }

    if (input.filter?.language) {
      candidates = candidates.filter((c) => !c.language || c.language === input.filter!.language);
    }

    if (input.filter?.courseId) {
      candidates = candidates.filter((c) => c.metadata?.courseId === input.filter!.courseId);
    }

    return candidates
      .map((chunk) => ({
        ...chunk,
        score: cosineSimilarity(input.queryEmbedding, chunk.embedding),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, input.limit);
  }

  async deleteDocumentChunks(documentId: string): Promise<void> {
    this.chunks = this.chunks.filter((c) => c.documentId !== documentId);
  }

  async close(): Promise<void> {
    this.chunks = [];
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

let vectorStoreInstance: VectorStore | null = null;

export function getVectorStore(): VectorStore {
  if (!vectorStoreInstance) {
    vectorStoreInstance = new PgVectorStore();
  }
  return vectorStoreInstance;
}

export function setVectorStore(store: VectorStore): void {
  vectorStoreInstance = store;
}

export function resetVectorStore(): void {
  vectorStoreInstance = null;
}