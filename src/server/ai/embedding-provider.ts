import "server-only";
import { env } from "@/server/env";
import type { EmbeddingProvider } from "./contracts";
import { estimateTokenCount } from "./chunking";
import { EmbeddingDimensionError, KnowledgeValidationError } from "./errors";

interface OpenAIEmbeddingResponse {
  data: Array<{ embedding: number[]; index: number }>;
  usage: { prompt_tokens: number; total_tokens: number };
}

export const MAX_BATCH_SIZE = 100;
export const MAX_INPUT_TOKENS_PER_BATCH = 8_000;
export const PG_EMBEDDING_DIMENSIONS = 1536;

export interface EmbeddingBatch {
  texts: string[];
  startIndex: number;
  estimatedTokens: number;
}

export function getConfiguredEmbeddingDimensions(): number {
  const raw = process.env.AI_EMBEDDING_DIMENSIONS;
  if (raw !== undefined && raw.trim().length > 0) {
    if (!/^\d+$/.test(raw.trim())) {
      throw new EmbeddingDimensionError(
        `Invalid AI_EMBEDDING_DIMENSIONS configuration: "${raw}" must be a positive integer.`,
      );
    }
    const parsed = Number.parseInt(raw.trim(), 10);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      throw new EmbeddingDimensionError(
        `Invalid AI_EMBEDDING_DIMENSIONS configuration: "${raw}" must be positive.`,
      );
    }
    return parsed;
  }

  return env.AI_EMBEDDING_DIMENSIONS ?? PG_EMBEDDING_DIMENSIONS;
}

export function buildEmbeddingBatches(
  texts: string[],
  options?: { maxBatchSize?: number; maxInputTokensPerBatch?: number },
): EmbeddingBatch[] {
  const maxBatchSize = options?.maxBatchSize ?? MAX_BATCH_SIZE;
  const maxInputTokensPerBatch = options?.maxInputTokensPerBatch ?? MAX_INPUT_TOKENS_PER_BATCH;

  if (texts.length === 0) {
    return [];
  }

  const batches: EmbeddingBatch[] = [];
  let currentTexts: string[] = [];
  let currentStartIndex = 0;
  let currentTokens = 0;

  for (let i = 0; i < texts.length; i++) {
    const text = texts[i];
    const tokens = estimateTokenCount(text);

    if (tokens > maxInputTokensPerBatch) {
      throw new KnowledgeValidationError(
        `Chunk at index ${i} exceeds per-batch embedding token budget (${tokens} > ${maxInputTokensPerBatch}).`,
        "CHUNK_EXCEEDS_TOKEN_BUDGET",
      );
    }

    const wouldExceedCount = currentTexts.length >= maxBatchSize;
    const wouldExceedTokens = currentTexts.length > 0 && currentTokens + tokens > maxInputTokensPerBatch;

    if (wouldExceedCount || wouldExceedTokens) {
      batches.push({
        texts: currentTexts,
        startIndex: currentStartIndex,
        estimatedTokens: currentTokens,
      });
      currentTexts = [text];
      currentStartIndex = i;
      currentTokens = tokens;
    } else {
      if (currentTexts.length === 0) {
        currentStartIndex = i;
      }
      currentTexts.push(text);
      currentTokens += tokens;
    }
  }

  if (currentTexts.length > 0) {
    batches.push({
      texts: currentTexts,
      startIndex: currentStartIndex,
      estimatedTokens: currentTokens,
    });
  }

  return batches;
}

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly name = "openai";
  readonly dimensions: number;
  private apiKey: string;
  private baseUrl: string;
  private model: string;

  constructor(dimensions?: number) {
    this.apiKey = env.OPENAI_API_KEY ?? "";
    this.baseUrl = env.OPENAI_API_BASE_URL ?? "https://api.openai.com/v1";
    this.model = env.AI_EMBEDDING_MODEL ?? "text-embedding-3-small";
    this.dimensions = dimensions ?? getConfiguredEmbeddingDimensions();
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }
    if (!this.apiKey) {
      throw new Error("OPENAI_API_KEY not configured");
    }

    const batches = buildEmbeddingBatches(texts);
    const results: number[][] = [];

    for (const batch of batches) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30_000);

      try {
        const response = await fetch(`${this.baseUrl}/embeddings`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify({
            model: this.model,
            input: batch.texts,
            dimensions: this.dimensions,
          }),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`OpenAI Embeddings API error: ${response.status} ${errorText}`);
        }

        const data = (await response.json()) as OpenAIEmbeddingResponse;
        const batchEmbeddings = data.data
          .sort((a, b) => a.index - b.index)
          .map((d) => d.embedding);

        if (batchEmbeddings.length !== batch.texts.length) {
          throw new EmbeddingDimensionError(
            `Embedding count mismatch: expected ${batch.texts.length}, received ${batchEmbeddings.length}.`,
          );
        }

        for (const embedding of batchEmbeddings) {
          if (!Array.isArray(embedding) || embedding.length !== this.dimensions) {
            throw new EmbeddingDimensionError(
              `Embedding vector dimension mismatch: expected ${this.dimensions}, got ${Array.isArray(embedding) ? embedding.length : "non-array"}.`,
            );
          }
        }

        results.push(...batchEmbeddings);
      } catch (error) {
        clearTimeout(timeoutId);
        if (error instanceof Error && error.name === "AbortError") {
          throw new Error("OpenAI Embeddings request timeout");
        }
        throw error;
      }
    }

    return results;
  }
}

export class TestEmbeddingProvider implements EmbeddingProvider {
  readonly name = "test";
  readonly dimensions: number;
  private embeddings: Map<string, number[]> = new Map();

  constructor(dimensions = PG_EMBEDDING_DIMENSIONS) {
    this.dimensions = dimensions;
  }

  setEmbedding(text: string, embedding: number[]): void {
    this.embeddings.set(text, embedding);
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => {
      const cached = this.embeddings.get(text);
      if (cached) return cached;
      const hash = simpleHash(text);
      return generateDeterministicEmbedding(hash, this.dimensions);
    });
  }
}

function simpleHash(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return hash;
}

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

let embeddingProviderInstance: EmbeddingProvider | null = null;

export function getEmbeddingProvider(): EmbeddingProvider {
  if (!embeddingProviderInstance) {
    if (env.NODE_ENV === "test" || !env.OPENAI_API_KEY) {
      embeddingProviderInstance = new TestEmbeddingProvider();
    } else {
      embeddingProviderInstance = new OpenAIEmbeddingProvider();
    }
  }
  return embeddingProviderInstance;
}

export function setEmbeddingProvider(provider: EmbeddingProvider): void {
  embeddingProviderInstance = provider;
}