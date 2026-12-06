# Phase 01 — Family Identity, Access, and Revocation Report

## 1. Summary and status

- **Status:** Corrected & Verified (Codex Phase 01 remediation items 1–4 implemented and verified on an isolated local database, standalone Next.js build, and ephemeral isolated MinIO object storage; stopped before Phase 02; live external SMTP, production load, and backup-restore exercises remain `NOT RUN`).
- **Active branch:** `baseline_and_release_readiness` (worktree `/home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness`).
- **Protected & prior reference SHAs (untouched):**
  - `main`: `258c3ad2b0949c41d4c0d993c0273874b8d17d1f`
  - `redesign-v4`: `3fb47774402219d2f667a665938286c81f4ab39e`
  - Phase 00 baseline report commit (`baseline_and_release_readiness`): `867fed478321c3748897762d3d9a97e59fc92f4d` (see [00-baseline/REPORT.md](../00-baseline/REPORT.md))
  - Initial Phase 01 commit (before Codex remediation): `53786f7bd4c5fb7c110cb30c77c3b6e22927230d` (first Phase 01 report commit: `19df21a8c73e6ceaa80a322c918e3e231c7f5187`)
- **Corrected source SHA tested:** `06467cc8f2d7df08d297c464bde90ce7eaf40dce`
- **Report commit:** Committed separately immediately after `06467cc8f2d7df08d297c464bde90ce7eaf40dce` on `baseline_and_release_readiness`.
- **Test environment:**
  - Host: Linux, Node.js `v22.23.2`, PostgreSQL client `psql`, Docker `pgvector/pgvector:0.8.6-pg17` (`127.0.0.1:5432`), ephemeral isolated Docker `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`--tmpfs /data:rw,size=64m` on `127.0.0.1:9100`, bucket `anei-phase01-test`, torn down cleanly after E2E), local Mailpit (`127.0.0.1:1025`/`8025`), Chromium Playwright headless shell.
  - Note on host disk threshold during ephemeral MinIO E2E: host root `/` (`468G`, `3.7G` available, ~`0.8%` free) triggers MinIO's minimum free-drive threshold (`XMinioStorageFull`) on container overlay `/data`, so the ephemeral E2E MinIO instance ran cleanly with `--tmpfs /data:rw,size=64m` and zero interference with shared `anei-minio`.
  - **Isolation:** Full forward migration, rollback (`0062` & `0061`), pre-0061 link preservation check, reapply (`0061` & `0062`), `npm run test:integration`, and Playwright E2E executed strictly against disposable database `anei_v4_baseline_test`, standalone `PORT=3100`, and ephemeral port `9100` (`anei_v4_baseline_test` and `anei-phase01-minio` were both torn down cleanly afterward).

---

## 2. Baseline, Codex findings, and remediation architecture

### 2.1 Blocker traced from Phase 00 (`3fb4777` -> `53786f7`)

1. **Instant unverified existing-account linking (`POST /api/parent/children`):**
   - Previously (`3fb4777`), holding an active `PARENT` persona allowed instant `ACTIVE` linking via `mode: "existing"`, leaked `"STUDENT_NOT_FOUND"`, mutated absent `STUDENT` persona pre-consent, and silently reactivated `"REVOKED"` links.
   - `53786f7` enforced `72h` pending invitations, assurance/impersonation/CSRF/rate-limit checks, `STUDENT` persona grant only upon student approval, non-disclosing `202 PENDING_VERIFICATION`, and permanent retry blocking (`409 LINK_REVOKED`) for revoked links.
2. **Legacy `parent_student_link` preservation & care authorization hardening:**
   - Removed the `requestedByUserId` bypass in `src/server/queries/care-relationships.ts`, upgraded 10 `/api/care/*` routes to `getFreshSession()`, and enforced live `canParentAccessStudent` across care reads, notes, documents, and messaging.

### 2.2 Codex remediation fixes implemented (`53786f7` -> `06467cc`)

1. **Protected document delivery authorized on every fresh fetch (Requirement 1):**
   - **Gap found at `53786f7`:** `getPresignedCareDocumentDownload` returned direct S3 presigned download URLs (`signedDownloadUrl(doc.objectKey)`), which would stay valid until expiry even if the guardian link was revoked immediately afterward.
   - **Fix in `06467cc`:** Extracted `authorizeCareDocumentDownload(userId, documentId)` in [`src/server/services/care-notes-documents.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/care-notes-documents.ts) and added `getPrivateObjectBytes(objectKey)` in [`src/server/storage/index.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/storage/index.ts). `getPresignedCareDocumentDownload` now returns internal application download URL `"/api/care/documents/${document.id}/download?raw=1"` (never a direct S3 presigned URL). [`src/app/api/care/documents/[id]/download/route.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/app/api/care/documents/%5Bid%5D/download/route.ts) re-runs `getFreshSession()` + `authorizeCareDocumentDownload()` on every fresh fetch (both metadata and `?raw=1` byte delivery), streams actual bytes from S3/MinIO or `app-storage`, and sets `Cache-Control: private, no-store, no-cache, must-revalidate` and `X-Content-Type-Options: nosniff`.
   - **Verified end to end:** [`tests/e2e/family-link-verification.spec.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/e2e/family-link-verification.spec.ts) seeds a real `%PDF-1.4` object in isolated MinIO, downloads exact matching bytes through `downloadUrl` (`?raw=1`) before revocation, revokes the parent link, re-fetches the **exact previously issued `downloadUrl`** and verifies immediate HTTP `403`, and verifies a second active guardian still retrieves exact PDF bytes afterward.

2. **Tokenless persisted notification links & matched/unmatched pre-consent state equivalence (Requirement 2):**
   - **Gap found at `53786f7`:** Notification `href` appended `?familyToken=...` (persisting raw bearer tokens in `notifications`), and unmatched emails returned `202` without creating a parent-visible pending request row—exposing whether a target account existed via `GET /api/parent/children` (`nonActiveLinks`), `ParentLinkRequestsPanel`, and `/api/parent/children/invitations/[id]/cancel`.
   - **Fix in `06467cc`:**
     - `notifications.href` now persists tokenless `"/dashboard/profil#family-access"`. [`src/components/student/LearnerFamilyLinksPanel.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/components/student/LearnerFamilyLinksPanel.tsx) removed `useSearchParams` / `familyToken` query transport and anchors at `id="family-access"`, relying exclusively on assured session recipient binding (`intended_approver_user_id === actorUserId` inside `respondToParentLinkInvitation`).
     - Added additive migration [`drizzle/0062_family_link_opaque_requests.sql`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/drizzle/0062_family_link_opaque_requests.sql) and schema update in [`src/server/db/schema.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/db/schema.ts): made `parent_link_invitation.parent_student_link_id`, `student_user_id`, and `intended_approver_user_id` nullable under `parent_link_invitation_target_consistency_check`, added `target_email_hash` (`hashParentLinkTargetEmail` HMAC-SHA256 in [`src/server/security/invitation-crypto.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/security/invitation-crypto.ts)), and enforced uniqueness per pending `(parent_user_id, target_email_hash)`.
     - Updated [`src/server/services/relationships.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/relationships.ts), [`src/server/queries/relationships.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/queries/relationships.ts), and [`src/components/parent/ParentLinkRequestsPanel.tsx`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/components/parent/ParentLinkRequestsPanel.tsx) (`key={item.requestId}`) so matched (including non-eligible target personas) and unmatched emails produce identical `PENDING` rows, HTTP `202` bodies, parent UI states (`ParentNonActiveLinkItem`), and `cancel` behavior prior to consent.

3. **Concurrent request idempotency & write-transaction serialization (Requirement 3):**
   - **Gap found at `53786f7`:** Parallel duplicate requests or overlapping `approve` / `cancel` / `revoke` vs `sendCareMessage` operations could race on stale pre-transaction reads or commit a message concurrently with link revocation.
   - **Fix in `06467cc`:** Exported PostgreSQL advisory lock helpers `acquireFamilyRequestLock(tx, parentUserId, targetEmailHash)` and `acquireFamilyPairLock(tx, parentUserId, studentUserId)` with deterministic lock acquisition ordering (`request` lock before `pair` lock).
     - `requestExistingStudentLink` acquires the request lock (and pair lock when a target user exists) inside a single transaction, returning idempotent `replayed: true` results for concurrent duplicates without duplicate rows.
     - `respondToParentLinkInvitation`, `cancelParentLinkInvitation`, and `revokeParentStudentLink` acquire `acquireFamilyPairLock` (when linked) and re-read authoritative rows inside `db.transaction` before mutating.
     - [`src/server/services/care-messaging.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/src/server/services/care-messaging.ts) (`sendCareMessage`) validates caller participant membership, active `PARENT` / `SPECIALIST` persona, `READ_ONLY`, and `parent_student_link.status = 'ACTIVE'` **inside `db.transaction` under `acquireFamilyPairLock`**, eliminating any revocation vs message-write TOCTOU window.
     - Verified with dedicated parallel/racing tests in [`tests/integration/family-link-lifecycle.test.ts`](file:///home/youssef/.gemini/antigravity/worktrees/anei-platform-production-v3.3.0/baseline_and_release_readiness/tests/integration/family-link-lifecycle.test.ts).

---

## 3. Changes and rationale summary

| Phase 01 Component | Modified / Added Files | Key Design Guarantees |
|---|---|---|
| Migrations & rollback | `drizzle/0061_family_link_invitations.sql`, `drizzle/rollbacks/0061_family_link_invitations.down.sql`, `drizzle/0062_family_link_opaque_requests.sql`, `drizzle/rollbacks/0062_family_link_opaque_requests.down.sql`, `src/server/db/schema.ts` | Additive `link_origin`, `verification_status`, audit timestamps, `parent_link_invitation` table, nullable target columns for opaque non-matching requests, consistency & self/approver CHECK constraints, partial unique indexes. |
| Crypto helpers | `src/server/security/invitation-crypto.ts` | Domain-separated HMAC-SHA256 (`"parent-link:v1:"` & `"parent-link-target:v1:"`). |
| Core link & lock service | `src/server/services/relationships.ts`, `src/modules/relationships/domain/permissions.ts` | `72h` pending consent, uniform matched/unmatched pending persistence, tokenless `#family-access` notifications, `acquireFamilyRequestLock`/`acquireFamilyPairLock`, idempotent duplicates, retry blocking on `REVOKED`. |
| Centralized access & messaging | `src/server/queries/relationships.ts`, `src/server/services/care-messaging.ts`, `src/server/services/care-notes-documents.ts`, `src/server/storage/index.ts`, `src/app/api/care/documents/[id]/download/route.ts` | Live `canParentAccessStudent`, transactional lock in `sendCareMessage`, fresh auth + private `no-store` byte streaming for care documents. |
| UI panels | `src/components/parent/ParentLinkRequestsPanel.tsx`, `src/components/student/LearnerFamilyLinksPanel.tsx`, `src/components/parent/AddChildModal.tsx`, `src/components/parent/UnlinkChildButton.tsx` | Identical pre-consent cards (`requestId`), `#family-access` deep link target, bilingual FR/AR RTL parity. |
| Automated tests | `tests/unit/family-link-invitations.test.ts`, `tests/integration/family-link-lifecycle.test.ts`, `tests/e2e/family-link-verification.spec.ts` | Unit contracts, transactional concurrency suites (`6x` parallel duplicates, `5x` approve/revoke, `5x` revoke/message), and isolated MinIO real-HTTP E2E verification. |

---

## 4. Disposable database migration, rollback, and reapply verification (Requirement 4)

Executed against one disposable PostgreSQL database (`anei_v4_baseline_test` on `127.0.0.1:5432`) following this exact procedure:

```bash
PGURL="postgresql://anei:anei@127.0.0.1:5432"
DB="$PGURL/anei_v4_baseline_test"

# 1. Create clean DB and apply full chain 0000 -> 0062
psql "$PGURL/postgres" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS anei_v4_baseline_test;" -c "CREATE DATABASE anei_v4_baseline_test;"
DATABASE_URL="$DB" npm run db:migrate

# 2. Roll back 0062 then 0061 to return cleanly to pre-0061 baseline
psql "$DB" -v ON_ERROR_STOP=1 -f drizzle/rollbacks/0062_family_link_opaque_requests.down.sql
psql "$DB" -v ON_ERROR_STOP=1 -f drizzle/rollbacks/0061_family_link_invitations.down.sql
psql "$DB" -v ON_ERROR_STOP=1 -c "DELETE FROM _anei_schema_migrations WHERE version IN ('0061_family_link_invitations.sql','0062_family_link_opaque_requests.sql');"

# 3. Seed 5 synthetic pre-0061 links (@famille.anei.local, admin-created, self-created ACTIVE, PENDING, REVOKED),
#    then apply 0061 + 0062 via npm run db:migrate and verify backfill preservation
DATABASE_URL="$DB" npm run db:migrate

# 4. Seed both a matched invitation row and an unmatched opaque invitation row at 0062,
#    then roll back ONLY 0062 and inspect remaining Phase 01 rows
psql "$DB" -v ON_ERROR_STOP=1 -f drizzle/rollbacks/0062_family_link_opaque_requests.down.sql
psql "$DB" -v ON_ERROR_STOP=1 -c "DELETE FROM _anei_schema_migrations WHERE version = '0062_family_link_opaque_requests.sql';"

# 5. Reapply 0062 forward via npm run db:migrate and verify _anei_schema_migrations + schema
DATABASE_URL="$DB" npm run db:migrate
```

### Observed verification outcomes
- **Migration records & checksums (`_anei_schema_migrations`):**
  - `0060_contact_email_outbox.sql`: `d306bbbba64fb6543faef00980bc213e651ec60bee10f699d4b35d818985c367`
  - `0061_family_link_invitations.sql`: `75cbb3c34df755c172660788a1582fcfcf26a0e1a517fd5058ac2970cc7bfefc`
  - `0062_family_link_opaque_requests.sql`: `87e48dbca7e9d18e461841f3d261b2035b157eab7293e91ba79c518d00cc2957`
- **Pre-existing family link preservation across `0061` + `0062` forward migration (`5/5` preserved):**
  - `99000001-link-syn` (`ACTIVE`, `@famille.anei.local`): preserved `ACTIVE`, `link_origin = 'NEW_CHILD'`, `verification_status = 'VERIFIED_NEW_CHILD'`, `verified_at` backfilled.
  - `99000001-link-adm` (`ACTIVE`, admin-created): preserved `ACTIVE`, `link_origin = 'ADMIN'`, `verification_status = 'VERIFIED_BY_ADMIN'`, `verified_at` backfilled.
  - `99000001-link-leg` (`ACTIVE`, legacy self-created non-synthetic): preserved `ACTIVE`, `link_origin = 'EXISTING_ACCOUNT'`, `verification_status = 'LEGACY_UNREVIEWED'`.
  - `99000001-link-pen` (`PENDING`, pre-0061): preserved `PENDING`, `link_origin = 'EXISTING_ACCOUNT'`, `verification_status = 'PENDING_ADMIN_REVIEW'`.
  - `99000001-link-rev` (`REVOKED`): preserved `REVOKED`, `link_origin = 'LEGACY_BACKFILL'`, `verification_status = 'REVOKED'`, `revoked_at` backfilled.
- **What happens to Phase 01 data during rollback:**
  - **Rolling back `0062` (`drizzle/rollbacks/0062_family_link_opaque_requests.down.sql`):** Drops `parent_link_invitation_parent_target_pending_unique`, deletes only unmatched opaque `parent_link_invitation` rows (`WHERE parent_student_link_id IS NULL OR student_user_id IS NULL OR intended_approver_user_id IS NULL`; verified `DELETE 1` while `99000001-inv-matched` stayed intact), drops `target_email_hash`, and restores `NOT NULL` on target columns. All matched invitations and all `parent_student_link` rows remain intact.
  - **Rolling back `0061` (`drizzle/rollbacks/0061_family_link_invitations.down.sql`):** Drops `parent_link_invitation` completely (removing invitation token hashes, masked target strings, and `PENDING`/`DECLINED`/`CANCELLED`/`EXPIRED` invitation records; historical JSON entries in `audit_logs` remain intact) and drops `parent_student_link` Phase 01 metadata columns (`link_origin`, `verification_status`, `verified_at`, `verified_by_user_id`, `revoked_at`, `revoked_by_user_id`), while **preserving all `parent_student_link` rows and their existing `status` (`ACTIVE`, `PENDING`, `REVOKED`)**.
- **Legacy compatibility & required Owner Decision:**
  - Legacy non-`@famille.anei.local` self-created `ACTIVE` links stay `ACTIVE` (`link_origin = 'EXISTING_ACCOUNT', verification_status = 'LEGACY_UNREVIEWED'`) so no existing guardian or child loses access blindly.
  - **Owner decision needed before expanding legacy handling:** choose whether `LEGACY_UNREVIEWED` links remain permanently active unless self-revoked, receive a non-blocking re-confirmation banner with a grace deadline (`VERIFIED_BY_STUDENT`), or undergo an administrative review / time-boxed downgrade workflow in a follow-up phase.

---

## 5. Verification table

| Acceptance Criterion / Gate | Status | Exact Command & Observed Output |
|---|---|---|
| Dependency baseline | **PASS** | `npm run deps:check` -> `Dependency baseline is consistent.` |
| TypeScript typecheck | **PASS** | `npm run typecheck` (`tsc --noEmit`) -> `0` errors. |
| ESLint | **PASS** | `npm run lint` (`eslint .`) -> `0` errors (`4` warnings: `relationships.ts:1` unused `ne`, plus 3 pre-existing warnings in `lesson-media.ts`, `admin-console-redesign.spec.ts`, `admin-sidebar-scroll-and-search.spec.ts`). |
| Unit tests | **PASS** | `npm run test:unit` (within `npm run check`) -> **`392/392` passed, `0` failed, `0` skipped** across `7` suites (`tests/unit/family-link-invitations.test.ts` updated and included). |
| Security tests | **PASS** | `npm run test:security` (within `npm run check`) -> **`75/75` passed, `0` failed, `0` skipped**. |
| Security & route audit | **PASS** | `npm run security:audit` -> `Security audit passed across 833 source files and 189 mutating routes.` |
| Production build & standalone prep | **PASS** | `npm run build` -> Next.js `16.3.8` compiled in `4.9s`, `418/418` static pages, standalone prepared cleanly. |
| Disposable DB migration, rollback & reapply (`0061` & `0062`) | **PASS** | Disposable `anei_v4_baseline_test`: forward (`0000`–`0062`) -> rollback (`0062` -> `0061`) -> seeded 5 pre-0061 links -> `db:migrate` (`0061` + `0062`) preserved all 5 -> seeded matched & unmatched invitations -> `0062.down.sql` deleted only unmatched row (`DELETE 1`) -> reapplied `0062` cleanly. |
| Full integration suite (including concurrency suites) | **PASS** | `TEST_DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" DATABASE_URL="postgresql://anei:anei@127.0.0.1:5432/anei_v4_baseline_test" npm run test:integration` -> **`330/330` passed, `0` failed, `0` skipped** (`125.42s`; includes parallel duplicate x6 matched/unmatched, 5-trial approve/revoke, and 5-trial revoke/message-write suites). |
| Isolated MinIO E2E + real-HTTP revocation & responsive RTL | **PASS** | Standalone `PORT=3100` + `anei_v4_baseline_test` + ephemeral `anei-phase01-minio` (`127.0.0.1:9100`, `--tmpfs /data:rw,size=64m`, bucket `anei-phase01-test`): `npx playwright test tests/e2e/family-link-verification.spec.ts --config=.../pw-isolated.config.mjs` -> **`1/1` passed (`12.1s`)**. Verified exact PDF bytes pre-revocation, immediate `403` from previously issued `downloadUrl` post-revocation, second guardian exact PDF byte continuity, tokenless `/dashboard/profil#family-access` notifications, matched/unmatched parent state equivalence + cancel, and `scrollWidth <= innerWidth` across `375, 768, 1024, 1280, 1440` px in FR & AR (`dir="rtl"`). |
| Live external SMTP / production load / backup-restore drills | **NOT RUN** | Requires authorized staging/production credentials and target infrastructure outside local sandbox (Mailpit and ephemeral Docker MinIO/Postgres used locally). |

---

## 6. Supporting visual artifacts & handoff

- **Latest visual verification captures (inspected directly after `06467cc` fixes):**
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-01/parent_pending_fr_1440.png`
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-01/learner_profil_pending_ar_1440.png`
  - Plus updated Playwright captures (`parent_pending_fr_375.png`, `parent_pending_ar_1440.png`, `learner_profil_pending_fr_1440.png`, `learner_profil_pending_fr_375.png`, `learner_profil_active_fr_1440.png`) in `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-01/`.
- **Handoff for Codex re-review:**
  - Implementation SHA tested: `06467cc8f2d7df08d297c464bde90ce7eaf40dce`
  - Report path: `reports/antigravity/01-family-access/REPORT.md`
  - Stopped before Phase 02.
