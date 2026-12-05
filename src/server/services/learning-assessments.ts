import "server-only";
import crypto from "node:crypto";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db";
import {
  auditLogs,
  certificates,
  courses,
  enrollments,
  learningAnswer,
  learningAssessment,
  learningAttempt,
  learningQuestion,
  learningQuestionOption,
  lessonProgress,
  lessons,
  notifications,
  user,
} from "@/server/db/schema";
import { grantPoints, POINT_VALUES } from "@/server/services/points";
import {
  isLearningQuestionValid,
  type LearningQuestionInput,
} from "@/modules/learning/domain/assessment";
import { checkAndGrantAvsCertification } from "@/server/services/avs-certification-engine";
import { logger } from "@/server/security/logger";

type QuestionInput = LearningQuestionInput;

export function validateQuestionCorrectness(input: QuestionInput) {
  return isLearningQuestionValid(input);
}

type AssessmentSettingsInput = {
  titleFr: string;
  titleAr: string;
  instructionsFr: string;
  instructionsAr: string;
  timeLimitSeconds: number;
  passingScore: number;
  maxAttempts: number;
};

async function getStructuralEditState(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], assessmentId: string) {
  const [assessment] = await tx.select({ id: learningAssessment.id, published: learningAssessment.published })
    .from(learningAssessment).where(eq(learningAssessment.id, assessmentId)).limit(1);
  if (!assessment) return { kind: "not_found" as const };
  if (assessment.published) return { kind: "published" as const };
  const [{ value }] = await tx.select({ value: count() }).from(learningAttempt).where(eq(learningAttempt.assessmentId, assessmentId));
  if (Number(value) > 0) return { kind: "attempts_exist" as const };
  return { kind: "editable" as const };
}

export async function createLearningAssessment(actorUserId: string, input: {
  courseId: string; moduleId?: string | null; titleFr: string; titleAr: string;
  instructionsFr?: string; instructionsAr?: string; timeLimitSeconds: number;
  passingScore: number; maxAttempts: number;
}) {
  return db.transaction(async (tx) => {
    const [course] = await tx.select({ id: courses.id }).from(courses).where(eq(courses.id, input.courseId)).limit(1);
    if (!course) return { kind: "course_not_found" as const };
    const [row] = await tx.insert(learningAssessment).values(input).returning();
    await tx.insert(auditLogs).values({ actorUserId, action: "learning_assessment.create", entityType: "learning_assessment", entityId: row.id, metadata: { courseId: row.courseId } });
    return { kind: "ok" as const, assessment: row };
  });
}

export async function addLearningQuestion(actorUserId: string, assessmentId: string, input: QuestionInput) {
  if (!validateQuestionCorrectness(input)) return { kind: "invalid_correctness" as const };
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${assessmentId}, 0))`);
    const editState = await getStructuralEditState(tx, assessmentId);
    if (editState.kind !== "editable") return editState;
    const { options, ...questionValues } = input;
    const [question] = await tx.insert(learningQuestion).values({ assessmentId, ...questionValues }).returning();
    const insertedOptions = await tx.insert(learningQuestionOption).values(options.map((option) => ({ questionId: question.id, ...option }))).returning();
    await tx.insert(auditLogs).values({ actorUserId, action: "learning_assessment.question.create", entityType: "learning_question", entityId: question.id, metadata: { assessmentId } });
    return { kind: "ok" as const, question: { ...question, options: insertedOptions } };
  });
}

export async function updateLearningAssessment(
  actorUserId: string,
  assessmentId: string,
  input: AssessmentSettingsInput,
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${assessmentId}, 0))`);
    const editState = await getStructuralEditState(tx, assessmentId);
    if (editState.kind !== "editable") return editState;
    const [assessment] = await tx.update(learningAssessment).set({ ...input, updatedAt: new Date() })
      .where(eq(learningAssessment.id, assessmentId)).returning();
    await tx.insert(auditLogs).values({ actorUserId, action: "learning_assessment.update", entityType: "learning_assessment", entityId: assessmentId });
    return { kind: "ok" as const, assessment };
  });
}

export async function updateLearningQuestion(
  actorUserId: string,
  assessmentId: string,
  questionId: string,
  input: QuestionInput,
) {
  if (!validateQuestionCorrectness(input)) return { kind: "invalid_correctness" as const };
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${assessmentId}, 0))`);
    const editState = await getStructuralEditState(tx, assessmentId);
    if (editState.kind !== "editable") return editState;
    const [existing] = await tx.select({ id: learningQuestion.id }).from(learningQuestion)
      .where(and(eq(learningQuestion.id, questionId), eq(learningQuestion.assessmentId, assessmentId))).limit(1);
    if (!existing) return { kind: "not_found" as const };
    const { options, ...questionValues } = input;
    const [question] = await tx.update(learningQuestion).set({ ...questionValues, updatedAt: new Date() })
      .where(eq(learningQuestion.id, questionId)).returning();
    await tx.delete(learningQuestionOption).where(eq(learningQuestionOption.questionId, questionId));
    const insertedOptions = await tx.insert(learningQuestionOption).values(options.map((option) => ({ questionId, ...option }))).returning();
    await tx.insert(auditLogs).values({ actorUserId, action: "learning_assessment.question.update", entityType: "learning_question", entityId: questionId, metadata: { assessmentId } });
    return { kind: "ok" as const, question: { ...question, options: insertedOptions } };
  });
}

export async function deleteLearningQuestion(actorUserId: string, assessmentId: string, questionId: string) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${assessmentId}, 0))`);
    const [question] = await tx.select({ id: learningQuestion.id, assessmentId: learningQuestion.assessmentId }).from(learningQuestion).where(and(eq(learningQuestion.id, questionId), eq(learningQuestion.assessmentId, assessmentId))).limit(1);
    if (!question) return { kind: "not_found" as const };
    const editState = await getStructuralEditState(tx, assessmentId);
    if (editState.kind !== "editable") return editState;
    await tx.delete(learningQuestion).where(eq(learningQuestion.id, questionId));
    await tx.insert(auditLogs).values({ actorUserId, action: "learning_assessment.question.delete", entityType: "learning_question", entityId: questionId, metadata: { assessmentId } });
    return { kind: "ok" as const };
  });
}

export async function deleteLearningAssessment(actorUserId: string, assessmentId: string) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${assessmentId}, 0))`);
    const [assessment] = await tx.select({ id: learningAssessment.id }).from(learningAssessment).where(eq(learningAssessment.id, assessmentId)).limit(1);
    if (!assessment) return { kind: "not_found" as const };
    const [{ value: attemptCount }] = await tx.select({ value: count() }).from(learningAttempt).where(eq(learningAttempt.assessmentId, assessmentId));
    if (attemptCount > 0) {
      await tx.update(learningAssessment).set({ published: false, updatedAt: new Date() }).where(eq(learningAssessment.id, assessmentId));
      await tx.insert(auditLogs).values({ actorUserId, action: "learning_assessment.archive", entityType: "learning_assessment", entityId: assessmentId, metadata: { attemptCount } });
      return { kind: "ok" as const, archived: true };
    }
    await tx.delete(learningAssessment).where(eq(learningAssessment.id, assessmentId));
    await tx.insert(auditLogs).values({ actorUserId, action: "learning_assessment.delete", entityType: "learning_assessment", entityId: assessmentId });
    return { kind: "ok" as const, archived: false };
  });
}

export async function publishLearningAssessment(actorUserId: string, assessmentId: string, published: boolean) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${assessmentId}, 0))`);
    const [assessment] = await tx.select({ id: learningAssessment.id }).from(learningAssessment).where(eq(learningAssessment.id, assessmentId)).limit(1);
    if (!assessment) return { kind: "not_found" as const };
    if (published) {
      const questionRows = await tx.select().from(learningQuestion).where(eq(learningQuestion.assessmentId, assessmentId));
      if (!questionRows.length) return { kind: "empty" as const };
      const optionRows = await tx.select().from(learningQuestionOption).where(inArray(learningQuestionOption.questionId, questionRows.map((row) => row.id)));
      for (const question of questionRows) {
        const options = optionRows.filter((option) => option.questionId === question.id);
        if (!isLearningQuestionValid({ ...question, type: question.type as QuestionInput["type"], options }, { allowLegacySingleChoice: true })) return { kind: "invalid_question" as const };
      }
    }
    await tx.update(learningAssessment).set({ published, updatedAt: new Date() }).where(eq(learningAssessment.id, assessmentId));
    await tx.insert(auditLogs).values({ actorUserId, action: published ? "learning_assessment.publish" : "learning_assessment.unpublish", entityType: "learning_assessment", entityId: assessmentId });
    return { kind: "ok" as const };
  });
}

/** Learner projection deliberately excludes isCorrect and explanations. */
export async function getLearnerAssessment(userId: string, assessmentId: string) {
  const [row] = await db.select({
    assessment: {
      id: learningAssessment.id, courseId: learningAssessment.courseId, titleFr: learningAssessment.titleFr,
      titleAr: learningAssessment.titleAr, instructionsFr: learningAssessment.instructionsFr,
      instructionsAr: learningAssessment.instructionsAr, timeLimitSeconds: learningAssessment.timeLimitSeconds,
      passingScore: learningAssessment.passingScore, maxAttempts: learningAssessment.maxAttempts,
    },
    enrollmentId: enrollments.id,
  }).from(learningAssessment)
    .innerJoin(enrollments, and(eq(enrollments.courseId, learningAssessment.courseId), eq(enrollments.userId, userId), inArray(enrollments.status, ["active", "completed"])))
    .where(and(eq(learningAssessment.id, assessmentId), eq(learningAssessment.published, true)))
    .limit(1);
  if (!row) return null;
  const questions = await db.select({
    id: learningQuestion.id, promptFr: learningQuestion.promptFr, promptAr: learningQuestion.promptAr,
    type: learningQuestion.type, position: learningQuestion.position, points: learningQuestion.points,
  }).from(learningQuestion).where(eq(learningQuestion.assessmentId, assessmentId)).orderBy(asc(learningQuestion.position));
  const options = questions.length ? await db.select({
    id: learningQuestionOption.id, questionId: learningQuestionOption.questionId,
    textFr: learningQuestionOption.textFr, textAr: learningQuestionOption.textAr,
    position: learningQuestionOption.position,
  }).from(learningQuestionOption).where(inArray(learningQuestionOption.questionId, questions.map((question) => question.id))).orderBy(asc(learningQuestionOption.position)) : [];
  const attempts = await db.select({
    id: learningAttempt.id,
    attemptNumber: learningAttempt.attemptNumber,
    status: learningAttempt.status,
    submittedAt: learningAttempt.submittedAt,
    rawPoints: learningAttempt.rawPoints,
    maxPoints: learningAttempt.maxPoints,
    percentage: learningAttempt.percentage,
    passed: learningAttempt.passed,
  }).from(learningAttempt)
    .where(and(eq(learningAttempt.assessmentId, assessmentId), eq(learningAttempt.userId, userId)))
    .orderBy(asc(learningAttempt.attemptNumber));
  return {
    ...row,
    questions: questions.map((question) => ({ ...question, options: options.filter((option) => option.questionId === question.id) })),
    attempts,
  };
}

export async function startLearningAttempt(userId: string, assessmentId: string) {
  return db.transaction(async (tx) => {
    // Serialize attempt creation with publishing and every structural mutation.
    // The per-user lock remains second to preserve one active attempt per learner.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${assessmentId}, 0))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${assessmentId}:${userId}`}, 0))`);
    const [context] = await tx.select({
      assessment: learningAssessment,
      enrollmentId: enrollments.id,
    }).from(learningAssessment)
      .innerJoin(enrollments, and(eq(enrollments.courseId, learningAssessment.courseId), eq(enrollments.userId, userId), inArray(enrollments.status, ["active", "completed"])))
      .where(and(eq(learningAssessment.id, assessmentId), eq(learningAssessment.published, true)))
      .limit(1);
    if (!context) return { kind: "forbidden" as const };
    const [active] = await tx.select().from(learningAttempt).where(and(eq(learningAttempt.assessmentId, assessmentId), eq(learningAttempt.userId, userId), eq(learningAttempt.status, "IN_PROGRESS"))).limit(1);
    if (active && active.expiresAt > new Date()) return { kind: "ok" as const, attempt: active, reused: true };
    if (active) await tx.update(learningAttempt).set({ status: "EXPIRED" }).where(eq(learningAttempt.id, active.id));
    const [aggregate] = await tx.select({ value: count() }).from(learningAttempt).where(and(eq(learningAttempt.assessmentId, assessmentId), eq(learningAttempt.userId, userId)));
    const attemptNumber = Number(aggregate?.value ?? 0) + 1;
    if (attemptNumber > context.assessment.maxAttempts) return { kind: "max_attempts" as const };
    const startedAt = new Date();
    const expiresAt = new Date(startedAt.getTime() + context.assessment.timeLimitSeconds * 1000);
    const [attempt] = await tx.insert(learningAttempt).values({ assessmentId, enrollmentId: context.enrollmentId, userId, attemptNumber, startedAt, expiresAt }).returning();
    return { kind: "ok" as const, attempt, reused: false };
  });
}

export async function submitLearningAttempt(
  userId: string,
  attemptId: string,
  answers: { questionId: string; optionIds: string[] }[],
  submitOpts?: { cheatingDetected?: boolean; reason?: string }
) {
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${attemptId}, 0))`);
    const [attempt] = await tx.select().from(learningAttempt).where(and(eq(learningAttempt.id, attemptId), eq(learningAttempt.userId, userId))).limit(1);
    if (!attempt) return { kind: "forbidden" as const };
    const [enrollment] = await tx.select({ id: enrollments.id }).from(enrollments)
      .where(and(eq(enrollments.id, attempt.enrollmentId), eq(enrollments.userId, userId),
        inArray(enrollments.status, ["active", "completed"])))
      .for("update");
    if (!enrollment) return { kind: "forbidden" as const };
    if (attempt.status === "GRADED" || attempt.status === "SUBMITTED") return { kind: "ok" as const, attempt, idempotent: true };
    if (attempt.status !== "IN_PROGRESS") return { kind: "invalid_state" as const };
    if (attempt.expiresAt.getTime() < Date.now()) {
      await tx.update(learningAttempt).set({ status: "EXPIRED" }).where(eq(learningAttempt.id, attempt.id));
      return { kind: "expired" as const };
    }

    if (submitOpts?.cheatingDetected) {
      const questions = await tx.select().from(learningQuestion).where(eq(learningQuestion.assessmentId, attempt.assessmentId));
      const maxPoints = Math.max(1, questions.reduce((total, q) => total + q.points, 0));
      const submittedAt = new Date();
      const [graded] = await tx
        .update(learningAttempt)
        .set({ status: "GRADED", submittedAt, rawPoints: 0, maxPoints, percentage: 0, passed: false })
        .where(eq(learningAttempt.id, attemptId))
        .returning();

      await tx.insert(auditLogs).values({
        actorUserId: userId,
        action: "learning_assessment.cheating_detected",
        entityType: "learning_attempt",
        entityId: attemptId,
        metadata: { reason: submitOpts.reason || "FOCUS_LOCK_VIOLATION", assessmentId: attempt.assessmentId },
      });

      return {
        kind: "ok" as const,
        attempt: { ...graded, cheatingDetected: true },
        idempotent: false,
        courseCompleted: false,
        certificateCode: null,
      };
    }

    const [assessment] = await tx.select().from(learningAssessment).where(eq(learningAssessment.id, attempt.assessmentId)).limit(1);
    if (!assessment) return { kind: "invalid_state" as const };
    const questions = await tx.select().from(learningQuestion).where(eq(learningQuestion.assessmentId, attempt.assessmentId));
    if (!questions.length || answers.length !== questions.length || new Set(answers.map((answer) => answer.questionId)).size !== answers.length) return { kind: "invalid_answers" as const };
    const questionIds = questions.map((question) => question.id);
    if (answers.some((answer) => !questionIds.includes(answer.questionId) || !answer.optionIds.length || new Set(answer.optionIds).size !== answer.optionIds.length)) return { kind: "invalid_answers" as const };
    const options = await tx.select().from(learningQuestionOption).where(inArray(learningQuestionOption.questionId, questionIds));
    let rawPoints = 0;
    const answerRows = [];
    for (const question of questions) {
      const answer = answers.find((item) => item.questionId === question.id)!;
      const allowed = options.filter((option) => option.questionId === question.id);
      if (answer.optionIds.some((optionId) => !allowed.some((option) => option.id === optionId))) return { kind: "invalid_answers" as const };
      if (question.type !== "MULTIPLE_CHOICE" && answer.optionIds.length !== 1) return { kind: "invalid_answers" as const };
      const selected = [...answer.optionIds].sort();
      const correct = allowed.filter((option) => option.isCorrect).map((option) => option.id).sort();
      const pointsAwarded = selected.length === correct.length && selected.every((id, index) => id === correct[index]) ? question.points : 0;
      rawPoints += pointsAwarded;
      answerRows.push({ attemptId, questionId: question.id, selectedOptionIds: selected, pointsAwarded });
    }
    const maxPoints = questions.reduce((total, question) => total + question.points, 0);
    if (maxPoints <= 0) return { kind: "invalid_state" as const };
    const percentage = Math.round((rawPoints / maxPoints) * 100);
    const submittedAt = new Date();
    await tx.insert(learningAnswer).values(answerRows);
    const passed = percentage >= assessment.passingScore;
    const [graded] = await tx.update(learningAttempt).set({ status: "GRADED", submittedAt, rawPoints, maxPoints, percentage, passed }).where(eq(learningAttempt.id, attemptId)).returning();
    
    let courseCompleted = false;
    let certificateCode: string | null = null;
    if (passed) {
      await grantPoints(tx, { userId, reason: "QUIZ_PASSED", delta: POINT_VALUES.QUIZ_PASSED, referenceType: "learning_attempt", referenceId: attemptId });

      // Check if all lessons of the course have been completed
      const [{ totalLessons }] = await tx
        .select({ totalLessons: sql<number>`count(*)::int` })
        .from(lessons)
        .where(eq(lessons.courseId, assessment.courseId));

      const [{ doneLessons }] = await tx
        .select({ doneLessons: sql<number>`count(*)::int` })
        .from(lessonProgress)
        .innerJoin(lessons, eq(lessonProgress.lessonId, lessons.id))
        .where(and(eq(lessonProgress.enrollmentId, attempt.enrollmentId), eq(lessonProgress.completed, true)));

      if (assessment.moduleId === null && (totalLessons === 0 || doneLessons >= totalLessons)) {
        courseCompleted = true;
        await tx
          .update(enrollments)
          .set({ progressPercent: 100, status: "completed", completedAt: new Date() })
          .where(eq(enrollments.id, attempt.enrollmentId));

        const code = `ANEI-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
        const [insertedCert] = await tx
          .insert(certificates)
          .values({ userId, courseId: assessment.courseId, code })
          .onConflictDoNothing({ target: [certificates.userId, certificates.courseId] })
          .returning({ code: certificates.code });

        if (insertedCert) {
          certificateCode = insertedCert.code;
          await grantPoints(tx, {
            userId,
            reason: "COURSE_COMPLETE",
            delta: POINT_VALUES.COURSE_COMPLETE,
            referenceType: "course",
            referenceId: assessment.courseId,
          });
        } else {
          const [existingCert] = await tx
            .select({ code: certificates.code })
            .from(certificates)
            .where(and(eq(certificates.userId, userId), eq(certificates.courseId, assessment.courseId)))
            .limit(1);
          certificateCode = existingCert?.code ?? null;
        }
      }
    }

    // 1. Fetch learner user details
    const [learnerUser] = await tx
      .select({ name: user.name, email: user.email })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1);

    // 2. Fetch course title
    const [course] = await tx
      .select({ id: courses.id, titleFr: courses.titleFr, titleAr: courses.titleAr })
      .from(courses)
      .where(eq(courses.id, assessment.courseId))
      .limit(1);

    // 3. Dispatch official notification to all platform administrators
    const admins = await tx
      .select({ id: user.id, locale: user.locale })
      .from(user)
      .where(inArray(user.role, ["ADMIN", "SUPER_ADMIN"]));

    const learnerDisplayName = learnerUser?.name?.trim() || learnerUser?.email || "Apprenant";
    const courseTitleFr = course?.titleFr ?? "Formation";
    const courseTitleAr = course?.titleAr ?? "الدورة";
    const assessmentTitleFr = assessment.titleFr;
    const assessmentTitleAr = assessment.titleAr;

    if (admins.length > 0) {
      const notifRows = admins.map((admin) => {
        const isAr = admin.locale === "ar";
        return {
          userId: admin.id,
          type: "QUIZ_RESULT",
          title: isAr ? "نتيجة اختبار جديدة" : "Nouveau résultat de quiz",
          body: isAr
            ? `حصل المتعلم "${learnerDisplayName}" على ${percentage}% (${passed ? "ناجح" : "غير ناجح"}) في اختبار "${assessmentTitleAr}" لدورة "${courseTitleAr}".`
            : `L'apprenant "${learnerDisplayName}" a obtenu ${percentage}% (${passed ? "Réussi" : "Non réussi"}) au quiz "${assessmentTitleFr}" de la formation "${courseTitleFr}".`,
          href: `/${admin.locale || "fr"}/admin/assessments`,
          read: false,
        };
      });
      await tx.insert(notifications).values(notifRows);
    }

    // 4. Record audit log
    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action: "learning_assessment.attempt.submitted",
      entityType: "learning_attempt",
      entityId: graded.id,
      metadata: {
        assessmentId: assessment.id,
        courseId: assessment.courseId,
        score: percentage,
        rawPoints,
        maxPoints,
        passed,
        attemptNumber: graded.attemptNumber,
        learnerEmail: learnerUser?.email,
        courseCompleted,
        certificateCode,
      },
    });

    return {
      kind: "ok" as const,
      attempt: graded,
      idempotent: false,
      courseCompleted,
      certificateCode,
      courseId: assessment.courseId,
    };
  });

  // Zero-Trust LMS-to-AVS certification: automatically grant accredited AVS status if score >= 80%
  if (
    result.kind === "ok" &&
    result.courseCompleted &&
    result.attempt.passed &&
    typeof result.attempt.percentage === "number" &&
    result.attempt.percentage >= 80 &&
    "courseId" in result &&
    typeof result.courseId === "string"
  ) {
    await checkAndGrantAvsCertification(userId, result.courseId, result.attempt.percentage).catch((err) => {
      logger.error("learning_assessments.avs_certification_error", { userId, error: err });
    });
  }

  return result;
}

export async function getAdminAssessmentResults(limit = 50) {
  return db.select({
    attempt: learningAttempt,
    assessment: { id: learningAssessment.id, titleFr: learningAssessment.titleFr, titleAr: learningAssessment.titleAr },
    course: { id: courses.id, titleFr: courses.titleFr, titleAr: courses.titleAr },
    learner: { id: user.id, name: user.name, email: user.email },
  }).from(learningAttempt)
    .innerJoin(learningAssessment, eq(learningAttempt.assessmentId, learningAssessment.id))
    .innerJoin(courses, eq(learningAssessment.courseId, courses.id))
    .innerJoin(user, eq(learningAttempt.userId, user.id))
    .where(eq(learningAttempt.status, "GRADED"))
    .orderBy(desc(learningAttempt.submittedAt)).limit(Math.min(100, Math.max(1, limit)));
}
