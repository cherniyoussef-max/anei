# Phase 09 Report — Provider-Independent R2 Publish, Responsive QA Matrix & Course Verification

- **Branch:** `feat/r2-quiz-course-experience`
- **Accepted Phase 08 Baseline:**
  - Implementation SHA: `11432707f8cf0d06805851ada60f381aa5584796` (`test(integration): isolate full-e2e-runner regression in temporary fixture workspace without .next build`)
  - Report SHA: `88a27f2349cdb17cf46d7b1489b251e0be6270c0` (`docs(reports): record clean-checkout pre-build integration proof and Phase 08 verification`)
- **Prior Feature Branch History Audited (`1143270` → `74ff346`):**
  1. `6c62381` (`feat(learning,storage): add R2 presigned PUT media pipeline and interactive flip revision cards`)
  2. `1bbffc0b3789b115e04389b03a6d2b12e92a1ab9` (`fix(storage): disable AWS SDK flexible CRC32 checksums for R2 presigned PUT`)
  3. `a11c7f6159ae04f889bd2542021eebab6231aac0` (`feat(media,learning): harden R2 video lifecycle, trusted duration, and FR/AR flip recall verification`)
  4. `a8bc50548d77bc553d049d4eb2aa27ddf33ad354` (`docs(reports): record Phase 09 R2 lifecycle, trusted duration, and FR/AR flip recall verification` — superseded)
  5. `fce7a3552627b36b239e2859a809f6862747d1cb` (`fix(media,learning): enforce immutable R2 publish, strict MP4 duration, and staged video replacement`)
  6. `0252d7a34c61020eba0be7f8fb74cc629c9f4f47` (`docs(reports): update Phase 09 report with corrective fixes, exact results, and evidence paths` — superseded)
  7. `06f87da22840ef5e551cb60b062799e9945947d3` (`fix(media): hold per-asset FOR UPDATE lock before R2 final publish and test concurrent completions`)
  8. `9c44891f17f43347f03d3dcd90855842d3139418` (`docs(reports): update Phase 09 report with atomic FOR UPDATE lock fix, MinIO proof, and E2E results` — superseded)
  9. `df08ac5213c50737309ed19bb7f079365f80a486` (`fix(storage,media): enforce finite S3 timeouts and AbortSignal cancellation under FOR UPDATE lock`)
  10. `ed962d5f6af7c1f11d360ec2fd54e90561acf89b` (`docs(reports): update Phase 09 report with finite S3 timeouts and lock-release proof` — superseded)
  11. `0922441e4758674c19f15a35e7ee51fe714daeaf` (`fix(r2): add destination-if-none-match guard and delayed-commit timeout regression`)
  12. `74ff346a797d81e2b753051b065410168672103d` (`docs(reports): record R2 destination-if-none-match guard and delayed-commit timeout verification` — superseded; depended on Cloudflare beta `cf-copy-destination-if-none-match: *`)
- **Current Phase 09 Tested Implementation SHA:** `59449c613ecf90ee3bdfebf12049e22f02c5531e` (`fix(r2,learning): remove beta R2 header via per-attempt publish keys and fix 768px/quiz responsive QA`)
- **Report Commit:** Committed in a dedicated commit on `feat/r2-quiz-course-experience` immediately after `59449c613ecf90ee3bdfebf12049e22f02c5531e` (the `HEAD` commit touching only this report).
- **Phase Boundary:** Stopped before Phase 10 for independent review. Preserved `main` and `redesign-v4` untouched. No deployment was performed.
- **Live Cloudflare R2 / Stream Staging Status:** **NOT RUN** (no live Cloudflare R2/Stream credentials configured in this environment).

---

## 1. Acceptance Gaps Resolved on `59449c6`

### 1.1 Provider-Independent Immutable Publish Keys & Stale-Object Cleanup (Removes Beta `cf-copy-destination-if-none-match: *` Dependency)

- **Why changed:** Authorized Cloudflare R2 staging credentials were not available in this environment, so Cloudflare's beta `cf-copy-destination-if-none-match: *` copy precondition could not be verified on live R2. Rather than depending on unverified beta header behavior (which MinIO does not enforce), `completeR2VideoUpload` no longer sends or relies on `cf-copy-destination-if-none-match: *`.
- **Implemented architecture (`src/server/storage/index.ts`, `src/server/media/cloudflare-stream.ts`):**
  - `copyPrivateObject` uses only standard S3 `CopySourceIfMatch` (source ETag verification), with all beta Cloudflare header middleware removed.
  - Added bounded `listPrivateObjectKeysByPrefix(prefix)` (`ListObjectsV2Command` under `withStorageTimeout("LIST", requestTimeoutMs, ...)` capped at 10 pages / 1000 keys per page).
  - Under the per-asset PostgreSQL `FOR UPDATE` row lock, `completeR2VideoUpload` derives `publishPrefix` from the staging key (`course/YYYY-MM-DD/<uploadUuid>/`) and publishes each attempt to a fresh, unique immutable destination key: `${publishPrefix}pub-${crypto.randomUUID()}.mp4`.
  - Because each publish attempt targets a distinct UUID key, a delayed remote `CopyObject` commit from an aborted/timed-out attempt can **never** overwrite a retry's winning published object key, nor alter `video_assets.playback_hls_url` or `lessons.video_url` committed in PostgreSQL. Learner playback resolves strictly from PostgreSQL's committed `READY` key.
  - Pre-publish validation checks `HEAD` file size and resolves container-trusted MP4 duration via `inspectRemoteMp4DurationSeconds` without client duration fallback; post-copy `HEAD` + `verifyFinalObjectMetadataAndDuration` verify the final object before committing `READY`.
  - **Stale-object cleanup accounted for across three paths:**
    1. *Failed attempt / timeout / DB rollback (`catch`):* best-effort `deletePrivateObject(attemptedFinalKey)` immediately cleans up orphaned failed-attempt objects.
    2. *Post-commit & idempotent-replay sweep (`cleanupStaleAssetPublishObjects`):* deletes `stagingCleanupKey` and lists `publishPrefix` to delete every sibling `key !== winningObjectKey`, cleaning up late-arriving orphaned `pub-*.mp4` objects on retry/replay.
    3. *On-demand / operator sweep (`sweepStaleR2PublishObjects({ assetId })`):* lists `publishPrefix` for any `READY` asset and removes leftover staging or late-committed orphan objects while preserving the committed `READY` key.
- **Deterministic Tests Updated & Verified (`tests/unit/storage-route-contracts.test.ts`, `tests/integration/r2-video-pipeline.test.ts`, `tests/integration/r2-storage-timeouts.test.ts`):**
  - Unit contract verifies zero `cf-copy-destination-if-none-match` references remain in `src/server/storage/index.ts` or `src/server/media/cloudflare-stream.ts`, and verifies per-attempt `pub-*.mp4` keys and cleanup exports.
  - Timeout/delayed-commit regression (`r2-storage-timeouts.test.ts` Case 5) tests two different same-length middle-gap MP4 payloads (`23s` vs `47s`) with `copy_delayed_commit`: Attempt 1 (`23s`) times out and releases `FOR UPDATE`; retry stages & publishes `47s` to a distinct `pub-*.mp4` key (`READY`); releasing Attempt 1's delayed `23s` remote `CopyObject` writes only to Attempt 1's orphaned key (`!= winningKey`), proving winning `47s` object bytes, DB `READY` row, and learner playback agree on `47s`, followed by `sweepStaleR2PublishObjects` removing the late orphan key while preserving the winner.

### 1.2 Learner Course-Room & Final Evaluation FR/AR Responsive QA Matrix (`375, 768, 1024, 1280, 1440px`)

- **Defects found and fixed via Playwright screenshot inspection:**
  1. **`src/app/[locale]/(learner)/apprendre/[slug]/course-room.css` (`@media (max-width: 900px)` & `.course-top-strip`):** At `768px` in both FR and AR/RTL, `.course-top-strip` previously did not wrap cleanly above `640px` and `.course-top-strip-right` used invalid CSS `flex-none: 0`, causing `.course-top-strip-left` course titles to collide with the Focus Mode button. Fixed `.course-top-strip` (`flex-wrap: wrap`), `.course-top-strip-left` (`flex: 1 1 220px; min-width: 0; overflow: hidden`), `.course-top-strip-right` (`flex: 0 1 auto; flex-wrap: wrap`), `.course-syllabus-item-status` (`flex: none`), and stacked `.course-top-strip` cleanly under `@media (max-width: 900px)`.
  2. **`src/components/learning/LessonValidationQuiz.tsx`:** Fixed `h-10` on the mini-quiz submit button (`Valider mes réponses ->`) clipped two-line wrapped button text vertically on `375px`, `768px`, and `1024px` viewports. Replaced with `min-h-11 py-2.5 px-5 whitespace-nowrap` and `flex-wrap` action row.
- **Deterministic Playwright 5-Viewport Matrix Added (`tests/e2e/r2-quiz-course-experience.spec.ts`):**
  - Verifies **FR (`dir="ltr"`) and AR/RTL (`dir="rtl"`)** at **375, 768, 1024, 1280, and 1440px** across both `/${locale}/apprendre/${slug}` and `/${locale}/apprendre/${slug}/quiz/${assessment.id}` (top and scrolled views, `0` skipped on both `chromium` 5-width matrix and `mobile-chromium` `375px` touch profile).
  - Checks zero horizontal overflow (`scrollWidth <= innerWidth`), zero hidden or clipped controls across top navigation, `.course-top-strip` non-overlap, video player + playback toolbar controls, `#lesson-recall` flip cards (keyboard focus + `Enter`/`Space` + `prefers-reduced-motion: reduce`), `#validation-quiz` mini-quiz controls, assessments section, stacked vs side-by-side `.course-syllabus-drawer` layout (`<=900px` vs `>=1024px`), and final evaluation header/timer/navigator/choices/footer controls with keyboard focus and `0` console errors.
  - Updated `tests/e2e/course-authoring-pipeline.spec.ts` video URL regex to accept `course/.../pub-<uuid>.mp4`.

---

## 2. Files Changed vs Accepted Phase 08 Baseline (`11432707..59449c6`, excluding report)

27 files changed (`4482` insertions, `113` deletions):
- `scripts/run-full-e2e.sh`
- `src/app/[locale]/(learner)/apprendre/[slug]/course-room.css`
- `src/app/[locale]/(learner)/apprendre/[slug]/page.tsx`
- `src/app/api/admin/lessons/[id]/route.ts`
- `src/app/api/admin/lessons/route.ts`
- `src/app/api/admin/media/video/[assetId]/complete/route.ts`
- `src/app/api/admin/media/video/[assetId]/status/route.ts`
- `src/app/api/admin/media/video/upload-url/route.ts`
- `src/app/api/admin/storage/presign-upload/route.ts`
- `src/components/admin/AdminCloudflareVideoUploader.tsx`
- `src/components/admin/AdminLessonRow.tsx`
- `src/components/admin/AdminObjectUpload.tsx`
- `src/components/admin/AdminStreamVideoUploader.tsx`
- `src/components/learning/LessonRecall.tsx`
- `src/components/learning/LessonValidationQuiz.tsx`
- `src/proxy.ts`
- `src/server/media/cloudflare-stream.ts`
- `src/server/media/mp4-duration.ts`
- `src/server/services/progress.ts`
- `src/server/storage/index.ts`
- `tests/e2e/course-authoring-pipeline.spec.ts`
- `tests/e2e/r2-quiz-course-experience.spec.ts`
- `tests/integration/r2-storage-timeouts.test.ts`
- `tests/integration/r2-video-pipeline.test.ts`
- `tests/integration/storage-authorization.test.ts`
- `tests/unit/mp4-duration.test.ts`
- `tests/unit/storage-route-contracts.test.ts`

---

## 3. Reproducible Verification Results (All Run Against `59449c6` Tree)

| Check | Exact Command / Environment | Result & Exact Counts |
| --- | --- | --- |
| Diff hygiene | `git diff --check 11432707f8cf0d06805851ada60f381aa5584796` | PASS (exit `0`, clean) |
| Focused R2 Pipeline (Disposable PG + MinIO) | Isolated migrated PG (`anei_p09_focus_*`) + `minio/minio:RELEASE.2025-09-07T16-13-09Z` (`--tmpfs /data:size=128m`, `TEST_S3_ENDPOINT=http://127.0.0.1:19020`): `./node_modules/.bin/tsx --conditions=react-server --test tests/integration/r2-video-pipeline.test.ts` | PASS (`1` passed, `0` failed, `0` skipped, `32178.44ms` total runner) |
| Focused R2 Pipeline + Delayed-Commit Timeouts (Disposable PG + Wire Stub) | Same isolated migrated PG + stalling wire stub: `./node_modules/.bin/tsx --conditions=react-server --test tests/integration/r2-video-pipeline.test.ts tests/integration/r2-storage-timeouts.test.ts` | PASS (`2` passed, `0` failed, `0` skipped, `32733.24ms` total runner) |
| Dependencies | `npm run deps:check` | PASS (`Dependency baseline is consistent.`) |
| Typecheck | `npm run typecheck` | PASS (`tsc --noEmit`, exit `0`) |
| Lint | `npm run lint` | PASS (`0` errors, `4` pre-existing unused-var warnings) |
| Unit & Security | `npm run test` | PASS (`test:unit`: `408` passed across `7` suites, `0` failed, `0` skipped; `test:security`: `77` passed, `0` failed, `0` skipped) |
| Full Integration (Isolated PG) | Isolated migrated PG (`anei_p09_integ_*`) with `DATABASE_URL` + `TEST_DATABASE_URL`: `npm run test:integration` | PASS (`366` passed, `0` failed, `0` skipped, `128828.20ms`) |
| Security Audit | `npm run security:audit` | PASS (`837` source files and `190` mutating routes) |
| Build | `npm run build` | PASS (`418/418` static pages, standalone prepared, exit `0`) |
| Combined Check | `npm run check` | PASS (`typecheck`, `lint` `0` errors / `4` warnings, `test:unit` `408/408`, `test:security` `77/77`, `security:audit`, `build` `418/418`) |
| Full E2E (`chromium` & `mobile-chromium`) | `ANEI_P09_SCREENSHOT_DIR=/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09 ANEI_E2E_JSON_DIR=/tmp/anei-p09-e2e-json npm run test:e2e:full` | **`chromium` PASS** (`passed=104`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=104`, `durationMs=221697`); **`mobile-chromium` PASS** (`passed=104`, `failed=0`, `skipped=0`, `flaky=0`, `didNotRun=0`, `total=104`, `durationMs=204443`) |
| Degraded Reporting E2E | `npm run test:e2e:reporting-degraded` | PASS (`1` passed in `10.1s`, `0` skipped) |
| Live Cloudflare R2 / Stream Staging | — | **NOT RUN** (no authorized Cloudflare R2/Stream staging credentials configured in this environment) |

*(Prior intermediate E2E failure history before the final clean `104/104` run on `59449c6`: initial pre-fix runs hit `course-authoring-pipeline.spec.ts` outdated flat regex, a missing 3rd choice on `SINGLE_CHOICE`, one transient `assessment-experience.spec.ts` submit error leaving `1` serial skip, and one transient `read ECONNRESET` on `family-link-verification.spec.ts`. After updating `course-room.css`, `LessonValidationQuiz.tsx`, and the test fixtures, all `104/104` tests on both `chromium` and `mobile-chromium` and `1/1` degraded reporting passed cleanly with zero skips.)*

---

## 4. Visual Verification Evidence (Desktop, Mobile, and 5-Viewport Matrix)

Captured during the final verified `59449c6` E2E run and inspected with `view_file`:

- **Full-page course-room captures:**
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-fr-chromium.png`
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-ar-rtl-chromium.png`
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-fr-mobile-chromium.png`
  - `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/p09-ar-rtl-mobile-chromium.png`
- **5-Viewport FR & AR/RTL top + scrolled viewport matrix (`375, 768, 1024, 1280, 1440px`):**
  - Directory: `/home/youssef/.gemini/antigravity/brain/e2f6faa8-c960-4d9f-96cc-9797d06c6d34/screenshots/phase-09/matrix/`
  - Course room (`fr` & `ar` across `375`, `768`, `1024`, `1280`, `1440px` `chromium`, plus `375px` `mobile-chromium`): `p09-room-{fr,ar}-{375,768,1024,1280,1440}-{top,scrolled}-{chromium,mobile-chromium}.png` — verified clean `.course-top-strip` stacking at `<=900px` (`768px` and `375px`) with zero focus-toggle overlap, crisp playback controls, reduced-motion flip cards, and non-clipped `"Valider mes réponses ->"` submit button.
  - Final evaluation (`fr` & `ar` across `375`, `768`, `1024`, `1280`, `1440px` `chromium`, plus `375px` `mobile-chromium`): `p09-quiz-{fr,ar}-{375,768,1024,1280,1440}-{top,scrolled}-{chromium,mobile-chromium}.png` — verified timer, question navigator, radio choices, focus indicator, and action footer fit cleanly with zero horizontal overflow or clipping.

---

## 5. Provider & Operational Limits

- **Live Cloudflare R2 / Cloudflare Stream Staging (`NOT RUN`):** Disposable Docker MinIO (`RELEASE.2025-09-07T16-13-09Z`) and in-process stalling S3 stubs verify SigV4 presigned PUT uploads, `CopySourceIfMatch`, `ListObjectsV2` stale sweeps, per-asset `FOR UPDATE` serialization, finite timeouts, and isolated per-attempt `pub-*.mp4` publishing. Neither MinIO nor the wire stub constitutes proof of Cloudflare-proprietary R2 runtime behavior, edge latency, CORS propagation, Cloudflare Stream encoding/webhooks (`ENABLE_CLOUDFLARE_STREAM=true`), or R2 bucket lifecycle policies.
- **Unclaimed / Late Abandoned Objects:** Failed/aborted attempts clean up `attemptedFinalKey` on catch, retries/replays sweep siblings via `listPrivateObjectKeysByPrefix`, and `sweepStaleR2PublishObjects` cleans late commits on demand. An orphaned `staging/` or delayed `CopyObject` key for an asset whose upload is permanently abandoned without retry remains in object storage until removed by `sweepStaleR2PublishObjects` or an R2 bucket lifecycle expiration rule.
- **Aggregate `FOR UPDATE` Lock Window:** Individual `HEAD` / `Range GET` / `LIST` (`5s`) and `CopyObject` (`15s`) calls are bounded with `AbortController`, `maxAttempts: 2`, `connectionTimeout = 3s`, and `socketTimeout = 5s`; total lock hold scales with the bounded sequential operations for that asset (~25–35s worst case for single-hop `moov` inspection plus copy).
