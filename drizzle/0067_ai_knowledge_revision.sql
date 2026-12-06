-- Phase 04 correction: Monotonic revision counter for atomic knowledge replacement and stale rebuild rejection
ALTER TABLE "knowledge_document"
  ADD COLUMN IF NOT EXISTS "revision" integer NOT NULL DEFAULT 1;
