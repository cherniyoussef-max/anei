# Current state — ANEI Platform

## Scope
ANEI is a bilingual FR/AR learning and inclusive-education platform implementing a modular monolith: public academy site, LMS with server-authoritative playback telemetry, webinars, protected digital library, AVS & specialist directory/booking workflows, care workspaces, commerce, account security, and role-gated administration.

## Architecture inventory
- **Frontend:** Next.js 16 App Router, React 19 Server Components by default, client components for forms/players/session controls, bilingual FR/AR + RTL layouts, Tailwind/CSS design system.
- **Server:** Next.js Route Handlers enforcing trusted-origin mutation guards, bounded JSON/raw body parsing, Zod validation, Better Auth sessions (`getFreshSession` on admin/care/sensitive paths), and service-layer authorization.
- **Data:** PostgreSQL 17 with `pgvector`; 71 versioned SQL files (`drizzle/0000`–`drizzle/0069`) managed by `scripts/migrate.ts` with advisory locking and SHA-256 checksums; Redis serves ephemeral distributed rate limiting and versioned reporting cache (graceful PostgreSQL fallback when Redis is absent or cache payload is invalid).
- **Auth & Family Access:** email/password, assurance OTP channel verification, conditional Google OAuth, connected-account management, session revocation, and verified parent/student family linking (`VERIFIED` required for new child-data reads and messaging; appointment ownership separated via `student_user_id`).
- **Commerce:** provider-neutral checkout; `mock` is blocked in production (`NODE_ENV=production`), ClicToPay adapter (`src/server/payments/clictopay.ts`) verifies server-to-server (`getOrderStatusExtended.do`) and supports full/partial refunds (`refund.do`), with local simulator (`scripts/fake-clictopay.ts`).
- **Media:** local demo assets in dev; private S3-compatible object storage with short-lived signed download/playback URLs, Cloudflare Stream direct uploads/signed playback, YouTube privacy-enhanced embeds (`youtube-nocookie.com` permitted in CSP `frame-src`), and DB `app_storage_files` fallback where enabled.
- **LMS:** courses -> modules -> lessons, server-derived cumulative playback budget (`watched_budget_ms`), `lesson_progress_events` event-ID deduplication across retries/50-event FIFO batches, distinct `403`/`400`/`503` progress API mapping, practice/final QCM assessments, and unique certificates.
- **i18n/a11y:** French + Arabic document-level `lang`/`dir`, RTL mirroring, skip link, focus-visible styles, accessible recovery banners, and reduced-motion support.
- **Admin:** operational console separated from public/learner shells with RBAC permissions, CRM/WhatsApp/omnichannel operations, bilingual unavailable/partial-outage reporting states (never silent fake zeroes), and audit trails.
- **Deployment:** standalone non-root Next.js build (`.next/standalone`) + outbox worker (`scripts/worker.ts`); external managed PostgreSQL/`pgvector`, Redis, S3-compatible storage, SMTP, and payment services expected in production.

## Feature status
| Area | Status | Notes |
|---|---|---|
| Public site/news/catalog/AVS/library | Working | PostgreSQL-backed search/filter/sort/pagination across FR & AR. |
| Email/password auth & assurance | Working/hardened | Assurance OTP gates sensitive workspaces; password policy enforced server-side. |
| Google OAuth | Conditional/configurable | Feature-flagged; requires `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` & production callbacks. |
| Account & family child-data links | Hardened (Phases 01–03) | Invitation acceptance + OTP/guardian verification required; revoked links fail closed across care & child-data endpoints. |
| Course entitlements & LMS telemetry | Hardened (Phase 06) | Cumulative millisecond playback budget, FIFO batching (`<= 50`), idempotent `eventId` ledger, `503` auto-retry vs `4xx` manual recovery, post-video assessments. |
| Webinars & contact outbox | Hardened (Phase 07 checks) | Scoped outbox polling, `CRON_SECRET`-protected `GET /api/cron/contact-email`, SMTP `451` backoff recovery. |
| ClicToPay & AVS online booking escrow | Integrated (simulator) | Course/resource and AVS/specialist online booking checkout settles via ClicToPay/mock; verified server-side via `getOrderStatusExtended.do`; historical `flouci` rows remain readable in Admin as `"Flouci (ancien)"`. |
| Admin analytics & operations | Hardened (Phase 05) | PostgreSQL aggregation, strict Redis cache validation, explicit bilingual outage UI (`admin-reporting-degraded.spec.ts` isolated from parallel E2E). |
| AI/RAG knowledge retrieval | Hardened (Phase 04) | Transactional `pgvector` chunk storage in PostgreSQL, token-budgeted FR/AR batching, atomic revision swap on reindex, SQL-filtered full-corpus search; production `ENABLE_AI=true` remains disabled pending security hardening sign-off. |
| Tests & dependencies | Active CI baseline | `package-lock.json` committed; `deps:check`, `typecheck`, `lint`, `test` (`unit` + `security`), `security:audit`, PostgreSQL `test:integration`, CycloneDX SBOM, and `pgvector` CI configured. |

## Critical blockers before real production launch
1. Obtain official ClicToPay (SMT) merchant credentials and complete certification/sandbox acceptance tests (plus legal review of practitioner escrow/payouts).
2. Complete acceptance verification against real staging/production vendor sandboxes (Google OAuth, ClicToPay, Cloudflare Stream, Meta WhatsApp, OpenAI, managed SMTP).
3. Provision production managed PostgreSQL (`pgvector`), private Redis, S3-compatible object storage, TLS/CDN/WAF, secret rotation, and scheduled PITR backup/restore verification.
4. Execute load testing (`tests/load/k6-smoke.js`), align/re-baseline remaining legacy v3 Playwright specs in full CI `test:e2e`, and review the 5 pre-existing moderate transitive dependency advisories (`hono`, `@hono/node-server`, `fast-uri`, `@modelcontextprotocol/sdk`, `ip-address`).
5. Complete legal/privacy retention review for financial, medical/care, and certificate records.

## Residual risks / deliberate non-claims
- Client playback telemetry enforces realistic time progression and server completion rules, not DRM.
- CSP, WAF, and rate limits are defense-in-depth; server-side authorization remains authoritative on every endpoint.
- Presigned upload architecture does not include synchronous AV/malware scanning.
- Admin MFA (`ENABLE_ADMIN_MFA`) stays fail-closed until full Better Auth enrollment/recovery flows are delivered.
- `ENABLE_AI=true` in production remains fail-closed until full AI red-team/quotas sign-off is approved.

