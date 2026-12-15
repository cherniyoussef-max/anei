import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { formatDate, formatMillimes, isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { db } from "@/server/db";
import { videoCheckpoint } from "@/server/db/schema";
import {
  getAdminCourseAssessments,
  getAdminCourseCurriculum,
  getAdminCourseEditorBase,
  getAdminCoursePublicationSummary,
  getAdminLessonCoverage,
} from "@/modules/admin/queries/admin-learning";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminLessonForm, AdminModuleForm } from "@/components/admin/AdminOperationsForms";
import { AdminAssessmentBuilder } from "@/components/admin/AdminAssessmentBuilder";
import { AdminCourseEditForm } from "@/components/admin/AdminCourseEditForm";
import { AdminCoursePublicationAction } from "@/components/admin/AdminCoursePublicationAction";
import { AdminDeleteButton } from "@/components/admin/AdminDeleteButton";
import {
  AdminCourseGuidedSteps,
  AdminCourseNextStepBar,
  type GuidedStepItem,
} from "@/components/admin/AdminCourseGuidedSteps";
import {
  AdminCourseModulesStudio,
  AdminCourseOutlineStudio,
} from "@/components/admin/AdminCourseOutlineStudio";
import { hasMissingLessonTranslation } from "@/components/admin/AdminCourseStudioUtils";
import { Icon } from "@/components/ui/Icon";
import "@/components/admin/AdminCourseStudio.css";

export const dynamic = "force-dynamic";

const editorSections = ["information", "programme", "lessons", "evaluation", "publication", "preview"] as const;
type EditorSection = (typeof editorSections)[number];

export default async function CourseEditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !z.string().uuid().safeParse(id).success) notFound();
  await requireAdminPermission(locale, "courses.update");

  const requestedSection = (await searchParams).section;
  const section: EditorSection = editorSections.includes(requestedSection as EditorSection)
    ? (requestedSection as EditorSection)
    : "information";

  const [course, curriculum, assessments, summary, coverage] = await Promise.all([
    getAdminCourseEditorBase(id),
    getAdminCourseCurriculum(id),
    getAdminCourseAssessments(id),
    getAdminCoursePublicationSummary(id),
    section === "lessons" ? getAdminLessonCoverage(id) : Promise.resolve([]),
  ]);
  if (!course) notFound();

  const checkpointCounts = new Map<string, number>();
  if (section === "lessons" && curriculum.lessons.length > 0) {
    const lessonIds = new Set(curriculum.lessons.map((l) => l.id));
    const rows = await db
      .select({ lessonId: videoCheckpoint.lessonId })
      .from(videoCheckpoint);
    for (const row of rows) {
      if (lessonIds.has(row.lessonId)) {
        checkpointCounts.set(row.lessonId, (checkpointCounts.get(row.lessonId) ?? 0) + 1);
      }
    }
  }

  const ar = locale === "ar";
  const base = `/${locale}/admin/courses/editor/${id}`;
  const title = ar ? course.titleAr : course.titleFr;
  const courseOption = [{ id: course.id, title }];

  const labels: Record<EditorSection, string> = {
    information: ar ? "المعلومات" : "Informations",
    programme: ar ? "الوحدات" : "Programme",
    lessons: ar ? "الدروس" : "Leçons",
    evaluation: ar ? "التقييم" : "Évaluation",
    publication: ar ? "النشر" : "Publication",
    preview: ar ? "المعاينة" : "Aperçu",
  };

  const lessonCountsRecord: Record<string, number> = {};
  curriculum.lessons.forEach((lesson) => {
    if (lesson.moduleId) {
      lessonCountsRecord[lesson.moduleId] = (lessonCountsRecord[lesson.moduleId] ?? 0) + 1;
    }
  });

  const moduleOptions = curriculum.modules.map((m) => ({
    id: m.id,
    courseId: m.courseId,
    title: ar ? m.titleAr : m.titleFr,
  }));

  const objectivesReady = Boolean(course.objectives?.fr?.length && course.objectives?.ar?.length);
  const lessonsWithoutVideo = curriculum.lessons.filter(
    (l) => !l.videoUrl && !(l.mediaProvider !== "internal" && l.mediaRef),
  );
  const lessonsWithMissingTranslation = curriculum.lessons.filter(
    (l) => hasMissingLessonTranslation(l).hasMissing,
  );
  const finalAssessment = assessments.find((a) => a.published) ?? assessments[0];
  const finalQuizQuestionCount = finalAssessment?.questions.length ?? 0;

  // Build explicit publication blockers with direct links
  const blockers: Array<{ id: string; severity: "blocker" | "warning"; text: string; href: string; actionLabel: string }> = [];

  if (!objectivesReady) {
    blockers.push({
      id: "objectives",
      severity: "blocker",
      text: ar
        ? "أهداف التعلّم مطلوبة بالفرنسية والعربية قبل النشر."
        : "Les objectifs d’apprentissage doivent être renseignés en français et en arabe.",
      href: `${base}?section=information#objectives`,
      actionLabel: ar ? "إضافة الأهداف" : "Ajouter les objectifs",
    });
  }

  if (summary.lessons === 0) {
    blockers.push({
      id: "no-lessons",
      severity: "blocker",
      text: ar ? "لا توجد دروس في هذه الدورة بعد." : "La formation ne contient encore aucune leçon.",
      href: `${base}?section=lessons`,
      actionLabel: ar ? "إضافة درس" : "Ajouter une leçon",
    });
  }

  lessonsWithoutVideo.forEach((lesson) => {
    const idx = curriculum.lessons.findIndex((l) => l.id === lesson.id) + 1;
    const lessonTitle = ar ? lesson.titleAr : lesson.titleFr;
    blockers.push({
      id: `no-video-${lesson.id}`,
      severity: "warning",
      text: ar
        ? `الدرس ${idx} «${lessonTitle}» لا يحتوي على فيديو.`
        : `La leçon ${idx} « ${lessonTitle} » n’a pas encore de vidéo.`,
      href: `${base}/lessons/${lesson.id}#video`,
      actionLabel: ar ? "إضافة فيديو" : "Ajouter la vidéo",
    });
  });

  lessonsWithMissingTranslation.forEach((lesson) => {
    const idx = curriculum.lessons.findIndex((l) => l.id === lesson.id) + 1;
    const lessonTitle = ar ? lesson.titleAr : lesson.titleFr;
    blockers.push({
      id: `translation-${lesson.id}`,
      severity: "warning",
      text: ar
        ? `الدرس ${idx} «${lessonTitle}» تنقصه ترجمة فرنسية أو عربية.`
        : `La leçon ${idx} « ${lessonTitle} » a une traduction incomplète.`,
      href: `${base}/lessons/${lesson.id}#video`,
      actionLabel: ar ? "إكمال الترجمة" : "Compléter",
    });
  });

  if (!finalAssessment) {
    blockers.push({
      id: "no-quiz",
      severity: "blocker",
      text: ar ? "لم يتم إنشاء التقييم النهائي بعد." : "Aucune évaluation finale n’a été créée.",
      href: `${base}?section=evaluation`,
      actionLabel: ar ? "إنشاء التقييم" : "Créer l’évaluation",
    });
  } else if (finalQuizQuestionCount === 0) {
    blockers.push({
      id: "empty-quiz",
      severity: "blocker",
      text: ar
        ? "التقييم النهائي لا يحتوي على أي سؤال (يتطلب سؤالاً واحداً على الأقل، ويُنصح بـ 3)."
        : "Le quiz final n’a aucune question (minimum 1 requise, 3 recommandées).",
      href: `${base}?section=evaluation`,
      actionLabel: ar ? "إضافة أسئلة" : "Ajouter des questions",
    });
  } else if (finalQuizQuestionCount < 3) {
    blockers.push({
      id: "few-quiz-questions",
      severity: "warning",
      text: ar
        ? `التقييم النهائي يحتوي على ${finalQuizQuestionCount} ${finalQuizQuestionCount === 1 ? "سؤال" : "أسئلة"}، ويُنصح بـ 3 أسئلة على الأقل.`
        : `Le quiz final contient ${finalQuizQuestionCount} question${finalQuizQuestionCount > 1 ? "s" : ""} (3 recommandées).`,
      href: `${base}?section=evaluation`,
      actionLabel: ar ? "إضافة أسئلة" : "Compléter le quiz",
    });
  }

  if (finalAssessment && !finalAssessment.published) {
    blockers.push({
      id: "quiz-unpublished",
      severity: "blocker",
      text: ar ? "التقييم النهائي ما زال مسودة غير منشورة." : "L’évaluation finale n’est pas encore publiée.",
      href: `${base}?section=evaluation`,
      actionLabel: ar ? "نشر التقييم" : "Publier le quiz",
    });
  }

  const hardBlockersCount = blockers.filter((b) => b.severity === "blocker").length;
  const readyToPublish = hardBlockersCount === 0 && summary.finalQuizReady && objectivesReady;

  const steps: GuidedStepItem[] = [
    {
      id: "information",
      label: labels.information,
      status: objectivesReady ? "done" : "missing",
      statusText: objectivesReady ? (ar ? "مكتمل" : "Complet") : ar ? "الأهداف مطلوبة" : "Objectifs requis",
      href: `${base}?section=information`,
    },
    {
      id: "programme",
      label: labels.programme,
      status: summary.modules > 0 ? "done" : "optional",
      statusText:
        summary.modules > 0
          ? `${summary.modules} ${ar ? "وحدات" : summary.modules > 1 ? "modules" : "module"}`
          : ar
          ? "اختياري"
          : "Optionnel",
      href: `${base}?section=programme`,
    },
    {
      id: "lessons",
      label: labels.lessons,
      status:
        summary.lessons > 0 && lessonsWithoutVideo.length === 0 && lessonsWithMissingTranslation.length === 0
          ? "done"
          : "missing",
      statusText:
        summary.lessons === 0
          ? ar
            ? "أضف درساً"
            : "Aucune leçon"
          : lessonsWithoutVideo.length > 0
          ? ar
            ? `${lessonsWithoutVideo.length} بلا فيديو`
            : `${lessonsWithoutVideo.length} sans vidéo`
          : `${summary.lessons} ${ar ? "دروس" : summary.lessons > 1 ? "leçons" : "leçon"}`,
      href: `${base}?section=lessons`,
    },
    {
      id: "evaluation",
      label: labels.evaluation,
      status: summary.finalQuizReady ? "done" : "missing",
      statusText: summary.finalQuizReady
        ? ar
          ? "منشور"
          : "Publié"
        : ar
        ? "يحتاج للإعداد"
        : "À configurer",
      href: `${base}?section=evaluation`,
    },
    {
      id: "publication",
      label: labels.publication,
      status: course.published ? "done" : readyToPublish ? "optional" : "missing",
      statusText: course.published
        ? ar
          ? "منشورة"
          : "Publiée"
        : readyToPublish
        ? ar
          ? "جاهز للنشر"
          : "Prêt à publier"
        : ar
        ? `${hardBlockersCount} عوائق`
        : `${hardBlockersCount} point(s) requis`,
      href: `${base}?section=publication`,
    },
    {
      id: "preview",
      label: labels.preview,
      status: "optional",
      statusText: ar ? "اختياري" : "Contrôle",
      href: `${base}?section=preview`,
    },
  ];

  const currentStepIndex = steps.findIndex((s) => s.id === section);
  const previousStep: GuidedStepItem | undefined =
    currentStepIndex > 0 ? steps[currentStepIndex - 1] : undefined;
  const nextStep: GuidedStepItem | undefined =
    currentStepIndex >= 0 && currentStepIndex < steps.length - 1
      ? steps[currentStepIndex + 1]
      : undefined;

  const publicUrl = `/${locale}/formations/${course.slug}`;

  return (
    <div className="admin-editor-workspace">
      <div className="admin-editor-sticky-header space-y-3">
        <AdminPageHeader
          locale={locale}
          eyebrow={ar ? "استوديو الدورات" : "Éditeur de cours"}
          title={title}
          description={
            ar
              ? `آخر تحديث ${formatDate(course.updatedAt, locale)}`
              : `Dernière mise à jour ${formatDate(course.updatedAt, locale)}`
          }
          actions={
            <div className="admin-editor-actions">
              <span className={`admin-status ${course.published ? "is-success" : "is-neutral"}`}>
                {course.published ? (ar ? "منشورة" : "Publiée") : ar ? "مسودة" : "Brouillon"}
              </span>
              <Link
                className="btn btn-secondary btn-sm min-h-10"
                href={course.published ? publicUrl : `${base}?section=preview`}
                target={course.published ? "_blank" : undefined}
              >
                <Icon name="play" size={16} />
                {ar ? "معاينة" : "Aperçu"}
              </Link>
              {section === "information" ? (
                <button className="btn btn-primary btn-sm min-h-10" type="submit" form="admin-course-information-form">
                  {ar ? "حفظ" : "Enregistrer"}
                </button>
              ) : null}
              <AdminCoursePublicationAction locale={locale} courseId={id} published={course.published} />
              <AdminDeleteButton
                locale={locale}
                endpoint={`/api/admin/courses/${id}`}
                confirmMessage={ar ? "هل تريد حذف هذه الدورة؟" : "Supprimer cette formation ?"}
                label={ar ? "حذف" : "Supprimer"}
              />
            </div>
          }
        />

        <AdminCourseGuidedSteps locale={locale} currentStep={section} steps={steps} />
      </div>

      {section === "information" ? (
        <section className="admin-surface admin-editor-section" aria-labelledby="editor-information-title">
          <header>
            <div>
              <span>{ar ? "الخطوة 1 من 6" : "Étape 1 sur 6"}</span>
              <h2 id="editor-information-title">{labels.information}</h2>
            </div>
            <p>
              {ar
                ? "ابدأ بالعنوان والوصف والأهداف باللغتين؛ يُحفظ التقدم تلقائيًا."
                : "Renseignez le titre, la promesse et les objectifs en FR et AR ; vos modifications sont enregistrées automatiquement."}
            </p>
          </header>
          <AdminCourseEditForm locale={locale} course={course} />
          <AdminCourseNextStepBar locale={locale} nextStep={nextStep} />
        </section>
      ) : null}

      {section === "programme" ? (
        <section className="admin-surface admin-editor-section" aria-labelledby="editor-programme-title">
          <header>
            <div>
              <span>
                {curriculum.modules.length} {ar ? "وحدات" : "modules"}
              </span>
              <h2 id="editor-programme-title">{labels.programme}</h2>
            </div>
            <p>
              {ar
                ? "نظّم الدورة في فصول أو وحدات، واسحبها أو استخدم الأسهم لتغيير الترتيب."
                : "Structurez la formation en chapitres clairs, puis réordonnez-les par glisser-déposer ou au clavier."}
            </p>
          </header>

          <details className="admin-editor-create-panel" open={!curriculum.modules.length}>
            <summary>
              <Icon name="book" size={17} />
              {ar ? "إضافة وحدة جديدة" : "Ajouter un module"}
            </summary>
            <AdminModuleForm locale={locale} courses={courseOption} />
          </details>

          {curriculum.modules.length > 0 ? (
            <AdminCourseModulesStudio
              locale={locale}
              courseId={id}
              initialModules={curriculum.modules}
              lessonCounts={lessonCountsRecord}
            />
          ) : (
            <div className="admin-empty-state">
              <strong>{ar ? "لا توجد وحدات بعد" : "Aucun module pour le moment"}</strong>
              <p>
                {ar
                  ? "الوحدات اختيارية للدورات القصيرة، أو أضف وحدة لتنظيم الدروس."
                  : "Les modules sont optionnels pour un cours court, ou ajoutez-en pour grouper vos leçons."}
              </p>
            </div>
          )}

          <AdminCourseNextStepBar locale={locale} previousStep={previousStep} nextStep={nextStep} />
        </section>
      ) : null}

      {section === "lessons" ? (
        <section className="admin-surface admin-editor-section studio-outline" aria-labelledby="editor-lessons-title">
          <header>
            <div>
              <h2 id="editor-lessons-title">{ar ? "مخطط الدروس" : "Plan des leçons"}</h2>
              <p>
                {ar
                  ? "أنشئ درسًا بالعنوان فقط، أو اسحب عدة فيديوهات معًا. اضغط على أي درس لتحرير الفيديو والبطاقات والاختبار في صفحة واحدة."
                  : "Créez une leçon par son titre ou importez plusieurs vidéos. Ouvrez une leçon pour tout éditer sur une seule page."}
              </p>
            </div>
            <Link className="btn btn-ghost min-h-10" href={`${base}?section=programme`}>
              {ar ? "إدارة الوحدات" : "Gérer les modules"}
            </Link>
          </header>

          <details className="admin-editor-create-panel" open={!curriculum.lessons.length}>
            <summary>
              <Icon name="play" size={17} />
              {ar ? "إضافة درس جديد" : "Ajouter une leçon"}
            </summary>
            <AdminLessonForm
              locale={locale}
              courses={courseOption}
              modules={moduleOptions}
            />
          </details>

          <AdminCourseOutlineStudio
            locale={locale}
            courseId={id}
            initialModules={curriculum.modules}
            initialLessons={curriculum.lessons}
            coverageList={coverage.map((c) => ({
              ...c,
              checkpointCount: checkpointCounts.get(c.id) ?? 0,
            }))}
          />

          {!curriculum.lessons.length ? (
            <p className="small-muted">
              {ar
                ? "أضف أول درس بالعنوان أعلاه أو اسحب ملف فيديو لإنشائه تلقائيًا."
                : "Créez votre première leçon ci-dessus ou glissez des vidéos pour démarrer."}
            </p>
          ) : null}

          <AdminCourseNextStepBar locale={locale} previousStep={previousStep} nextStep={nextStep} />
        </section>
      ) : null}

      {section === "evaluation" ? (
        <section className="admin-surface admin-editor-section" aria-labelledby="editor-evaluation-title">
          <header>
            <div>
              <span>
                {assessments.length} {ar ? "اختبارات" : "quiz"}
              </span>
              <h2 id="editor-evaluation-title">{labels.evaluation}</h2>
            </div>
            <p>
              {ar
                ? "أنشئ الاختبار النهائي وأضف الأسئلة ثم انشره لتفعيل إتمام الدورة."
                : "Créez le quiz final, ajoutez vos questions, puis publiez-le pour valider la formation."}
            </p>
          </header>
          <AdminAssessmentBuilder
            locale={locale}
            courseId={id}
            assessments={assessments.map((item) => ({
              id: item.id,
              titleFr: item.titleFr,
              titleAr: item.titleAr,
              instructionsFr: item.instructionsFr,
              instructionsAr: item.instructionsAr,
              timeLimitSeconds: item.timeLimitSeconds,
              passingScore: item.passingScore,
              maxAttempts: item.maxAttempts,
              published: item.published,
              attemptCount: item.attemptCount,
              questions: item.questions,
            }))}
          />
          <AdminCourseNextStepBar locale={locale} previousStep={previousStep} nextStep={nextStep} />
        </section>
      ) : null}

      {section === "publication" ? (
        <section className="admin-surface admin-editor-section space-y-5" aria-labelledby="editor-publication-title">
          <header>
            <div>
              <span>{ar ? "جاهزية النشر" : "État de préparation"}</span>
              <h2 id="editor-publication-title">{labels.publication}</h2>
            </div>
            <p>
              {ar
                ? "راجع ما ينقص قبل إتاحة الدورة للمتعلمين."
                : "Vérifiez chaque élément ci-dessous avant de rendre la formation publique."}
            </p>
          </header>

          {/* Actionable blockers & readiness banner */}
          <div
            className={`rounded-xl border p-4 space-y-3 ${
              readyToPublish
                ? "border-emerald-200 bg-emerald-50/60"
                : "border-amber-200 bg-amber-50/60"
            }`}
          >
            <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
              {readyToPublish ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-700 flex-none" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-5 w-5 text-amber-700 flex-none" aria-hidden="true" />
              )}
              <span>
                {readyToPublish
                  ? ar
                    ? "الدورة جاهزة للنشر!"
                    : "La formation est prête à être publiée."
                  : ar
                  ? "بعض العناصر تحتاج إلى إكمال قبل النشر"
                  : "Éléments à compléter avant la publication"}
              </span>
            </div>

            {blockers.length > 0 ? (
              <ul className="space-y-2">
                {blockers.map((blocker) => (
                  <li
                    key={blocker.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <span className="flex items-center gap-2 text-slate-800">
                      <span
                        className={`inline-block h-2 w-2 rounded-full flex-none ${
                          blocker.severity === "blocker" ? "bg-red-600" : "bg-amber-600"
                        }`}
                        aria-hidden="true"
                      />
                      {blocker.text}
                    </span>
                    <Link
                      href={blocker.href}
                      className="font-semibold text-blue-700 hover:underline whitespace-nowrap"
                    >
                      {blocker.actionLabel}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <dl className="admin-readiness-list">
            <div>
              <dt>{ar ? "أهداف التعلّم" : "Objectifs d’apprentissage"}</dt>
              <dd className={objectivesReady ? "is-complete" : "is-missing"}>
                <Link href={`${base}?section=information#objectives`} className="admin-row-link">
                  {objectivesReady
                    ? ar
                      ? "موجودة باللغتين"
                      : "Renseignés en FR et AR"
                    : ar
                    ? "إضافة الأهداف"
                    : "Ajouter les objectifs"}
                </Link>
              </dd>
            </div>
            <div>
              <dt>{ar ? "الدروس" : "Leçons"}</dt>
              <dd className={summary.lessons ? "is-complete" : "is-missing"}>
                <Link href={`${base}?section=lessons`} className="admin-row-link">
                  {summary.lessons} {ar ? "دروس" : summary.lessons > 1 ? "leçons" : "leçon"}
                </Link>
              </dd>
            </div>
            <div>
              <dt>{ar ? "التقييم النهائي" : "Évaluation finale"}</dt>
              <dd className={summary.finalQuizReady ? "is-complete" : "is-missing"}>
                <Link className="admin-row-link" href={`${base}?section=evaluation`}>
                  {summary.finalQuizReady
                    ? ar
                      ? `منشور (${finalQuizQuestionCount} أسئلة)`
                      : `Publiée (${finalQuizQuestionCount} question${finalQuizQuestionCount > 1 ? "s" : ""})`
                    : ar
                    ? "إعداد التقييم ونشره"
                    : "Configurer et publier"}
                </Link>
              </dd>
            </div>
            <div>
              <dt>{ar ? "السعر" : "Prix"}</dt>
              <dd>{course.priceMillimes ? formatMillimes(course.priceMillimes, locale) : ar ? "مجانية" : "Gratuite"}</dd>
            </div>
            <div>
              <dt>{ar ? "الحالة" : "Visibilité"}</dt>
              <dd>
                <span className={`admin-status ${course.published ? "is-success" : "is-neutral"}`}>
                  {course.published ? (ar ? "منشورة" : "Publiée") : ar ? "مسودة" : "Brouillon"}
                </span>
              </dd>
            </div>
          </dl>

          <div className="admin-publication-footer">
            <p>
              {course.published
                ? ar
                  ? "الدورة متاحة حالياً في الكتالوج العام."
                  : "La formation est actuellement visible dans le catalogue public."
                : ar
                ? "النشر يجعل الدورة مرئية للمتعلمين في الكتالوج العام."
                : "La publication rend la formation accessible dans le catalogue public."}
            </p>
            <AdminCoursePublicationAction locale={locale} courseId={id} published={course.published} />
          </div>

          <AdminCourseNextStepBar locale={locale} previousStep={previousStep} nextStep={nextStep} />
        </section>
      ) : null}

      {section === "preview" ? (
        <section className="admin-surface admin-editor-section space-y-4" aria-labelledby="editor-preview-title">
          <header>
            <div>
              <span>{ar ? "فحص نهائي" : "Contrôle final"}</span>
              <h2 id="editor-preview-title">{labels.preview}</h2>
            </div>
            <p>
              {ar
                ? "راجع بيانات الدورة المحفوظة باللغتين أو افتح معاينة أي درس."
                : "Vérifiez les informations enregistrées en français et en arabe avant publication."}
            </p>
          </header>
          <p className="text-sm text-slate-700">
            {summary.modules} {ar ? "وحدات" : "modules"} · {summary.lessons} {ar ? "دروس" : "leçons"} ·{" "}
            {course.priceMillimes ? formatMillimes(course.priceMillimes, locale) : ar ? "مجانية" : "Gratuite"}
          </p>
          <div className="grid items-start gap-4 md:grid-cols-2">
            {(["fr", "ar"] as const).map((language) => (
              <article
                key={language}
                lang={language}
                dir={language === "ar" ? "rtl" : "ltr"}
                className="rounded-lg border border-slate-200 p-4 bg-white"
              >
                <p className="text-xs font-semibold text-slate-500">{language === "ar" ? "العربية" : "Français"}</p>
                <h3 className="mt-2 break-words text-lg font-semibold text-slate-900">
                  {language === "ar" ? course.titleAr : course.titleFr}
                </h3>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">
                  {language === "ar" ? course.summaryAr : course.summaryFr}
                </p>
                {course.published ? (
                  <Link className="btn btn-secondary mt-4 min-h-10" href={`/${language}/formations/${course.slug}`} target="_blank">
                    {language === "ar" ? "عرض الصفحة العامة" : "Voir la page publique"}
                  </Link>
                ) : null}
              </article>
            ))}
          </div>

          {curriculum.lessons.length > 0 ? (
            <div className="pt-2 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">
                {ar ? "معاينة الدروس كمتعلّم" : "Prévisualiser une leçon comme apprenant"}
              </h3>
              <div className="flex flex-wrap gap-2">
                {curriculum.lessons.map((l, idx) => (
                  <Link
                    key={l.id}
                    href={`${base}/lessons/${l.id}/preview?stage=video`}
                    className="btn btn-secondary btn-sm min-h-10"
                  >
                    {idx + 1}. {ar ? l.titleAr : l.titleFr}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          <AdminCourseNextStepBar locale={locale} previousStep={previousStep} />
        </section>
      ) : null}
    </div>
  );
}
