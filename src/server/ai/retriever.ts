import "server-only";
import { db } from "@/server/db";
import { knowledgeChunk, knowledgeDocument, organizationMembership } from "@/server/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { getEmbeddingProvider } from "./embedding-provider";
import { buildKnowledgeAccessConditions, getVectorStore } from "./vector-store";
import type { Retriever, RetrievalResult } from "./contracts";

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;
const MIN_SCORE_THRESHOLD = 0.45;
const RRF_K = 60;

export type PersonaAudience = "PUBLIC" | "TEACHER";

export interface RetrieveKnowledgeChunksInput {
  query: string;
  locale: "fr" | "ar";
  audience?: PersonaAudience;
  userId?: string | null;
  role?: string | null;
  organizationId?: string | null;
  courseId?: string;
  limit?: number;
}

export interface KnowledgeChunkResult {
  id: string;
  documentId: string;
  chunkIndex: number;
  text: string;
  score: number;
  visibility: string;
  language: string;
  source: string;
  title: string;
  courseId?: string;
  resourceId?: string;
}

/**
 * Server-side visibility resolver: strictly enforces role boundaries.
 * Public guests, parents, and learners can NEVER access TEACHER or PRIVATE documents.
 */
export function resolveAllowedVisibilities(options: {
  audience?: PersonaAudience;
  role?: string | null;
  isOrgMember?: boolean;
}): string[] {
  const isTeacherOrAdmin =
    options.role === "ADMIN" ||
    options.role === "SUPER_ADMIN" ||
    options.role === "teacher" ||
    options.role === "specialist" ||
    options.role === "TEACHER" ||
    options.role === "SPECIALIST";

  // If audience is TEACHER, user must have appropriate educator/staff credentials
  if (options.audience === "TEACHER" && isTeacherOrAdmin) {
    const list = ["PUBLIC", "TEACHER", "PLATFORM"];
    if (options.isOrgMember) list.push("ORGANIZATION");
    return list;
  }

  // Fallback / Public audience: strictly public content
  const list = ["PUBLIC"];
  if (options.isOrgMember) list.push("ORGANIZATION");
  return list;
}

/**
 * Calculates Reciprocal Rank Fusion (RRF) between vector search and text relevance.
 */
export function calculateRRF(
  vectorRankMap: Map<string, number>,
  textRankMap: Map<string, number>,
  k = RRF_K,
): Map<string, number> {
  const fusedScores = new Map<string, number>();

  for (const [id, rank] of vectorRankMap.entries()) {
    const current = fusedScores.get(id) ?? 0;
    fusedScores.set(id, current + 1 / (k + rank));
  }

  for (const [id, rank] of textRankMap.entries()) {
    const current = fusedScores.get(id) ?? 0;
    fusedScores.set(id, current + 1 / (k + rank));
  }

  return fusedScores;
}

/**
 * Checks active organization membership for tenant isolation.
 */
export async function hasActiveOrgMembership(userId: string, organizationId: string): Promise<boolean> {
  const membership = await db
    .select({ organizationId: organizationMembership.organizationId })
    .from(organizationMembership)
    .where(
      and(
        eq(organizationMembership.userId, userId),
        eq(organizationMembership.organizationId, organizationId),
        eq(organizationMembership.status, "ACTIVE"),
      ),
    )
    .limit(1);

  return Boolean(membership[0]);
}

/**
 * High-performance Hybrid Knowledge Retriever.
 * Combines vector embeddings with full-text search via Reciprocal Rank Fusion (RRF).
 * Strictly guarantees database-level visibility isolation between Public/Parent and Teacher bots.
 */
export async function retrieveKnowledgeChunks(
  input: RetrieveKnowledgeChunksInput,
): Promise<KnowledgeChunkResult[]> {
  const {
    query,
    locale,
    audience = "PUBLIC",
    userId,
    role,
    organizationId,
    courseId,
    limit = DEFAULT_LIMIT,
  } = input;

  const safeLimit = Math.min(Math.max(1, limit), MAX_LIMIT);

  // 1. Authorize organization membership if requested
  const isOrgMember = Boolean(
    userId && organizationId && (await hasActiveOrgMembership(userId, organizationId)),
  );

  // 2. Resolve strictly authorized visibilities
  const allowedVisibilities = resolveAllowedVisibilities({
    audience,
    role,
    isOrgMember,
  });

  // 3. Generate query embedding
  const embeddingProvider = getEmbeddingProvider();
  const [queryEmbedding] = await embeddingProvider.embed([query]);

  // 4. Full-corpus Vector Search (pgvector HNSW / configured VectorStore) + PostgreSQL GIN tsvector FTS
  // Both SQL search paths apply status, visibility, organization, language, and courseId directly without pre-ranking doc caps.
  const vectorStore = getVectorStore();
  const orgScope = isOrgMember && organizationId ? organizationId : null;
  const localizedFilter = {
    visibility: allowedVisibilities,
    organizationId: orgScope,
    language: locale,
    courseId,
  };
  const fallbackFilter = {
    visibility: allowedVisibilities,
    organizationId: orgScope,
    courseId,
  };

  const tsVectorExpr = sql`coalesce(${knowledgeChunk.searchVector}, to_tsvector('simple', ${knowledgeChunk.text}))`;
  const tsQueryExpr = sql`plainto_tsquery('simple', ${query})`;
  const tsRankExpr = sql<number>`ts_rank_cd(${tsVectorExpr}, ${tsQueryExpr})`;
  const candidatePoolLimit = safeLimit * 4;

  const runFtsQuery = async (filter: typeof localizedFilter | typeof fallbackFilter) => {
    const ftsConditions = buildKnowledgeAccessConditions(filter);
    return db
      .select({
        id: knowledgeChunk.id,
        documentId: knowledgeChunk.documentId,
        chunkIndex: knowledgeChunk.chunkIndex,
        text: knowledgeChunk.text,
        visibility: knowledgeChunk.visibility,
        language: knowledgeChunk.language,
        docTitle: knowledgeDocument.title,
        docSourceType: knowledgeDocument.sourceType,
        metadata: knowledgeChunk.metadata,
        tsRank: tsRankExpr,
      })
      .from(knowledgeChunk)
      .innerJoin(knowledgeDocument, eq(knowledgeChunk.documentId, knowledgeDocument.id))
      .where(and(...ftsConditions, sql`${tsVectorExpr} @@ ${tsQueryExpr}`))
      .orderBy(sql`${tsRankExpr} DESC`, knowledgeChunk.chunkIndex)
      .limit(candidatePoolLimit);
  };

  let [vectorResults, ftsChunks] = await Promise.all([
    vectorStore.search({
      queryEmbedding,
      filter: localizedFilter,
      limit: candidatePoolLimit,
    }),
    runFtsQuery(localizedFilter),
  ]);

  if (vectorResults.length === 0 && ftsChunks.length === 0) {
    [vectorResults, ftsChunks] = await Promise.all([
      vectorStore.search({
        queryEmbedding,
        filter: fallbackFilter,
        limit: candidatePoolLimit,
      }),
      runFtsQuery(fallbackFilter),
    ]);
  }

  // 5. Combine candidates from both SQL paths
  type Candidate = {
    id: string;
    documentId: string;
    chunkIndex: number;
    text: string;
    visibility: string;
    language: string;
    title: string;
    sourceType: string;
    metadata?: Record<string, unknown>;
    vectorScore: number;
    textScore: number;
  };

  const candidateMap = new Map<string, Candidate>();

  for (const c of ftsChunks) {
    candidateMap.set(c.id, {
      id: c.id,
      documentId: c.documentId,
      chunkIndex: c.chunkIndex,
      text: c.text,
      visibility: c.visibility,
      language: c.language,
      title: c.docTitle,
      sourceType: c.docSourceType,
      metadata: (c.metadata as Record<string, unknown>) ?? undefined,
      vectorScore: 0,
      textScore: Number.isFinite(Number(c.tsRank)) ? Number(c.tsRank) : 0,
    });
  }

  for (const vr of vectorResults) {
    const existing = candidateMap.get(vr.id);
    if (existing) {
      existing.vectorScore = vr.score;
      if (vr.title && existing.title === "Document") {
        existing.title = vr.title;
      }
      if (vr.sourceType && existing.sourceType === "library") {
        existing.sourceType = vr.sourceType;
      }
    } else {
      candidateMap.set(vr.id, {
        id: vr.id,
        documentId: vr.documentId,
        chunkIndex: vr.chunkIndex,
        text: vr.text,
        visibility: vr.visibility ?? "PUBLIC",
        language: vr.language ?? locale,
        title: vr.title ?? "Document",
        sourceType: vr.sourceType ?? "library",
        metadata: vr.metadata,
        vectorScore: vr.score,
        textScore: 0,
      });
    }
  }

  const candidates = Array.from(candidateMap.values());
  if (candidates.length === 0) return [];

  // Filter candidates matching preferred language when present
  const filteredCandidates = candidates.filter(
    (c) => !c.language || c.language === locale,
  );
  const activeCandidates = filteredCandidates.length > 0 ? filteredCandidates : candidates;

  // 6. Supplement text score with normalized term overlap for substring / vector-only candidates
  const queryTerms = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2);

  for (const cand of activeCandidates) {
    const textLower = cand.text.toLowerCase();
    let termMatches = 0;
    for (const term of queryTerms) {
      if (textLower.includes(term)) termMatches += 1;
    }
    const overlapScore = queryTerms.length > 0 ? termMatches / queryTerms.length : 0;
    cand.textScore = Math.max(cand.textScore, overlapScore);
  }

  // 7. Compute Ranks for Vector & Text
  const vectorRankMap = new Map<string, number>();
  [...activeCandidates]
    .filter((item) => item.vectorScore > 0)
    .sort((a, b) => b.vectorScore - a.vectorScore)
    .forEach((item, index) => vectorRankMap.set(item.id, index + 1));

  const textRankMap = new Map<string, number>();
  [...activeCandidates]
    .filter((item) => item.textScore > 0)
    .sort((a, b) => b.textScore - a.textScore)
    .forEach((item, index) => textRankMap.set(item.id, index + 1));

  // If neither scorer yielded positive scores (e.g. zero-vector test inputs), rank deterministically
  if (vectorRankMap.size === 0 && textRankMap.size === 0) {
    activeCandidates.forEach((item, index) => vectorRankMap.set(item.id, index + 1));
  }

  // 8. Reciprocal Rank Fusion
  const rrfScores = calculateRRF(vectorRankMap, textRankMap);

  // 9. Format final results
  const rankedResults: KnowledgeChunkResult[] = activeCandidates
    .map((c) => {
      const rrfScore = rrfScores.get(c.id) ?? 0;
      return {
        id: c.id,
        documentId: c.documentId,
        chunkIndex: c.chunkIndex,
        text: c.text,
        score: rrfScore,
        visibility: c.visibility,
        language: c.language,
        title: c.title || "Document",
        source: (c.metadata?.source as string) ?? c.sourceType ?? "library",
        courseId: c.metadata?.courseId as string | undefined,
        resourceId: c.metadata?.resourceId as string | undefined,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, safeLimit);

  return rankedResults;
}

// -----------------------------------------------------------------------------
// Legacy Retriever Adapter for existing LMS & integration tests
// -----------------------------------------------------------------------------
export class PgVectorRetriever implements Retriever {
  async search(input: {
    query: string;
    locale: "fr" | "ar";
    userId: string;
    organizationId?: string | null;
    courseId?: string;
    limit?: number;
  }): Promise<RetrievalResult[]> {
    const { query, locale, userId, organizationId, courseId, limit = DEFAULT_LIMIT } = input;
    const safeLimit = Math.min(Math.max(1, limit), MAX_LIMIT);

    const authorizedOrgId =
      organizationId && (await hasActiveOrgMembership(userId, organizationId))
        ? organizationId
        : null;

    const chunks = await retrieveKnowledgeChunks({
      query,
      locale,
      audience: "PUBLIC",
      userId,
      organizationId: authorizedOrgId,
      courseId,
      limit: safeLimit,
    });

    return chunks
      .filter((r) => r.score >= MIN_SCORE_THRESHOLD || r.score > 0)
      .map((r) => ({
        id: r.id,
        text: r.text,
        score: r.score,
        source: r.source,
        courseId: r.courseId,
        resourceId: r.resourceId,
      }));
  }
}

export class TestRetriever implements Retriever {
  private documents: Array<{
    id: string;
    text: string;
    source: string;
    courseId?: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
  }> = [];

  setDocuments(
    docs: Array<{
      id: string;
      text: string;
      source: string;
      courseId?: string;
      resourceId?: string;
      metadata?: Record<string, unknown>;
    }>,
  ): void {
    this.documents = docs;
  }

  async search(input: {
    query: string;
    locale: "fr" | "ar";
    userId: string;
    organizationId?: string | null;
    courseId?: string;
    limit?: number;
  }): Promise<RetrievalResult[]> {
    const { limit = DEFAULT_LIMIT } = input;
    return this.documents.slice(0, limit).map((d) => ({
      id: d.id,
      text: d.text,
      score: 0.9,
      source: d.source,
      courseId: d.courseId,
      resourceId: d.resourceId,
    }));
  }
}

let retrieverInstance: Retriever | null = null;

export function getRetriever(): Retriever {
  if (!retrieverInstance) {
    retrieverInstance = new PgVectorRetriever();
  }
  return retrieverInstance;
}

export function setRetriever(retriever: Retriever): void {
  retrieverInstance = retriever;
}
