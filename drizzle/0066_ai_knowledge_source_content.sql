-- Phase 04: Durable PostgreSQL pgvector RAG canonical source content storage
ALTER TABLE "knowledge_document"
  ADD COLUMN IF NOT EXISTS "source_content" text;
