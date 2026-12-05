# ANEI content, authoring and learner data

## Runtime and database

ANEI runs as a Next.js modular monolith on Vercel. Public pages, the admin console, the learner workspace and the HTTP handlers share the deployment. Business rules run in server services and queries. Drizzle uses the node-postgres pool in `src/server/db/index.ts` and the schema in `src/server/db/schema.ts`. Redis supports rate limits. PostgreSQL holds the authoritative operational data.

Production uses Neon PostgreSQL in AWS `eu-central-1`. The database is `neondb`. Requests use the pooled connection through `DATABASE_URL`. An unpooled connection is configured for migration and maintenance workloads. The development workspace uses local PostgreSQL and a separate database connection configuration. Vercel stores connection settings as environment variables.

## Users and authorization

Better Auth writes users, provider accounts, sessions and verification records to `user`, `account`, `session` and `verification`. Application identity is extended by `user_profile`, `persona_membership` and role-specific profile tables. Session assurance and server-side permissions gate the admin console and protected mutations. The learner area checks active or completed enrolments. A primary dashboard persona controls navigation and does not replace server authorization.

## News and the public site

- The home page and news index read published rows in `news_posts`, with the featured article first. The public article route resolves a published row by slug.
- Editors use **Admin → Actualités**, backed by `POST /api/admin/news` and `GET/PATCH/DELETE /api/admin/news/:id`. The protected endpoints manage bilingual text, cover, category and publication state. Editorial links use `[label](/same-site/path)` and render as ordinary links in the article. React renders the surrounding article text.
- Catalog creation and course editing no longer publish separate news articles automatically. This prevents draft-like course titles, duplicates and generic certification wording from appearing as editorial news. Withdrawing a course also withdraws its old auto-generated announcement if one exists.

## Courses and library

| Workflow | HTTP entry points | Stored data |
| --- | --- | --- |
| Course create, edit and publish | `POST /api/admin/courses`, `PATCH /api/admin/courses/:id` | `courses` stores bilingual metadata, objectives, pricing, cover references and visibility. A draft can be saved independently. If the request includes a final assessment, the course and its questions are written in one transaction. Publication requires learning objectives in both languages and a published final quiz. |
| Program and lessons | `/api/admin/modules`, `/api/admin/lessons` and item routes | `course_modules` orders the program. `lessons` stores bilingual teaching content, position, media references and preview status. |
| Course removal | `DELETE /api/admin/courses/:id` | Courses with enrollments are archived to preserve access and history. The destructive action requires course deletion permission and sudo confirmation. |
| Library create, edit and remove | `POST /api/admin/resources`, `PATCH/DELETE /api/admin/resources/:id` | `resources` stores the bilingual record and cover/download references. `purchases` records paid entitlements. Removal archives resources with purchase history. |
| Library download | `GET /api/resources/:id/download`, `GET/HEAD /api/storage/files/…` | Existing static public PDFs live in `public/documents`. Application uploads store metadata and the bytes in PostgreSQL. Configured object storage can also issue short-lived download URLs. |

The authoring interface starts new courses and resources as drafts. The course editor can show the saved bilingual title and summary before release. The resource list stays visible while the create form is collapsed. Uploaded private resource documents use the same entitlement rule on both `GET` and `HEAD`. Free documents attached to a published resource remain public.

## Video and learner playback

1. `POST /api/admin/media/video/upload-url` validates the admin permission and creates a tracked `video_assets` row. When Cloudflare Stream is configured, the browser uploads directly to the provider. The database stores the provider UID, processing status, duration and playback references.
2. Without Stream, the browser sends bytes to `POST /api/storage/chunked-upload`. Chunks live temporarily in `app_storage_chunks`. The server checks chunk order, count and expected video size before assembling a file in `app_storage_files`. The final transaction marks the asset ready and updates the associated lesson. A status poll cannot manufacture a ready video.
3. An eligible learner opens the course room. `GET /api/learning/video/:lessonId/playback` checks access before returning playback information. Stored MP4s support byte-range reads. Stream assets use a short-lived signed playback grant and provide quality selection when the manifest offers multiple renditions. MP4 uploads are delivered at their original resolution.
4. `PUT /api/progress` saves watch state to `lesson_progress` and updates enrolment progress. Preview permissions and active or completed enrolments are evaluated on the server.

Vercel production did not expose Cloudflare Stream configuration names in its exported environment inventory. The local upload and playback test covers the PostgreSQL path. The Cloudflare path needs a configured environment and a multi-rendition video before anyone can verify real adaptive quality switching.

## QCM and learning evidence

- The course editor creates and edits evaluations through `/api/admin/learning-assessments` and its question and publication routes. `learning_assessment`, `learning_question` and `learning_question_option` hold the assessment settings, prompts and options. Correct-answer flags stay on the server until the assessment’s review policy permits disclosure.
- `/api/learning/assessments/:id/attempts` handles course evaluation attempts. Server-side scoring writes `learning_attempt` and `learning_answer`. Existing attempts prevent destructive replacement of the final question set.
- Short lesson practice uses `lesson_quiz_questions` and `learner_quiz_attempts` through `/api/learning/quiz-attempt`. In-video checkpoints and their submitted responses have separate tables. These interactions give learners feedback at different moments and do not share the final exam’s grading model.

## Author a complete lesson sequence

1. Open **Administration → Éditeur de cours** and save the bilingual draft. Add the specific learning objectives under **Informations**.
2. Under **Leçons**, add a short video that teaches one skill. Use **Téléverser un fichier**, wait for **Vidéo prête**, and save the lesson.
3. Open **Supports pédagogiques** on that lesson. Import a French or Arabic VTT/SRT file or paste timestamped text. Add a short question with an explanation for both languages. You can add a video timestamp the learner can revisit after answering.
4. Add an optional bilingual recall card with a short answer and a classroom example. Check the video, transcript, cards and practice questions in the private **Aperçu** from the lesson outline. Repeat for each video. For example, teach the difference between observation and interpretation, ask learners to select the factual statement, then show how to choose a classroom adaptation. Use the final assessment to ask learners to apply both skills to a new scenario.
5. In **Évaluation**, add the timed final quiz and publish it. Review the language versions, then publish the course under **Publication**.

The lesson-material endpoint writes transcripts to `lesson_transcripts`, recall cards to `lesson_flashcards` and practice questions to `lesson_quiz_questions`. Learner navigation follows module order. Focus mode keeps playback, transcripts, recall, practice and notes available while hiding the outline and discussion. The learner gets searchable text, timestamp navigation and captions on the native player. Touch and hold while a video is playing to preview it at 1.5×. Releasing or scrolling restores the selected speed. Jumping directly to an exercise leaves the existing watch progress in place.

## Remaining architectural priorities

1. **Move large video binaries to a managed video provider or object storage.** PostgreSQL is useful for a limited internal upload path. Buffer assembly and serving the original file are costly under concurrent large uploads. Use Stream for transcoding, adaptive quality and player analytics.
2. **Add explicit editorial relationships.** A news article currently links to a course or resource through its body. Persist typed references in the schema if editors need automatic checks when a source item changes or is unpublished.
3. **Make media replacement transactional across storage and the lesson database.** The file is persisted before the lesson and asset updates. A failed update can leave an unattached file. A reconciliation job can expire stale chunks, pending assets and unreferenced files.
4. **Give publication a stronger readiness model.** The editor reports modules, lessons, evaluation and cover, but the course-level draft preview shows its metadata. Individual lesson previews already show the saved media and materials. Add a course-wide checklist tied to required curriculum and available media.
5. **Review historical imports.** Catalog records and news drafts can contain historical examples. Review the remaining course catalog with their owners before retiring any course that may have learners. The newsletter route stores subscriptions in `newsletter_subscriptions`. The reviewed code contains no delivery workflow, so the news page does not advertise email delivery.
