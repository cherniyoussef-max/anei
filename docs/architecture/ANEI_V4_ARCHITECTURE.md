# ANEI v4 architecture

## System context and trust boundaries

ANEI is a modular monolith. Next.js owns the browser experience and HTTP boundary; Better Auth plus ANEI assurance owns identity; domain services own authorization and business transitions; PostgreSQL owns durable state. Redis is an optional bounded accelerator. The outbox worker is the only asynchronous delivery authority. MCP, the LLM, and RAG are adapters and never business authorities (automations through n8n were removed in round 7).

```mermaid
flowchart TD
  C[Browser / future mobile] --> N[Next.js App Router]
  N --> I[Identity + session assurance]
  I --> D[Domain / application services]
  D --> LMS[LMS]
  D --> CRM[CRM]
  D --> AP[Appointments]
  LMS --> PG[(PostgreSQL)]
  LMS --> CF[Cloudflare Stream]
  LMS --> S3[Private S3 / MinIO]
  N --> CHAT[ANEI Chat]
  CHAT --> RAG[RAG / pgvector]
  CHAT --> TR[Controlled ToolRegistry]
  TR --> D
  MCP[External MCP client] --> GW[MCP gateway]
  GW --> TR
  D --> OB[(Transactional outbox)]
  OB --> W[ANEI worker]
  W --> WA[WhatsApp]
  WD[Automation watchdog] --> AX[(automation_execution / outbox health)]
```

Trust is re-established at every HTTP, MCP, and worker boundary. Browser identifiers select a target only; server-side membership, entitlement, role, persona, and assurance checks grant access. Provider errors and secrets never cross the client boundary.

## Frontend route architecture

- `(site)` owns the public institutional header/footer and public URLs.
- `(auth)` owns the minimal login, registration, recovery, assurance, invitation, and review shell.
- `(learner)` owns the authenticated learner shell and dashboard. It does not render or hydrate public navigation.
- `admin` owns the separate operational console.
- Existing teacher, parent, AVS, specialist, and organization portals remain public-group children pending a dedicated staff-shell milestone; their server-side persona layouts remain authoritative.

Route groups do not alter external localized URLs.

## Authentication and assurance

Better Auth owns primary sessions and OAuth accounts. ANEI assurance is checked server-side before protected application access. Admin authorization bypasses the short cookie cache and re-reads role state. Redirects are locale-scoped and constrained by the safe redirect helper. OTP and recovery state is stored in PostgreSQL; Redis is not authoritative.

## Domain and application architecture

Route handlers validate origin, authentication, bounded input, and rate limits, then call existing services. Services enforce state transitions and use transactions for mutations plus audit/outbox writes. Database constraints are the final invariant layer.

## Course content and storage

- PostgreSQL: course/module/lesson metadata, localized text, enrollment, progress, assessments, and certificate eligibility.
- Cloudflare Stream: private video; ANEI checks entitlement and returns short-lived provider playback authorization. Next.js does not proxy video bytes.
- Private S3/MinIO: documents, resources, lesson assets, and generated certificates; ANEI checks entitlement before signing a short-lived object URL.
- pgvector: rebuildable derived embeddings only. Deleting vectors must not break LMS content.

The current schema has no publish-version model. Live-content mutation risk must be assessed and a minimal `course_version` draft/published design approved before a migration; this milestone does not introduce a speculative CMS.

## RAG and AI

Production retrieval uses `PgVectorRetriever`; the in-memory store is test-only. `PUBLIC` and `PLATFORM` documents are available under authenticated platform policy. `ORGANIZATION` requires an explicit organization context and a current ACTIVE membership checked by the retriever. `PRIVATE` remains disabled because no ownership model exists. Retrieved text is delimited as untrusted data.

The internal chat calls RAG and ToolRegistry directly, never MCP. ToolRegistry remains an allowlist and each tool re-authorizes. The OpenAI-compatible provider uses strict function schemas and returns structured arguments; registry Zod schemas validate again before authorization/execution. The bounded text parser is a compatibility fallback only for providers without structured-call support. Business writes create a confirmation-bound proposal; sensitive operations are not auto-executed. Provider failures return a safe code plus request ID.

## MCP

MCP is an external adapter to the same canonical ToolRegistry, with service/browser authentication, origin validation, scopes, rate limits, and tool allowlists. The former parallel `mcp/registry.ts` has been removed and an import-path guard prevents its return. MCP has no SQL, shell, arbitrary HTTP, role mutation, or workflow-selection authority.

## Outbox and failure boundaries

Business transactions insert a minimal allowlisted outbox event atomically. The worker claims events with leases and `SKIP LOCKED`, applies bounded retries, and records terminal failure. Automations through n8n were removed in round 7; legacy `AUTOMATION_TRIGGER` outbox events close cleanly via the retired handler (`NON_RETRYABLE` / `AUTOMATION_RETIRED`). External side effects are not assumed exactly-once unless the provider supplies idempotency.

## Deployment and runtime

CI and development target Node 22. Next derives tracing and Turbopack roots from `process.cwd()`. PostgreSQL, Redis, Mailpit, and optional MinIO run as local dependencies (automations through n8n were removed in round 7). Production uses managed/private equivalents, TLS termination, secret injection, migrations before app rollout, a separate outbox worker, and health-based startup.

Mandatory failures (database, invalid environment) fail clearly. Redis degradation retains a stricter bounded in-process fallback for OTP, recovery, and MCP service authentication. Provider failures are isolated behind timeouts and safe errors. The worker's ANEI-side watchdog uses configurable DISPATCHED/RUNNING SLAs and moves any stale legacy `automation_execution` rows monotonically to `WORKFLOW_FAILED`, distinguishing operator-retryable unclaimed dispatches from uncertain running outcomes that must never be blindly retried.
