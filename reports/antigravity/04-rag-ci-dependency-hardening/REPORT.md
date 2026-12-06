# Phase 04 — Durable PostgreSQL pgvector RAG, CI Infrastructure, Dependency Remediation, & Outbox/Cron Hardening

- **Branch:** `baseline_and_release_readiness` (`main` untouched at `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`; `redesign-v4` untouched at `3fb47774402219d2f667a665938286c81f4ab39e`)
- **Starting Phase 03 Accepted Implementation SHA:** `31c7a457b706d22c13c17cc5b0738d3349956d36` (Phase 03 report commit: `2397fc9999aaf6801f35f940a1f8f55c16f02a35`)
- **Tested Phase 04 Implementation SHA:** `0a73998b5572fa4184ff76039804e541c4e33a28`
- **Isolated Databases:** Disposable local `postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test` and `anei_v4_mig0066_drill` (on `pgvector/pgvector:0.8.6-pg17`, dropped after verification; shared DB untouched)
- **Isolated Object Storage (E2E):** Ephemeral `minio/minio:RELEASE.2025-09-07T16-13-09Z` `--tmpfs /data:rw,size=64m` on `127.0.0.1:9100` (bucket `anei-phase04-test`, removed on teardown)

---

## 1. Summary of Phase 04 Changes

1. **Durable PostgreSQL `pgvector` AI RAG & Chunking Fixes (`src/server/ai/vector-store.ts`, `src/server/ai/ingestion.ts`, `src/server/ai/chunking.ts`, `src/server/ai/retriever.ts`, `src/app/api/admin/ai/knowledge/route.ts`, `drizzle/0066_ai_knowledge_source_content.sql`, `drizzle/rollbacks/0066_ai_knowledge_source_content.down.sql`, `src/server/db/schema.ts`)**
   - **`PgVectorStore` (`src/server/ai/vector-store.ts`):** Added PostgreSQL-backed `PgVectorStore` implementing `VectorStore` against `knowledge_chunk` joined to `knowledge_document` (`embedding <=> $vec::vector` cosine similarity with `NaN` zero-vector guard), scoped by `documentIds`, `visibility`, `organizationId`, `language`, and `courseId`. Changed `getVectorStore()` default singleton from `InMemoryVectorStore` to `PgVectorStore` and added `resetVectorStore()`.
   - **Chunking termination fix (`src/server/ai/chunking.ts`):** Fixed `chunkText` loop termination when `end >= text.length` (previously `start = Math.max(0, end - overlapChars)` looped up to `maxChunks = 200` duplicate chunks whenever `text.length <= overlapChars` or at document tail).
   - **Transactional ingestion, `getDocumentStatus`, & `reindexDocument` (`src/server/ai/ingestion.ts`, `drizzle/0066_ai_knowledge_source_content.sql`):**
     - Added nullable `source_content` column on `knowledge_document` (`0066` + rollback `0066.down.sql`).
     - `ingestDocument` persists `knowledge_document` (`status = 'INDEXED'`, `visibility` including `TEACHER`, `language`, `source_content`) and replaces `knowledge_chunk` rows atomically inside one PostgreSQL transaction under `pg_advisory_xact_lock(hashtext(...))`, letting DB trigger `trg_knowledge_chunk_tsvector` populate `search_vector`.
     - Fixed `reindexDocument` (which previously passed `content: ""`): re-chunks and re-embeds from `doc.sourceContent` when present, falls back to re-embedding stored `knowledge_chunk` rows for pre-`0066` records without `source_content`, and rejects explicitly if both are empty.
     - Fixed `getDocumentStatus` correlated chunk count query (previously `"knowledge_chunk"."document_id" = "id"` resolved `"id"` to `knowledge_chunk.id`, returning `'0'`).
   - **Hybrid `pgvector` + GIN `tsvector` retrieval (`src/server/ai/retriever.ts`):** Updated `retrieveKnowledgeChunks` to combine HNSW cosine vector search with PostgreSQL `plainto_tsquery('simple', query)` + `ts_rank_cd` over `knowledge_chunk.search_vector` (with bilingual locale preference/fallback) and Reciprocal Rank Fusion (`calculateRRF`).
   - **Admin knowledge route validation (`src/app/api/admin/ai/knowledge/route.ts`):** Validated body with strict Zod schema supporting `PUBLIC | TEACHER | PLATFORM | ORGANIZATION | PRIVATE` and `fr | ar` language while preserving origin, `ai.knowledge.manage`, and rate-limit checks.

2. **CI `pgvector` Service Alignment & Production Dependency Remediation (`.github/workflows/ci.yml`, `package.json`, `package-lock.json`, `scripts/dependency-doctor.ts`)**
   - Updated both `quality` and `e2e` PostgreSQL service containers in `.github/workflows/ci.yml` from `postgres:17-alpine` to `pgvector/pgvector:0.8.6-pg17` (matching extension requirements of `0014_ai_core_rag_tools.sql` and local Docker).
   - Upgraded vulnerable production packages and transitive overrides cleanly (`next` `16.3.8 -> 16.5.0`, `eslint-config-next` `16.3.8 -> 16.5.0`, `better-auth` + `@better-auth/drizzle-adapter` `1.6.25 -> 1.7.29`, `sharp` `0.35.4 -> 0.35.6`, `zod` `4.4.3 -> 4.6.7`, `nodemailer` `10.1.1 -> 10.6.3`, `@modelcontextprotocol/sdk` `1.32.1 -> 1.32.2`, plus `qs`, `body-parser`, `cross-spawn`, and `source-map-js` overrides) and aligned `scripts/dependency-doctor.ts`.
   - Removed `|| true` masking from `npm audit --omit=dev --audit-level=high` in `.github/workflows/ci.yml:81`; `npm audit --omit=dev --audit-level=high` now passes cleanly (`0 critical, 0 high`).

3. **Outbox Test Scoping & `CRON_SECRET` Documentation/Tests (`.env.example`, `tests/integration/automation.test.ts`, `tests/security/cron-contact-email.test.ts`, `tests/integration/outbox-worker.test.ts`)**
   - Scoped `runOutboxCycle` calls in `tests/integration/automation.test.ts` with unique `idempotencyKey` values and cleanup so parallel suites cannot claim foreign events.
   - Documented `CRON_SECRET=` in `.env.example` and added security + integration tests verifying `401` fail-closed rejection when `CRON_SECRET` is unset/mismatched and `200` `CONTACT_EMAIL_SEND` batch recovery when authorized.

4. **Phase 01–03 Invariants Preserved**
   - Preserved `appointment.student_user_id` ownership separation across CRM contact creation, linking/reassignment, unlinking, dashboard, care-team API, learner workspace, and migration `0065` (`31c7a457b706d22c13c17cc5b0738d3349956d36`).

---

## 2. Verification Results

All checks below ran cleanly **after** the final implementation and test edit (commit `0a73998b5572fa4184ff76039804e541c4e33a28`).

### A. Static, Verification, Unit, Security-Test, Audit, Dependency Audit, and Build Checks
- `npm run deps:check` — **PASSED** (`13/13` assertions passed; `Dependency baseline is consistent.`)
- `npm run verify` — **PASSED** (`Repository verification passed. 68 migrations found.`)
- `npm run check`:
  - `npm run typecheck` (`tsc --noEmit`) — **PASSED** (`0` errors)
  - `npm run lint` (`eslint .`) — **PASSED** (`0` errors; `3` pre-existing unused-var warnings outside Phase 04)
  - `npm run test:unit` — **398 passed, 0 failed, 0 skipped** across `7` suites (`8581.45ms`; includes new `chunkText` and `VectorStore` tests in `tests/unit/rag-security.test.ts`)
  - `npm run test:security` — **77 passed, 0 failed, 0 skipped** (`34817.17ms`; includes `tests/security/cron-contact-email.test.ts`)
  - `npm run security:audit` — **PASSED** (`Security audit passed across 833 source files and 189 mutating routes.`)
  - `npm run build` (`ANEI_BUILD_PHASE=1 next build && tsx scripts/prepare-standalone.ts`) — **PASSED** (`Next.js 16.5.0 (Turbopack)`, `418/418` static pages, standalone prepared)
- `npm audit --omit=dev --audit-level=high` — **PASSED** (exit `0`; `0 critical`, `0 high`; `5` remaining `moderate` advisories in `hono` / `@hono/node-server` / `fast-uri` / `ip-address`)

### B. Full Integration Suite (`anei_v4_baseline_test`, `0000`–`0066`)
- Migration: `DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run db:migrate` — **PASSED** (all **68** SQL migrations `0000_initial.sql`–`0066_ai_knowledge_source_content.sql` applied from empty).
- Command:
  `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration`
- Result: **346 passed, 0 failed, 0 skipped** (`133846.63ms`)
  - Covers all pre-existing Phase 01–03 family-link lifecycle, verified-policy, revocation, CRM/ownership, AI persona, and migration (`0061`–`0065`) tests **plus**:
    - `RAG durability`: `ingestDocument` persistence to `knowledge_document` & `knowledge_chunk` (`search_vector` trigger verified), cold `resetVectorStore()` retrieval across `PUBLIC` / `ORGANIZATION` / `TEACHER` (`fr` & `ar`), `reindexDocument` (stored `source_content`, `getDocumentStatus` count check, legacy `source_content = NULL` fallback, missing-content error), and `deleteDocument` cascade (`tests/integration/ai-core.test.ts`).
    - Scoped `runOutboxCycle` execution and cleanup (`tests/integration/automation.test.ts`).
    - Authorized `GET /api/cron/contact-email` batch recovery (`tests/integration/outbox-worker.test.ts`).

### C. Migration `0066` Rollback & Reapply Drill (`anei_v4_mig0066_drill`)
- Migrated empty `anei_v4_mig0066_drill` through `0066`, inserted populated `knowledge_document` row (`drill-doc-1`), executed `drizzle/rollbacks/0066_ai_knowledge_source_content.down.sql`, deleted `0066` ledger row, reapplied via `DATABASE_URL=... npm run db:migrate`, verified row preserved (`status = 'INDEXED'`, `source_content = NULL`), and dropped `anei_v4_mig0066_drill`.

### D. Real-HTTP Playwright E2E Suite (`anei_v4_baseline_test` + ephemeral `anei-phase04-minio`)
- Command:
  `npx playwright test tests/e2e/family-link-verification.spec.ts --project=chromium --reporter=list`
- Result: **4 passed, 0 failed, 0 skipped** (`17.9s`) — confirms all Phase 01–03 family-link, revocation, care-relationship, CRM contact first-association/reassignment, and ownership isolation E2E journeys remain green under Next.js `16.5.0` and Better Auth `1.7.29`.
- All disposable test containers (`anei-phase04-minio`), `anei_v4_baseline_test`, `test-results/`, and `playwright-report/` were torn down cleanly.

---

## 3. Unverified Checks & Remaining Backlog Scope (For Subsequent Phases)

- **Checks NOT RUN in Phase 04:**
  - Live remote GitHub Actions runner execution (`.github/workflows/ci.yml` changes verified structurally against local `pgvector/pgvector:0.8.6-pg17` and local CI commands).
  - Live external provider calls/webhooks (OpenAI/Azure embeddings with live API keys, Flouci live merchant settlement, Cloudflare Stream, Meta WhatsApp Cloud API, production SMTP relay).
  - Non-family E2E specs (`tests/e2e/public.spec.ts`, `tests/e2e/contact-and-escrow-workflow.spec.ts`, `tests/e2e/course-authoring-pipeline.spec.ts`), `k6` load testing (`k6` binary not installed locally), and staging/production backup-restore drills.
- **Remaining baseline backlog outside Phase 04 (stopped before Phase 05):**
  - P1 admin analytics cleanup (`ensureAvsBookingColumns` runtime DDL and caught `0` fallbacks in `admin-analytics.ts`, `0::int` in `admin-operations.ts`).
  - P1 E2E selector/lesson-2 completion fixes & `PUT /api/progress` telemetry hardening.
  - P1 online AVS booking settlement (`PENDING_PAYMENT` / Flouci escrow) and remaining moderate advisories in `hono` / `@hono/node-server` / `fast-uri` / `ip-address`.
  - Owner-gated `LEGACY_UNREVIEWED` link deprecation/expiration policy (`reports/antigravity/02-family-access-policy/REPORT.md` & `03-family-child-data-policy/REPORT.md`).
