# Phase 04 — Durable PostgreSQL pgvector RAG, CI Infrastructure, Dependency Remediation, & Outbox/Cron Hardening

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 03 Accepted Implementation SHA:** `31c7a457b706d22c13c17cc5b0738d3349956d36` (Phase 03 report commit: `2397fc9999aaf6801f35f940a1f8f55c16f02a35`)
- **Initial Phase 04 Baseline Implementation SHA:** `0a73998b5572fa4184ff76039804e541c4e33a28` (prior report commit: `cecc74adeae16379df05764dc29a3b547fa9b212`)
- **Tested Phase 04 Corrected Implementation SHA:** `cab77469cc1753aa3fa2a17b06006487e0c6faf2`
- **Isolated Databases:** Disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` and `anei_v4_mig0067_drill` (on `pgvector/pgvector:0.8.6-pg17`, dropped after verification; shared DB untouched)
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data:rw,size=64m` on `127.0.0.1:9100` (bucket `anei-phase04-test`, removed on teardown)

---

## 1. Summary of Phase 04 Changes

### A. Initial Phase 04 Baseline (`0a73998b5572fa4184ff76039804e541c4e33a28`)
1. **Durable PostgreSQL `pgvector` AI RAG & Chunking (`src/server/ai/vector-store.ts`, `src/server/ai/ingestion.ts`, `src/server/ai/chunking.ts`, `src/server/ai/retriever.ts`, `src/app/api/admin/ai/knowledge/route.ts`, `drizzle/0066_ai_knowledge_source_content.sql`)** — replaced volatile `InMemoryVectorStore` singleton default with `PgVectorStore`, fixed `chunkText` tail termination, stored canonical `source_content`, fixed `reindexDocument` & `getDocumentStatus`, and enabled hybrid HNSW + GIN `tsvector` retrieval.
2. **CI `pgvector` Service Alignment & Production Dependency Remediation (`.github/workflows/ci.yml`, `package.json`, `package-lock.json`, `scripts/dependency-doctor.ts`)** — aligned CI Postgres containers to `pgvector/pgvector:0.8.6-pg17`, upgraded `next@16.5.0`, `eslint-config-next@16.5.0`, `better-auth@1.7.29`, `sharp@0.35.6`, `zod@4.6.7`, `nodemailer@10.6.3`, `@modelcontextprotocol/sdk@1.32.2`, transitive overrides, and removed `|| true` from `npm audit --omit=dev --audit-level=high`.
3. **Outbox Scoping & `CRON_SECRET` Hardening (`.env.example`, `tests/integration/automation.test.ts`, `tests/security/cron-contact-email.test.ts`, `tests/integration/outbox-worker.test.ts`)**.

### B. Phase 04 Correction Hardening (`cab77469cc1753aa3fa2a17b06006487e0c6faf2`)
1. **Revision Safety & Stale Rebuild Protection (`drizzle/0067_ai_knowledge_revision.sql`, `drizzle/rollbacks/0067_ai_knowledge_revision.down.sql`, `src/server/db/schema.ts`, `src/server/ai/ingestion.ts`, `src/server/ai/errors.ts`)**
   - Added monotonic `revision` column (`integer NOT NULL DEFAULT 1`) to `knowledge_document`.
   - Removed destructive error-handler status downgrade (`status = 'FAILED'`) in `ingestDocument`; any embedding provider failure or PostgreSQL transaction error now preserves the last successful `INDEXED` revision and all of its chunks searchable.
   - Pre-embed snapshot (`expectedDocumentId`, `expectedRevision`) is compared atomically inside `db.transaction` under `pg_advisory_xact_lock(hashtext(...))` + `FOR UPDATE` (for both canonical `ingestDocument` and legacy `reindexDocument` paths); stale rebuilds after concurrent content/visibility updates or deletions throw `StaleDocumentRebuildError` (HTTP `409`), while successful retries and replacements atomically replace chunks and advance `revision`.
   - `deleteDocument` acquires the same document advisory lock before deletion.

2. **Bilingual FR/AR Token-Budgeted Multi-Batch Embedding & Validation (`src/server/ai/chunking.ts`, `src/server/ai/embedding-provider.ts`, `src/server/ai/ingestion.ts`, `src/server/ai/vector-store.ts`, `src/app/api/admin/ai/knowledge/route.ts`, `src/app/api/internal/automation/knowledge/ingest/route.ts`)**
   - Updated `estimateTokenCount` to count ASCII characters conservatively (`ceil(ascii / 4)`) and non-ASCII/Arabic UTF-16 code units at `1` token each so Arabic multi-byte text never exceeds OpenAI per-batch budgets.
   - Exported `buildEmbeddingBatches` (`MAX_BATCH_SIZE = 100`, `MAX_INPUT_TOKENS_PER_BATCH = 8_000`) and used token-budgeted dynamic multi-batch calls in both `OpenAIEmbeddingProvider.embed` and `ingestDocument` / `reindexDocument`.
   - Removed the silent `MAX_CHUNKS_PER_DOCUMENT = 200` truncation so all accepted text up to `MAX_ACCEPTED_CONTENT_CHARS = 500_000` is chunked and indexed across batches; added `250`-row slice batching inside `PgVectorStore.upsertChunks`.
   - Added clear pre-write validation (`KnowledgeValidationError` -> HTTP `400`, `StaleDocumentRebuildError` -> HTTP `409`) and `assertPgEmbeddingDimensionMatch` / `getPgEmbeddingColumnDimensions` verifying configured `AI_EMBEDDING_DIMENSIONS` and provider vector length against PostgreSQL's `knowledge_chunk.embedding` `vector(1536)` column before embedding or modifying database rows.

3. **Full Authorized Corpus Ranking & SQL Filters (`src/server/ai/vector-store.ts`, `src/server/ai/retriever.ts`)**
   - Removed the pre-ranking `.limit(100)` `allowedDocs` cap in `retrieveKnowledgeChunks`.
   - Extracted shared `buildKnowledgeAccessConditions` and applied `status = 'INDEXED'`, `visibility`, `organizationId`, `language`, and `courseId` (supporting chunk or document metadata) directly in PostgreSQL across **both** `PgVectorStore.search` and the PostgreSQL `tsvector` FTS query (`INNER JOIN knowledge_document`, projecting `title` and `sourceType` directly in SQL).

4. **Phase 01–03 Invariants Preserved**
   - Preserved all Phase 01–03 family-link verification, revocation, care-relationship, CRM contact ownership (`appointment.student_user_id`), AI persona, and migration (`0061`–`0066`) invariants.

---

## 2. Verification Results

All checks below ran cleanly **after** the final implementation and test edit (commit `cab77469cc1753aa3fa2a17b06006487e0c6faf2`).

### A. Static, Verification, Unit, Security-Test, Audit, Dependency Audit, and Build Checks
- `npm run deps:check` — **PASSED** (`Dependency baseline is consistent.`, exit `0`)
- `npm run verify` — **PASSED** (`Repository verification passed. 69 migrations found.`, exit `0`)
- `npm run check` — **PASSED** (exit `0`):
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors)
  - `npm run test:unit` (`tsx --conditions=react-server --test tests/unit/**/*.test.ts`) — **399 passed, 0 failed, 0 skipped** (includes FR/AR token-budget batching, oversized chunk validation, and dimension mismatch unit tests in `tests/unit/rag-security.test.ts`)
  - `npm run test:security` (`tsx --conditions=react-server --test tests/security/**/*.test.ts`) — **77 passed, 0 failed, 0 skipped**
  - `npm run security:audit` (`tsx scripts/security-audit.ts`) — **PASSED** (`Security audit passed across 834 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`Standalone runtime prepared with public and .next/static assets.`)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` pre-existing `moderate` advisories in `hono` / `@hono/node-server` / `fast-uri` / `ip-address`)

### B. Focused & Full PostgreSQL Integration Suites (`anei_v4_baseline_test`, `0000`–`0067`)
- Migration: `DATABASE_URL="postgres://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run db:migrate` — **PASSED** (all **69** SQL migrations `0000_initial.sql`–`0067_ai_knowledge_revision.sql` applied cleanly).
- Focused RAG suite:
  `TEST_DATABASE_URL="postgres://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgres://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npx tsx --conditions=react-server --test tests/integration/ai-core.test.ts` — **18 passed, 0 failed, 0 skipped** (`32648.63ms`), verifying:
  - Provider failure preservation & retry, simulated DB abort atomic rollback keeping prior revision searchable, and `StaleDocumentRebuildError` (`409`) on concurrent content and visibility updates.
  - Multi-batch FR (>200 chunks indexed without truncation) and AR (>8,000 estimated tokens) ingestion with tail searchability, pre-write `KnowledgeValidationError` (`400`), and configured `AI_EMBEDDING_DIMENSIONS` mismatch rejection against PostgreSQL `vector(1536)`.
  - Exact-match ranking across a `120+`-document corpus with `organizationId`, `visibility`, `language`, and `courseId` filters verified across both `PgVectorStore.search` and PostgreSQL FTS in `retrieveKnowledgeChunks`.
- Full integration suite:
  `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration` — **349 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo** (`125859.18ms`) — covers all Phase 01–04 integration specs.

### C. Migration `0067` Rollback & Reapply Drill (`anei_v4_mig0067_drill`)
- Migrated empty `anei_v4_mig0067_drill` through `0067`, executed `drizzle/rollbacks/0067_ai_knowledge_revision.down.sql`, deleted `0067_ai_knowledge_revision.sql` from `_anei_schema_migrations`, reapplied via `DATABASE_URL=... npm run db:migrate`, verified `knowledge_document.revision` restored (`integer`, `NO`, default `1`), and dropped `anei_v4_mig0067_drill`.

### D. Real-HTTP Playwright E2E Suite (`anei_v4_baseline_test` + ephemeral `anei-phase04-minio`)
- Command: `npx playwright test tests/e2e/family-link-verification.spec.ts --project=chromium --reporter=list` (with isolated standalone server `PORT=3000`, `anei_v4_baseline_test`, and `anei-phase04-minio` on `127.0.0.1:9100`)
- Result: **4 passed, 0 failed, 0 skipped** (`13.9s`).
- Container (`anei-phase04-minio`), disposable DB (`anei_v4_baseline_test`), `test-results/`, and `playwright-report/` cleaned up after verification.

---

## 3. Unverified Checks & Remaining Scope (Stopped Before Phase 05)

- **Checks NOT RUN:**
  - Live remote GitHub Actions runner execution (`.github/workflows/ci.yml` validated structurally and via local `pgvector/pgvector:0.8.6-pg17` & CI script sequence).
  - Live OpenAI `/embeddings` HTTP endpoint calls with real `OPENAI_API_KEY` (batch packing, dimension checks, and response validation tested via `OpenAIEmbeddingProvider` / mock & `TestEmbeddingProvider`; HTTP route error mappings verified by inspection/typecheck and not invoked over HTTP against live OpenAI).
  - Non-family Playwright E2E specs (`public.spec.ts`, `contact-and-escrow-workflow.spec.ts`, `course-authoring-pipeline.spec.ts`), live Flouci/Meta/Cloudflare/SMTP integrations, and `k6` load tests.
- **Note on `npm run test:integration` process exit with `REDIS_URL`:** When an earlier run exported `REDIS_URL=redis://127.0.0.1:6379` globally, 3 integration subprocesses (`automation.test.ts`, `mcp-http.test.ts`, `verification-resend.test.ts`) held open `ioredis` sockets at EOF; running `npm run test:integration` with the repository's standard integration command (`TEST_DATABASE_URL` + `DATABASE_URL` without `REDIS_URL`) completed all `349/349` tests cleanly in `125.9s`.
- **Remaining backlog outside Phase 04 (stopped before Phase 05):** P1 admin analytics runtime DDL cleanup, P1 E2E selector/telemetry hardening, P1 online AVS booking settlement, moderate Hono/transitive advisories, and `LEGACY_UNREVIEWED` expiration policy.
