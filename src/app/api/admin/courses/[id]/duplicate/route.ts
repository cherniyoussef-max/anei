import { and, eq, max, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminMutationRateLimit, getAdminSessionFor } from "@/server/auth/admin";
import { db } from "@/server/db";
import { auditLogs, courseModules, courses, lessons } from "@/server/db/schema";
import { isTrustedMutation } from "@/server/security/origin";
import { readLimitedJson } from "@/server/security/request-body";

const input = z.object({ kind: z.enum(["modules", "lessons"]), sourceId: z.string().uuid() }).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const session = await getAdminSessionFor("courses.update");
  if (!session) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const rate = await adminMutationRateLimit(session.user.id);
  if (!rate.allowed) return NextResponse.json({ error: "RATE_LIMITED" }, {
    status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) },
  });

  const { id } = await params;
  const parsed = input.safeParse(await readLimitedJson(request).catch(() => null));
  if (!z.string().uuid().safeParse(id).success || !parsed.success) {
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });
  }
  const { kind, sourceId } = parsed.data;
  const result = await db.transaction(async tx => {
    const [course] = await tx.select({ id: courses.id }).from(courses).where(eq(courses.id, id)).for("update");
    if (!course) return { error: "NOT_FOUND" };
    const isModule = kind === "modules";
    const sourceTable = isModule ? courseModules : lessons;
    const [source] = await tx.select({ id: sourceTable.id }).from(sourceTable)
      .where(and(eq(sourceTable.id, sourceId), eq(sourceTable.courseId, id))).for("share");
    if (!source) return { error: "NOT_FOUND" };
    const [{ last }] = await tx.select({ last: max(lessons.position) }).from(lessons).where(eq(lessons.courseId, id));
    const rows = await tx.select({ id: lessons.id }).from(lessons)
      .where(and(eq(lessons.courseId, id), eq(isModule ? lessons.moduleId : lessons.id, sourceId)))
      .orderBy(lessons.position).for("share");
    if ((last ?? 0) + rows.length > 1000) return { error: "POSITION_LIMIT_REACHED" };
    const copyId = crypto.randomUUID();
    if (isModule) {
      const [{ position }] = await tx.select({ position: max(courseModules.position) }).from(courseModules)
        .where(eq(courseModules.courseId, id));
      if ((position ?? 0) >= 1000) return { error: "POSITION_LIMIT_REACHED" };
      await tx.execute(sql`
        insert into course_modules (id, course_id, position, title_fr, title_ar, description_fr, description_ar, created_at)
        select ${copyId}, course_id, ${(position ?? 0) + 1}, left(title_fr, 172) || ' (copie)', left(title_ar, 172) || ' (نسخة)',
          description_fr, description_ar, now() from course_modules where id = ${sourceId} and course_id = ${id}
      `);
    }
    if (rows.length) {
      // One mapping for the entire subtree. Text, checkpoints and learning materials are copied.
      // Uploaded videos and PDFs are not shared between lessons, so storage ownership and cleanup
      // stay one-to-one; public YouTube references hold no stored file and are kept.
      // Learner answers, attempts, reviews and notes are never copied.
      const pairs = rows.map((row, i) =>
        sql`(${row.id}::text, ${isModule ? crypto.randomUUID() : copyId}::text, ${(last ?? 0) + i + 1}::int)`);
      const mapping = sql`with copies(original_id, copy_id, ordinal) as (values ${sql.join(pairs, sql`, `)})`;
      const titleFr = isModule ? sql`title_fr` : sql`left(title_fr, 172) || ' (copie)'`;
      const titleAr = isModule ? sql`title_ar` : sql`left(title_ar, 172) || ' (نسخة)'`;
      const moduleId = isModule ? sql`${copyId}::text` : sql`module_id`;
      await tx.execute(sql`${mapping}
        insert into lessons (id, course_id, module_id, position, title_fr, title_ar, description_fr, description_ar,
          duration_seconds, video_url, document_url, preview, media_provider, media_ref, created_at)
        select copy_id, course_id, ${moduleId}, ordinal, ${titleFr}, ${titleAr}, description_fr, description_ar,
          case when media_provider = 'youtube' then duration_seconds else 0 end,
          null, null, preview,
          case when media_provider = 'youtube' then 'youtube' else 'internal' end,
          case when media_provider = 'youtube' then media_ref else null end,
          now()
        from lessons join copies on original_id = lessons.id where course_id = ${id}
      `);
      for (const [table, fields] of [
        ["lesson_transcripts", "language cues"],
        ["lesson_chapters", "title_fr title_ar start_seconds position"],
        ["lesson_takeaways", "title_fr title_ar summary_fr summary_ar timestamp_seconds position is_draft"],
        ["lesson_flashcards", "concept_fr concept_ar definition_fr definition_ar context_scenario_fr context_scenario_ar position is_draft"],
        ["lesson_quiz_questions", "prompt_fr prompt_ar type options correct_option_ids explanation_fr explanation_ar timestamp_seconds position is_draft"],
        ["lesson_practice_actions", "title_fr title_ar instructions_fr instructions_ar is_draft"],
        ["video_checkpoint", "trigger_seconds kind prompt_fr prompt_ar options correct_option_id position updated_at"],
      ] as const) {
        const columns = sql.join(fields.split(" ").map(name => sql.identifier(name)), sql`, `);
        await tx.execute(sql`${mapping}
          insert into ${sql.identifier(table)} (id, lesson_id, created_at, ${columns})
          select gen_random_uuid()::text, copy_id, now(), ${columns}
          from ${sql.identifier(table)} join copies on original_id = lesson_id
        `);
      }
    }
    const entityType = isModule ? "course_module" : "lesson";
    await tx.insert(auditLogs).values({ actorUserId: session.user.id, action: `${entityType}.duplicate`,
      entityType, entityId: copyId, metadata: { courseId: id, sourceId, lessonCount: rows.length } });
    return { id: copyId };
  });
  return NextResponse.json(result, { status: "error" in result ? result.error === "NOT_FOUND" ? 404 : 409 : 201 });
}
