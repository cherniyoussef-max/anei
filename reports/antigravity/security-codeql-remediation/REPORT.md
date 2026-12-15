# Security, CodeQL, and CI Remediation Report

## Branch, Base, and Commit Summary

- **Repository / Remote:** `origin` (`github.com:cherniyoussef-max/anei.git`)
- **Starting workspace branch before remediation:** `feat/r2-quiz-course-experience` (`d2862008cc39c868daa39007058db125f96af7c9`)
- **Preserved prior WIP:** 6 dirty files from the prior public-header redesign were saved via `git stash push -u` at `stash@{0}` (`aff284f51f0b93af47f788efb961de9ef60c347c`) and left untouched.
- **Remediation branch:** `fix/security-codeql-findings` (branched from up-to-date `origin/main` `cda1f747433c9870b35d18f2baab28cfcb20686d`)
- **Protected & existing branches kept untouched:**
  - `main`: `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`
  - `origin/main`: `cda1f747433c9870b35d18f2baab28cfcb20686d`
  - `redesign-v4`: `3fb47774402219d2f667a665938286c81f4ab39e`
  - `feat/r2-quiz-course-experience`: `d2862008cc39c868daa39007058db125f96af7c9`
- **Pushed implementation commits on `fix/security-codeql-findings`:**
  1. `475ce1ae1515af26273de603ac7e94f163ae5d9e` — `fix(security): remediate CodeQL URL, DOM, randomness, and sanitization findings` (29 files: app fixes + unit/security/E2E regression tests)
  2. `62925f787bf62d1753d54463bc5ba816ac91cd50` — `fix(ci): resolve failing security/CI checks and patch vulnerable dependencies` (8 files: `.github/workflows/ci.yml`, `.github/workflows/security.yml`, `package.json`, `package-lock.json`, `scripts/dependency-doctor.ts`, removal of `scripts/generate-all-screenshots-and-claude-kit.ts`, credential cleanup in `scripts/test-and-verify-final.ts` & `scripts/verify-all-pipelines-e2e.ts`)

---

## CodeQL Findings & Security Audit Inventory

> **Note on alert enumeration:** `gh` CLI is not installed in this environment and unauthenticated requests to the GitHub Code Scanning Alerts API return HTTP `401`. Each finding below was verified directly against `origin/main` (`cda1f747433c9870b35d18f2baab28cfcb20686d`) source code and the user-provided screenshots, plus a repo-wide sweep for related sinks.

### 1. Incomplete URL Substring Sanitization (Stream Playback & Live Sessions)
- **Root cause:**
  - `src/components/learning/StreamLessonPlayer.tsx` checked iframe/HLS URLs using substring `.includes("cloudflarestream.com") || .includes("videodelivery.net")` and used `postMessage(..., "*")` without checking `event.origin` or `event.source`.
  - `src/lib/live-validation.ts` checked external meeting providers (`meet.google.com`, `zoom.us`, `teams.microsoft.com`, `teams.live.com`, `meet.jit.si`, `8x8.vc`) with substring `.includes(...)`, allowing lookalike hosts such as `https://meet.google.com.attacker.test/room` or userinfo/port tricks.
  - `src/lib/webinar-validation.ts` and `src/lib/webinars.ts` had incomplete URL authority/port validation (`meetingUrl` in `src/lib/webinars.ts` used `.startsWith("https://")` without full strict parsing).
- **Fix & defense-in-depth:**
  - Created shared strict parser/allowlist helpers in `src/lib/security/url-allowlist.ts` (`parseStrictHttpsUrl`, `matchesAllowedDomain`, `sanitizeStreamIframeUrl`, `sanitizeStreamHlsUrl`, `sanitizeDirectVideoUrl`, `sanitizeMediaPreviewUrl`, `sanitizeStreamUploadUrl`, `sanitizeLiveMeetingUrl`) rejecting userinfo credentials, encoded authority dots (`%2e`), non-443 ports, subdomain suffix lookalikes (`allowed.attacker.test`, `attacker-allowed.example`), `javascript:` / `data:` schemes, and traversal segments (`..`, `//`, `\\`).
  - Updated `src/components/learning/StreamLessonPlayer.tsx`, `src/app/api/learning/video/[lessonId]/playback/route.ts`, `src/server/services/lesson-media.ts`, `src/lib/live-validation.ts`, `src/app/api/admin/live/[id]/route.ts`, `src/app/api/learning/live/[id]/join/route.ts`, `src/components/student/StudentLiveRoom.tsx`, `src/lib/webinars.ts`, and `src/lib/webinar-validation.ts` so both client UI and server API routes enforce strict parsing fail-closed.
- **Disposition:** Fixed in `475ce1ae1515af26273de603ac7e94f163ae5d9e`. Remains open on `main` until merged.
- **Evidence:** `tests/security/codeql-remediation.test.ts`, `tests/unit/live-sessions.test.ts`, `tests/unit/webinar-url-validation.test.ts`, `tests/e2e/codeql-security-flows.spec.ts`, `tests/integration/lesson-playback-authorization.test.ts`.

### 2. DOM Text Reinterpreted as HTML (`AdminCloudflareVideoUploader.tsx`)
- **Root cause:**
  - `src/components/admin/AdminCloudflareVideoUploader.tsx` accepted unvalidated `videoUrl`/`thumbnailUrl`, used `.includes("/local-upload")` substring checks on the returned upload target, passed unvalidated `URL.createObjectURL` / preview values to media sinks without cleanup, and set `durationSeconds` without bounds clamping.
- **Fix:**
  - Validated preview and direct media URLs with `sanitizeMediaPreviewUrl` / `sanitizeDirectVideoUrl` and upload endpoints with `sanitizeStreamUploadUrl` (allowing only safe same-origin upload routes or strict allowlisted Cloudflare upload HTTPS origins).
  - Cleaned up object URL lifecycle inside `inspectVideoDuration` and added `clampVideoDurationSeconds` / `syncDurationField` bounds handling.
- **Disposition:** Fixed in `475ce1ae1515af26273de603ac7e94f163ae5d9e`. Remains open on `main` until merged.
- **Evidence:** `tests/security/codeql-remediation.test.ts`, `tests/e2e/codeql-security-flows.spec.ts` (Test 1: blocks `javascript:alert(1)` preview and aborts spoofed `https://upload.videodelivery.net.attacker.test/spoof` upload without network call or dialog).

### 3. Cryptographically Insecure Randomness (`Math.random`)
- **Root cause:**
  - CodeQL screenshot flagged `src/server/services/avs-certification-engine.ts`; inspection of `origin/main` (`cda1f747...`) showed `avs-certification-engine.ts` had already migrated to `crypto.randomBytes(6)`, making that specific file alert stale on `main`.
  - A repository-wide sweep, however, revealed active `Math.random()` uses in server code: `src/app/api/avs/bookings/route.ts` (Jitsi `meetingCode` and `escrowRef`), `src/server/services/referrals.ts`, `src/app/api/establishment/requests/route.ts`, `src/app/api/parent/children/route.ts`, and `src/server/social/provider.ts`.
- **Fix:**
  - Added deterministic DI hooks in `src/server/services/avs-certification-engine.ts` and `src/server/services/referrals.ts` while defaulting to `node:crypto` CSPRNG (`randomBytes`, `randomInt`, `randomUUID`).
  - Replaced `Math.random()` with `node:crypto` CSPRNG across all flagged server routes and services (`src/app/api/avs/bookings/route.ts`, `src/app/api/establishment/requests/route.ts`, `src/app/api/parent/children/route.ts`, `src/server/social/provider.ts`).
- **Disposition:** Fixed in `475ce1ae1515af26273de603ac7e94f163ae5d9e` (stale `avs-certification-engine.ts` alert hardened with DI; active sibling routes fixed). Remains open on `main` until merged.
- **Evidence:** `tests/unit/avs-certification-pipeline.test.ts`, `tests/security/codeql-remediation.test.ts`, `tests/integration/avs-certification-pipeline.test.ts`, `tests/integration/parent-children-flow.test.ts`, `tests/integration/relationships.test.ts`.

### 4. Incomplete String Escaping (Webinars ICS Generation)
- **Root cause:**
  - `src/lib/webinars.ts` did not escape backslash (`\\`) before escaping commas, semicolons, and newlines in RFC 5545 `DESCRIPTION` / `SUMMARY` / `LOCATION` fields, allowing malformed ICS property injection on quotes, semicolons, backslashes, or CRLF/LF.
- **Fix:**
  - Replaced ad-hoc `.replace(...)` with unified `escapeIcsText` in `src/lib/webinars.ts` and enforced strict HTTPS `parseStrictHttpsUrl` validation on `meetingUrl`.
- **Disposition:** Fixed in `475ce1ae1515af26273de603ac7e94f163ae5d9e`. Remains open on `main` until merged.
- **Evidence:** `tests/unit/webinars-workflow.test.ts`, `tests/unit/webinar-url-validation.test.ts`, `tests/integration/webinars-integration.test.ts`.

### 5. Incomplete Multi-Character Sanitization (Care Notes, Care Messaging, VoiceOver Player)
- **Root cause:**
  - `src/server/services/care-notes-documents.ts`, `src/server/services/care-messaging.ts`, and `src/components/learning/InteractiveVoiceOverPlayer.tsx` used single-pass regex `.replace(/<[^>]*>/g, "")`, which fails on nested/reconstructed payloads such as `<scr<script>ipt>` or multi-character tag fragments.
- **Fix:**
  - Created deterministic tag-depth scanner helper `stripHtmlTags` in `src/lib/security/plain-text.ts` (preserving plain text without double-escaping quotes/ampersands/Unicode) and replaced the single-pass regex across all three callers.
- **Disposition:** Fixed in `475ce1ae1515af26273de603ac7e94f163ae5d9e`. Remains open on `main` until merged.
- **Evidence:** `tests/unit/care-notes-documents.test.ts`, `tests/unit/care-messaging.test.ts`, `tests/integration/care-messaging.test.ts`, `tests/integration/care-notes-documents.test.ts`.

---

## Failed GitHub Workflows (`main`) — Root Causes & Fixes

1. **`Security` Workflow (Run [`49385998480`](https://github.com/cherniyoussef-max/anei/actions/runs/49385998480), `main` `cda1f747...`, `failure`)**
   - **Root cause:** Step `npm run security:audit` (`scripts/security-audit.ts`) failed on legacy script `scripts/generate-all-screenshots-and-claude-kit.ts`, which imported `node:child_process` (`execSync`) and contained hardcoded `NEON_CONNECTION` / admin credentials. Additionally, `.github/workflows/security.yml` masked high/critical npm CVEs using `npm audit --audit-level=high || true`. Sibling utility scripts `scripts/test-and-verify-final.ts` and `scripts/verify-all-pipelines-e2e.ts` also contained hardcoded credentials.
   - **Correction (`62925f787bf62d1753d54463bc5ba816ac91cd50`):** Deleted `scripts/generate-all-screenshots-and-claude-kit.ts`, removed hardcoded secrets from `scripts/test-and-verify-final.ts` and `scripts/verify-all-pipelines-e2e.ts` (requiring env vars), removed `|| true` from `npm audit --audit-level=high` in `.github/workflows/security.yml`, and patched vulnerable packages (`next@16.5.0`, `sharp@0.35.6`, `zod@4.6.7`, `better-auth@1.7.30`, `@better-auth/drizzle-adapter@1.7.30`, `@modelcontextprotocol/sdk@1.32.2`, `nodemailer@10.6.3`, and overrides for `qs`, `body-parser`, `cross-spawn`, `source-map-js`) + updated `scripts/dependency-doctor.ts`.

2. **`CI` Workflow (Run `44968056380`, `main` `cda1f747...`, `failure`)**
   - **Root cause:** `.github/workflows/ci.yml` provisioned `postgres:17-alpine` without the `pgvector` extension, causing Step `npm run db:migrate` to fail on `vector` schema migrations. It also suppressed `npm audit --omit=dev --audit-level=high || true`.
   - **Correction (`62925f787bf62d1753d54463bc5ba816ac91cd50`):** Switched `.github/workflows/ci.yml` PostgreSQL service image to `pgvector/pgvector:0.8.6-pg17`, upgraded `actions/checkout` to `@v6`, and removed `|| true` from `npm audit`.

---

## Local Verification & Reproducible Results

All local checks below were executed on the final implementation commit candidate (`62925f787bf62d1753d54463bc5ba816ac91cd50`) after the final code/test edit, using disposable loopback database `anei_security_codeql_test` (`127.0.0.1:5432`) which was dropped immediately after testing (`DROP DATABASE IF EXISTS anei_security_codeql_test;` verified via `psql -c "\l"`).

| Check / Command | Scope | Result |
| :--- | :--- | :--- |
| `git diff --check` | Working tree diff formatting | Exit `0` |
| `npm run deps:check` | Dependency baseline (`scripts/dependency-doctor.ts`) | Passed (`Dependency baseline is consistent.`) |
| `npm audit --audit-level=high` | Full dependency tree | Exit `0` (`0` critical/high; `12` moderate) |
| `npm audit --omit=dev --audit-level=high` | Production dependencies | Exit `0` (`0` critical/high; `5` moderate) |
| `npm run verify` | Repo & migration integrity | Passed (`61 migrations found`) |
| `npm run typecheck` | TypeScript (`tsc --noEmit`) | Exit `0` |
| `npm run lint` | ESLint (`eslint .`) | Exit `0` (`0` errors, `14` pre-existing warnings) |
| `npm run test:unit` | `tests/unit/**/*.test.ts` | `391` passed, `0` failed, `0` skipped |
| `npm run test:security` | `tests/security/**/*.test.ts` | `79` passed, `0` failed, `0` skipped |
| `npm run security:audit` | `scripts/security-audit.ts` | Passed (`805` source files, `185` mutating routes) |
| `npm run build` | Production build + standalone prep | Exit `0` (`402/402` static pages) |

### Integration Suite (`tests/integration/*.test.ts`, 50 files on disposable `anei_security_codeql_test`)
Because several existing integration specs do not close `pg.Pool` (causing default 30s pool-idle exit delays or an open event-loop handle in `automation.test.ts` when run un-bounded), all 50 integration files were run systematically across 5 batches and `--test-force-exit` on the 30 files from slices 10–29 and 40–49:
- **Batch 0 (files `0..9`, no `--test-force-exit`):** `67` passed, `0` failed, `0` skipped (`RC=0`).
- **Batch 30 (files `30..39`, no `--test-force-exit`):** `77` passed, `0` failed, `0` skipped (`RC=0`).
- **Slices `10..29` + `40..49` (`30` files with `--test-force-exit`):** `28` files passed (`143` passing tests), `2` pre-existing `origin/main` failures unrelated to our security edits (`lesson-media-validation.test.ts`: `8` pass / `1` fail expecting `MediaConfigurationError` vs local fallback; `storage-authorization.test.ts`: `9` pass / `8` fail expecting S3 URLs vs local `/api/storage/files/...`) — slice subtotal: `160` passed, `9` failed, `0` skipped.
- **Total across all 50 integration files:** `48/50` files passed, `2` pre-existing `origin/main` file failures (`304` passed, `9` failed, `0` skipped). Note: `automation.test.ts` passed all `21` assertions cleanly before leaving an open `pg.Pool`/Redis handle that required `--test-force-exit`.

### Playwright Browser E2E & Visual Verification (`127.0.0.1:3105`)
Executed `tests/e2e/codeql-security-flows.spec.ts` against an isolated `node .next/standalone/server.js` server (`ANEI_LOCAL_PRODUCTION=1`, `ENABLE_GOOGLE_AUTH=false`, disposable DB `anei_security_codeql_test`):
- **Command:** `npx playwright test tests/e2e/codeql-security-flows.spec.ts --config .../playwright-isolated.config.mjs --reporter=list`
- **Result:** `3 passed (9.3s)` (`0` failed, `0` skipped), zero console/page errors, zero dialogs triggered, `scrollWidth <= innerWidth` verified at `1440px` desktop FR and `375px` mobile AR RTL.
- **Screenshots inspected (under `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/codeql-security/`):**
  - `admin-uploader-fr-desktop.png` (1440px FR): localized upload error alert rendered without network call to attacker domain or XSS execution.
  - `admin-uploader-ar-mobile.png` (375px AR RTL): expanded `<details>` create panel on course editor lessons view; clean RTL layout, pre-existing narrow-width select input clipping noted inside course editor form wrapper (unrelated to uploader security change).
  - `learner-player-blocked-fr-desktop.png` (1440px FR): temporary `cloudflare_stream` lesson rejects spoofed `iframeUrl`/`javascript:` `videoUrl`, renders zero `<iframe>`/`javascript:` tags, falls back safely to `/demo/video.mp4`.
  - `learner-player-normal-ar-mobile.png` (375px AR RTL): normal playback container renders cleanly in RTL mobile layout with zero overflow.
  - `admin-live-fr-desktop.png` & `admin-live-ar-mobile.png`: admin live manager verified at 1440px FR and 375px AR RTL while server `POST /api/admin/live` rejected `https://meet.google.com.attacker.test/room` with HTTP `400`.

---

## Remote Push & GitHub Actions Verification

- **Pushed branch:** `origin/fix/security-codeql-findings` (`62925f787bf62d1753d54463bc5ba816ac91cd50`)
- **GitHub Actions status (`https://api.github.com/repos/cherniyoussef-max/anei/actions/runs?branch=fix/security-codeql-findings`):** `total_count: 0` workflow runs triggered for the branch push because `.github/workflows/ci.yml`, `.github/workflows/security.yml`, and `.github/workflows/codeql.yml` trigger only on `pull_request` or `push` to `main` (and weekly cron for `security.yml`/`codeql.yml`). Opening a Pull Request against `main` will trigger all three workflows.
- **GitHub Check Runs on `62925f787bf62d1753d54463bc5ba816ac91cd50`:** `Vercel Preview Comments` (`152198632125`) — `completed` / `success`.
- **Alerts remaining open on `main`:** CodeQL alerts on `origin/main` (`cda1f747...`) remain open pending PR review and merge of `fix/security-codeql-findings` (no PR merged or alert dismissed manually).

---

## Checks Not Run & Known Limitations

- **Remote GitHub Actions `CI`, `Security`, and `CodeQL` runs on `fix/security-codeql-findings`:** **NOT RUN** automatically on bare branch push (workflow triggers require a PR or merge to `main`, not permitted in this task).
- **Pre-existing unrelated E2E specs (`tests/e2e/public.spec.ts`, `tests/e2e/avs-directory.spec.ts`):** Not re-modified; earlier baseline observation on `:3105` hit pre-existing `origin/main` selector drift (`getByLabel("Mot de passe")` ambiguity) and disabled Google button (`ENABLE_GOOGLE_AUTH=false`).
- **Live external integrations (Meta/WhatsApp delivery, Cloudflare Stream live signing, Flouci live charges, production DB/load):** **NOT RUN** by safety policy.
