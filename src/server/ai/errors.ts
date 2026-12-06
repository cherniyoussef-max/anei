export class KnowledgeValidationError extends Error {
  readonly statusCode = 400;
  readonly code: string;

  constructor(message: string, code = "KNOWLEDGE_VALIDATION_ERROR") {
    super(message);
    this.name = "KnowledgeValidationError";
    this.code = code;
  }
}

export class EmbeddingDimensionError extends KnowledgeValidationError {
  constructor(message: string) {
    super(message, "EMBEDDING_DIMENSION_MISMATCH");
    this.name = "EmbeddingDimensionError";
  }
}

export class StaleDocumentRebuildError extends Error {
  readonly statusCode = 409;
  readonly code = "STALE_DOCUMENT_REBUILD";

  constructor(message: string) {
    super(message);
    this.name = "StaleDocumentRebuildError";
  }
}
