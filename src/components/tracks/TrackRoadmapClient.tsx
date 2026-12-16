"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  Compass,
  FileCheck2,
  Lock,
  PlayCircle,
  Send,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import { selectArabicNounForm } from "@/lib/arabic-locale";
import { TRACK_MILESTONES, type TrackProgressResult } from "@/server/tracks/progress";
import type { Locale } from "@/types";

type SerializedAttempt = {
  id: string;
  attemptNumber: number;
  status: string;
  score: number | null;
  passed: boolean | null;
  startedAt: string;
  expiresAt: string;
  finishedAt: string | null;
};

type SerializedPracticalHours = {
  id: string;
  workDate: string;
  hours: number;
  place: string;
  supervisorName: string;
  supervisorEmail: string | null;
  establishmentId: string | null;
  establishmentName: string | null;
  description: string;
  status: "SUBMITTED" | "CONFIRMED" | "REJECTED";
  confirmedVia: "ESTABLISHMENT_MANAGER" | "FREE_EMAIL" | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
};

type SerializedProgress = Omit<TrackProgressResult, "examCooldownEndsAt" | "nextStep"> & {
  examCooldownEndsAt: string | null;
  nextStep:
    | Exclude<TrackProgressResult["nextStep"], { kind: "TAKE_TRACK_EXAM" }>
    | {
        kind: "TAKE_TRACK_EXAM";
        assessmentId: string | null;
        minScore: number;
        attemptsUsed: number;
        maxAttempts: number;
        cooldownEndsAt: string | null;
        maxAttemptsReached: boolean;
      };
};

export type TrackRoadmapClientProps = {
  locale: Locale;
  isPreviewReadOnly: boolean;
  track: {
    id: string;
    slug: string;
    field: "AVS" | "SPECIALIST";
    specialistCategory: string | null;
    titleFr: string;
    titleAr: string;
    summaryFr: string;
    summaryAr: string;
    optionalCoursesRequiredCount: number;
    practicalHoursRequired: number;
    status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  };
  enrolled: boolean;
  enrollmentStatus: "ACTIVE" | "COMPLETED" | "LEFT" | null;
  completedAt: string | null;
  exam: {
    id: string;
    titleFr: string;
    titleAr: string;
    minScore: number;
    maxAttempts: number;
    cooldownHours: number;
    timeLimitSeconds: number;
    assessmentPublished: boolean;
  } | null;
  examAttempts: SerializedAttempt[];
  practicalHours: SerializedPracticalHours[];
  establishments: Array<{ id: string; name: string }>;
  progress: SerializedProgress;
};

function formatHours(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}

function getNextStepCopy(
  nextStep: SerializedProgress["nextStep"],
  ar: boolean,
  locale: Locale,
  trackSlug: string,
): { title: string; description: string; href: string; cta: string } {
  switch (nextStep.kind) {
    case "ENROLL_TRACK":
      return {
        title: ar ? "ابدأ هذا المسار المهني" : "Démarrer ce parcours",
        description: ar
          ? "سجّل في المسار لتفعيل خارطة الطريق وحساب التقدم وساعات التدريب العملي."
          : "Inscrivez-vous au parcours pour activer votre feuille de route et le suivi de progression.",
        href: "#track-enroll-action",
        cta: ar ? "التسجيل في المسار" : "Commencer le parcours",
      };
    case "COMPLETE_REQUIRED_COURSE":
      return {
        title: ar ? nextStep.titleAr : nextStep.titleFr,
        description: ar
          ? `دورة إجبارية مطلوبة بدرجة نجاح لا تقل عن ${nextStep.minScore}%.`
          : `Formation obligatoire requise (note minimale : ${nextStep.minScore}%).`,
        href: nextStep.courseCompleted
          ? `/${locale}/apprendre/${nextStep.slug}`
          : `/${locale}/formations/${nextStep.slug}`,
        cta: nextStep.courseCompleted
          ? ar
            ? "تحسين نتيجة التقييم"
            : "Améliorer le score"
          : ar
            ? "متابعة الدورة"
            : "Suivre la formation",
      };
    case "COMPLETE_OPTIONAL_COURSE":
      return {
        title: ar
          ? `اختر وأتمم ${nextStep.remainingCount} ${selectArabicNounForm(nextStep.remainingCount, {
              singular: "دورة اختيارية",
              dual: "دورتين اختياريتين",
              plural: "دورات اختيارية",
            })}`
          : `Valider encore ${nextStep.remainingCount} formation(s) optionnelle(s)`,
        description: ar
          ? "أكمل العدد المطلوب من الدورات الاختيارية للانتقال إلى المرحلة التالية."
          : "Complétez le quota de formations optionnelles ci-dessous.",
        href: "#optional-courses-section",
        cta: ar ? "عرض الدورات الاختيارية" : "Voir les options",
      };
    case "LOG_PRACTICAL_HOURS":
      return {
        title: ar
          ? `استكمل ساعات التدريب الميداني المتبقية (${formatHours(nextStep.remainingHours)} س)`
          : `Compléter les heures pratiques (${formatHours(nextStep.remainingHours)} h restantes)`,
        description:
          nextStep.pendingHours > 0
            ? ar
              ? `لديك حاليًا ${formatHours(nextStep.pendingHours)} ساعة بانتظار تأكيد المشرف.`
              : `Vous avez ${formatHours(nextStep.pendingHours)} h en attente de confirmation par un superviseur.`
            : ar
              ? "أضف ساعات الممارسة الميدانية وأرسل رابط التأكيد إلى المشرف."
              : "Déclarez vos heures supervisées et transmettez le lien de validation à votre superviseur.",
        href: "#practical-hours-section",
        cta: ar ? "تسجيل ساعات التدريب" : "Déclarer des heures",
      };
    case "TAKE_TRACK_EXAM":
      return {
        title: ar ? "اجتياز الامتحان النهائي للمسار" : "Passer l’examen final du parcours",
        description: nextStep.maxAttemptsReached
          ? ar
            ? "استنفدت جميع المحاولات المسموح بها لهذا الامتحان."
            : "Vous avez atteint le nombre maximal de tentatives pour cet examen."
          : nextStep.cooldownEndsAt
            ? ar
              ? "فترة انتظار نشطة قبل إمكانية بدء محاولة جديدة."
              : "Un délai d’attente est actif avant la prochaine tentative."
            : ar
              ? `جميع المتطلبات مكتملة! الدرجة المطلوبة للنجاح: ${nextStep.minScore}%.`
              : `Tous les prérequis sont validés. Seuil de réussite : ${nextStep.minScore}%.`,
        href: `/${locale}/dashboard/parcours/${trackSlug}/examen`,
        cta: ar ? "دخول الامتحان النهائي" : "Passer l’examen",
      };
    case "APPLY_FOR_CERTIFICATION":
      return {
        title: ar ? "المسار مكتمل بنسبة 100%!" : "Parcours complété à 100 % !",
        description: ar
          ? "أنت مؤهل الآن لتقديم طلب الاعتماد المهني الرسمي لدى ANEI."
          : "Vous remplissez toutes les conditions pour déposer votre candidature officielle ANEI.",
        href: `/${locale}/candidature`,
        cta: ar ? "تقديم طلب الاعتماد" : "Postuler maintenant",
      };
  }
}

export function TrackRoadmapClient({
  locale,
  isPreviewReadOnly,
  track,
  enrolled: initialEnrolled,
  completedAt,
  exam,
  examAttempts,
  practicalHours: initialHours,
  establishments,
  progress: initialProgress,
}: TrackRoadmapClientProps) {
  const router = useRouter();
  const ar = locale === "ar";
  const [enrolled, setEnrolled] = useState(initialEnrolled);
  const [enrollProgress, setEnrollProgress] = useState<SerializedProgress | null>(null);
  const [enrolling, setEnrolling] = useState(false);
  const [enrollError, setEnrollError] = useState<string | null>(null);

  const progress =
    !initialEnrolled && enrollProgress ? enrollProgress : initialProgress;

  const [hoursList, setHoursList] = useState<SerializedPracticalHours[]>(initialHours);
  const [workDate, setWorkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [hoursValue, setHoursValue] = useState("2");
  const [place, setPlace] = useState("");
  const [supervisorName, setSupervisorName] = useState("");
  const [supervisorEmail, setSupervisorEmail] = useState("");
  const [establishmentId, setEstablishmentId] = useState("");
  const [description, setDescription] = useState("");
  const [submittingHours, setSubmittingHours] = useState(false);
  const [hoursFeedback, setHoursFeedback] = useState<{ type: "ok" | "error"; text: string } | null>(
    null,
  );

  const title = ar ? track.titleAr : track.titleFr;
  const summary = ar ? track.summaryAr : track.summaryFr;
  const fieldLabel =
    track.field === "AVS"
      ? ar
        ? "مسار مرافق التلميذ (AVS)"
        : "Parcours AVS"
      : ar
        ? `مسار مختص${track.specialistCategory ? ` · ${track.specialistCategory}` : ""}`
        : `Parcours Spécialiste${track.specialistCategory ? ` · ${track.specialistCategory}` : ""}`;

  const nextStepInfo = getNextStepCopy(progress.nextStep, ar, locale, track.slug);

  async function handleEnroll() {
    if (isPreviewReadOnly) return;
    setEnrolling(true);
    setEnrollError(null);
    try {
      const res = await fetch(`/api/tracks/${track.id}/enroll`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEnrollError(
          body.error === "PREVIEW_READ_ONLY"
            ? ar
              ? "وضع المعاينة للقراءة فقط."
              : "Action bloquée en mode prévisualisation."
            : ar
              ? "تعذر التسجيل في المسار. حاول مرة أخرى."
              : "Impossible de démarrer ce parcours. Réessayez.",
        );
        return;
      }
      setEnrolled(true);
      if (body.progress) {
        setEnrollProgress(body.progress);
      }
      router.refresh();
    } finally {
      setEnrolling(false);
    }
  }

  async function handleSubmitHours(e: React.FormEvent) {
    e.preventDefault();
    if (isPreviewReadOnly) return;
    setHoursFeedback(null);
    const parsedHours = Number.parseFloat(hoursValue);
    if (!Number.isFinite(parsedHours) || parsedHours <= 0 || parsedHours > 12) {
      setHoursFeedback({
        type: "error",
        text: ar
          ? "يجب أن يكون عدد الساعات بين 0.25 و 12 ساعة في اليوم."
          : "Le nombre d’heures doit être compris entre 0,25 et 12 h par jour.",
      });
      return;
    }

    setSubmittingHours(true);
    try {
      const res = await fetch(`/api/tracks/${track.id}/practical-hours`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workDate,
          hours: parsedHours,
          place: place.trim(),
          supervisorName: supervisorName.trim(),
          supervisorEmail: supervisorEmail.trim() || null,
          establishmentId: establishmentId || null,
          description: description.trim(),
          locale,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        let msg = ar ? "تعذر إرسال الساعات." : "Impossible d’enregistrer ces heures.";
        if (body.error === "DAILY_LIMIT_EXCEEDED") {
          msg = ar
            ? `تجاوزت الحد الأقصى اليومي (12 ساعة). الساعات المسجلة لهذا اليوم: ${body.existingHours ?? 0}.`
            : `Plafond journalier de 12 h dépassé (déjà ${body.existingHours ?? 0} h déclarées pour cette date).`;
        } else if (body.error === "FUTURE_DATE") {
          msg = ar
            ? "لا يمكن تسجيل ساعات في تاريخ مستقبلي."
            : "La date de pratique ne peut pas être dans le futur.";
        } else if (body.error === "SUPERVISOR_EMAIL_REQUIRED") {
          msg = ar
            ? "يرجى إدخال البريد الإلكتروني للمشرف."
            : "Veuillez saisir l’adresse e-mail du superviseur.";
        } else if (body.error === "SUPERVISOR_IS_SELF") {
          msg = ar
            ? "لا يمكنك إدخال بريدك الإلكتروني الشخصي كبريد للمشرف. أدخل بريد المشرف الميداني."
            : "Vous ne pouvez pas saisir votre propre adresse e-mail comme superviseur.";
        } else if (body.error === "PREVIEW_READ_ONLY") {
          msg = ar
            ? "وضع المعاينة للقراءة فقط."
            : "Action bloquée en mode prévisualisation.";
        }
        setHoursFeedback({ type: "error", text: msg });
        return;
      }

      setHoursList((prev) => [body.entry, ...prev]);
      setPlace("");
      setSupervisorName("");
      setSupervisorEmail("");
      setEstablishmentId("");
      setDescription("");
      setHoursFeedback({
        type: "ok",
        text: ar
          ? "تم تسجيل الساعات وإرسال رابط التأكيد إلى المشرف عبر البريد الإلكتروني."
          : "Heures enregistrées. Un lien de confirmation à usage unique a été envoyé par e-mail au superviseur.",
      });
      router.refresh();
    } finally {
      setSubmittingHours(false);
    }
  }

  return (
    <div className="learner-page space-y-6">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/${locale}/dashboard/parcours`}
          className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[#2559D6] hover:text-[#1745B8]"
        >
          <DirectionalIcon icon={ArrowRight} size={16} className="-scale-x-100 rtl:scale-x-100" />
          <span>{ar ? "العودة إلى المسارات" : "Retour aux parcours"}</span>
        </Link>
        {track.status === "ARCHIVED" ? (
          <span className="inline-flex items-center rounded-full border border-[#C9D2DF] bg-[#F1F4F8] px-3 py-1 text-xs font-semibold text-[#2D3A4F]">
            {ar ? "مسار مؤرشف (قراءة متاحة)" : "Parcours archivé (suivi conservé)"}
          </span>
        ) : null}
      </div>

      {/* Hero / Progress Summary */}
      <section className="rounded-2xl border border-[#DFE5EE] bg-white p-5 sm:p-7 shadow-2xs space-y-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F0F6FF] px-3 py-1 text-xs font-semibold text-[#2559D6]">
                <Compass size={14} aria-hidden="true" />
                {fieldLabel}
              </span>
              {progress.completed ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EAF6F1] px-3 py-1 text-xs font-semibold text-[#14765A]">
                  <CheckCircle2 size={14} aria-hidden="true" />
                  {ar ? "مسار مكتمل" : "Parcours validé"}
                  {completedAt ? (
                    <bdi dir="ltr" className="ms-1 font-normal">
                      · {new Intl.DateTimeFormat("fr-TN", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(completedAt))}
                    </bdi>
                  ) : null}
                </span>
              ) : enrolled ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F1F4F8] px-3 py-1 text-xs font-semibold text-[#2D3A4F]">
                  {ar ? "مسار نشط" : "Inscrit"}
                </span>
              ) : null}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#0B172A] tracking-tight">
              {title}
            </h1>
            {summary ? (
              <p className="text-sm sm:text-base text-[#68758A] leading-relaxed">{summary}</p>
            ) : null}
          </div>

          <div className="flex flex-col items-start lg:items-end gap-2 shrink-0">
            <div className="text-start lg:text-end">
              <span className="block text-xs font-semibold uppercase tracking-wider text-[#68758A]">
                {ar ? "التقدم الإجمالي" : "Progression globale"}
              </span>
              <strong className="text-3xl font-bold text-[#0B172A] tabular-nums" dir="ltr">
                {progress.progressPercent}%
              </strong>
            </div>

            {!enrolled && track.status === "PUBLISHED" ? (
              <button
                id="track-enroll-action"
                type="button"
                onClick={handleEnroll}
                disabled={enrolling || isPreviewReadOnly}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#2559D6] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1745B8] disabled:opacity-50"
              >
                <span>
                  {enrolling
                    ? ar
                      ? "جارٍ التسجيل..."
                      : "Inscription..."
                    : ar
                      ? "بدء هذا المسار"
                      : "Démarrer ce parcours"}
                </span>
                <DirectionalIcon icon={ArrowRight} size={16} />
              </button>
            ) : progress.completed ? (
              <Link
                href={`/${locale}/candidature`}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#14765A] px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-95"
              >
                <ShieldCheck size={17} aria-hidden="true" />
                <span>{ar ? "تقديم طلب الاعتماد" : "Postuler"}</span>
                <DirectionalIcon icon={ArrowRight} size={16} />
              </Link>
            ) : null}

            {enrollError ? (
              <p className="text-xs font-medium text-[#B91C1C]" role="alert">
                {enrollError}
              </p>
            ) : null}
          </div>
        </div>

        {/* Progress Bar & Milestones */}
        <div className="space-y-3">
          <div
            className="h-3 w-full overflow-hidden rounded-full bg-[#F1F4F8]"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.progressPercent}
            aria-label={ar ? "تقدم المسار" : "Progression du parcours"}
          >
            <div
              className="h-full rounded-full bg-[#2559D6] transition-all duration-300"
              style={{ inlineSize: `${progress.progressPercent}%` }}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {TRACK_MILESTONES.map((milestone) => {
              const reached = progress.reachedMilestones.includes(milestone);
              return (
                <div
                  key={milestone}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-semibold ${
                    reached
                      ? "border-[#14765A]/30 bg-[#EAF6F1] text-[#14765A]"
                      : "border-[#DFE5EE] bg-[#F6F8FB] text-[#68758A]"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <span>{ar ? "مرحلة" : "Palier"}</span>
                  </span>
                  <span dir="ltr" className="tabular-nums">
                    {milestone}%
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Next Step Callout */}
        <div className="rounded-xl border border-[#2559D6]/25 bg-[#F0F6FF] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#2559D6]">
              {ar ? "الخطوة التالية" : "Prochaine étape"}
            </span>
            <h2 className="text-base font-bold text-[#0B172A]">{nextStepInfo.title}</h2>
            <p className="text-xs sm:text-sm text-[#2D3A4F]">{nextStepInfo.description}</p>
          </div>
          {nextStepInfo.href === "#track-enroll-action" ? (
            <button
              type="button"
              onClick={handleEnroll}
              disabled={enrolling || isPreviewReadOnly}
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#2559D6] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1745B8] disabled:opacity-50"
            >
              <span>{nextStepInfo.cta}</span>
              <DirectionalIcon icon={ArrowRight} size={15} />
            </button>
          ) : (
            <Link
              href={nextStepInfo.href}
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#2559D6] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1745B8]"
            >
              <span>{nextStepInfo.cta}</span>
              <DirectionalIcon icon={ArrowRight} size={15} />
            </Link>
          )}
        </div>
      </section>

      {/* Step 1: Required Courses */}
      <section className="rounded-2xl border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-[#0B172A]">
              {ar ? "1. الدورات الإجبارية (بالترتيب)" : "1. Formations obligatoires (dans l’ordre)"}
            </h2>
            <p className="text-xs sm:text-sm text-[#68758A]">
              {ar
                ? "يجب إتمام كل دورة وتحقيق الدرجة الدنيا المطلوبة."
                : "Chaque formation doit être complétée avec la note minimale requise."}
            </p>
          </div>
          <span className="rounded-full bg-[#F1F4F8] px-3 py-1 text-xs font-semibold text-[#2D3A4F]" dir="ltr">
            {progress.requiredPassed} / {progress.requiredTotal}
          </span>
        </header>

        {progress.requiredItems.length === 0 ? (
          <p className="text-sm text-[#68758A]">
            {ar ? "لا توجد دورات إجبارية محددة." : "Aucune formation obligatoire configurée."}
          </p>
        ) : (
          <ol className="space-y-3">
            {progress.requiredItems.map((item, idx) => (
              <li
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-[#DFE5EE] p-4"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-xs font-bold ${
                      item.passed
                        ? "bg-[#EAF6F1] text-[#14765A]"
                        : "bg-[#F1F4F8] text-[#2D3A4F]"
                    }`}
                  >
                    {item.passed ? <CheckCircle2 size={16} aria-hidden="true" /> : idx + 1}
                  </span>
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-sm sm:text-base font-semibold text-[#0B172A]">
                      {ar ? item.titleAr : item.titleFr}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#68758A]">
                      <span>
                        {ar ? "الحد الأدنى:" : "Note min. :"}{" "}
                        <bdi dir="ltr" className="font-semibold text-[#2D3A4F]">
                          {item.minScore}%
                        </bdi>
                      </span>
                      <span>·</span>
                      <span>
                        {ar ? "نتيجتك:" : "Votre score :"}{" "}
                        <bdi dir="ltr" className="font-semibold text-[#2D3A4F]">
                          {item.effectiveScore !== null ? `${item.effectiveScore}%` : "—"}
                        </bdi>
                      </span>
                      <span>·</span>
                      <span
                        className={`font-semibold ${
                          item.passed
                            ? "text-[#14765A]"
                            : item.courseCompleted
                              ? "text-[#B45309]"
                              : "text-[#68758A]"
                        }`}
                      >
                        {item.passed
                          ? ar
                            ? "مكتملة"
                            : "Validée"
                          : item.courseCompleted
                            ? ar
                              ? "تتطلب درجة أعلى"
                              : "Score insuffisant"
                            : ar
                              ? "قيد الإنجاز"
                              : "À compléter"}
                      </span>
                    </div>
                  </div>
                </div>
                <Link
                  href={
                    item.courseCompleted
                      ? `/${locale}/apprendre/${item.slug}`
                      : `/${locale}/formations/${item.slug}`
                  }
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#C9D2DF] bg-white px-3.5 py-2 text-xs font-semibold text-[#0B172A] transition hover:bg-[#F6F8FB]"
                >
                  <PlayCircle size={15} aria-hidden="true" />
                  <span>
                    {item.passed
                      ? ar
                        ? "مراجعة"
                        : "Revoir"
                      : ar
                        ? "فتح الدورة"
                        : "Accéder au cours"}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* Step 2: Optional Courses */}
      {(progress.optionalItems.length > 0 || progress.optionalRequiredCount > 0) && (
        <section
          id="optional-courses-section"
          className="rounded-2xl border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-4"
        >
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-[#0B172A]">
                {ar ? "2. الدورات الاختيارية" : "2. Formations optionnelles"}
              </h2>
              <p className="text-xs sm:text-sm text-[#68758A]">
                {ar
                  ? `اختر وأتمم ${progress.optionalRequiredCount} ${selectArabicNounForm(
                      progress.optionalRequiredCount,
                      { singular: "دورة", dual: "دورتين", plural: "دورات" },
                    )} من القائمة التالية.`
                  : `Validez ${progress.optionalRequiredCount} formation(s) parmi la sélection ci-dessous.`}
              </p>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                progress.optionalSatisfied
                  ? "bg-[#EAF6F1] text-[#14765A]"
                  : "bg-[#F1F4F8] text-[#2D3A4F]"
              }`}
              dir="ltr"
            >
              {progress.optionalCounted} / {progress.optionalRequiredCount}
            </span>
          </header>

          <ul className="space-y-3">
            {progress.optionalItems.map((item) => (
              <li
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-[#DFE5EE] p-4"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-xs font-bold ${
                      item.passed
                        ? "bg-[#EAF6F1] text-[#14765A]"
                        : "bg-[#F1F4F8] text-[#2D3A4F]"
                    }`}
                  >
                    {item.passed ? (
                      <CheckCircle2 size={16} aria-hidden="true" />
                    ) : (
                      <BookOpen size={15} aria-hidden="true" />
                    )}
                  </span>
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-sm sm:text-base font-semibold text-[#0B172A]">
                      {ar ? item.titleAr : item.titleFr}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#68758A]">
                      <span>
                        {ar ? "الحد الأدنى:" : "Note min. :"}{" "}
                        <bdi dir="ltr" className="font-semibold text-[#2D3A4F]">
                          {item.minScore}%
                        </bdi>
                      </span>
                      <span>·</span>
                      <span>
                        {ar ? "نتيجتك:" : "Votre score :"}{" "}
                        <bdi dir="ltr" className="font-semibold text-[#2D3A4F]">
                          {item.effectiveScore !== null ? `${item.effectiveScore}%` : "—"}
                        </bdi>
                      </span>
                    </div>
                  </div>
                </div>
                <Link
                  href={
                    item.courseCompleted
                      ? `/${locale}/apprendre/${item.slug}`
                      : `/${locale}/formations/${item.slug}`
                  }
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#C9D2DF] bg-white px-3.5 py-2 text-xs font-semibold text-[#0B172A] transition hover:bg-[#F6F8FB]"
                >
                  <span>{ar ? "فتح الدورة" : "Ouvrir"}</span>
                  <DirectionalIcon icon={ArrowRight} size={14} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Step 3: Practical Hours */}
      <section
        id="practical-hours-section"
        className="rounded-2xl border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-5"
      >
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#0B172A]">
              {ar ? "3. ساعات التدريب العملي المؤطرة" : "3. Heures pratiques supervisées"}
            </h2>
            <p className="text-xs sm:text-sm text-[#68758A]">
              {ar
                ? "يجب تأكيد الساعات من طرف المشرف الميداني عبر الرابط المرسل إليه (الحد الأقصى 12 ساعة في اليوم)."
                : "Les heures doivent être confirmées par le superviseur via le lien envoyé par e-mail (max. 12 h / jour)."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                progress.hoursSatisfied
                  ? "bg-[#EAF6F1] text-[#14765A]"
                  : "bg-[#F1F4F8] text-[#2D3A4F]"
              }`}
              dir="ltr"
            >
              {formatHours(progress.confirmedHours)} / {progress.practicalHoursRequired} h
            </span>
            {progress.pendingHours > 0 ? (
              <span className="rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-semibold text-[#B45309]">
                <bdi dir="ltr">{formatHours(progress.pendingHours)} h</bdi>{" "}
                {ar ? "قيد الانتظار" : "en attente"}
              </span>
            ) : null}
          </div>
        </header>

        {enrolled ? (
          <form
            onSubmit={handleSubmitHours}
            className="rounded-xl border border-[#DFE5EE] bg-[#F6F8FB] p-4 sm:p-5 space-y-4"
          >
            <h3 className="text-sm font-bold text-[#0B172A]">
              {ar ? "إضافة تصريح بساعات الممارسة" : "Déclarer une session pratique"}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <label className="block space-y-1.5 text-xs font-semibold text-[#2D3A4F]">
                <span>{ar ? "تاريخ الممارسة" : "Date de pratique"}</span>
                <input
                  type="date"
                  required
                  value={workDate}
                  onChange={(e) => setWorkDate(e.target.value)}
                  className="w-full min-h-11 rounded-lg border border-[#C9D2DF] bg-white px-3 py-2 text-sm text-[#0B172A]"
                />
              </label>

              <label className="block space-y-1.5 text-xs font-semibold text-[#2D3A4F]">
                <span>{ar ? "عدد الساعات (0.25 إلى 12)" : "Durée en heures (0,25 à 12)"}</span>
                <input
                  type="number"
                  required
                  min="0.25"
                  max="12"
                  step="0.25"
                  value={hoursValue}
                  onChange={(e) => setHoursValue(e.target.value)}
                  className="w-full min-h-11 rounded-lg border border-[#C9D2DF] bg-white px-3 py-2 text-sm text-[#0B172A]"
                />
              </label>

              <label className="block space-y-1.5 text-xs font-semibold text-[#2D3A4F]">
                <span>{ar ? "مكان التدريب / المؤسسة" : "Lieu / Structure"}</span>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={200}
                  value={place}
                  onChange={(e) => setPlace(e.target.value)}
                  placeholder={ar ? "مثال: مدرسة الأمل الدامجة" : "Ex : École Pilote Tunis"}
                  className="w-full min-h-11 rounded-lg border border-[#C9D2DF] bg-white px-3 py-2 text-sm text-[#0B172A]"
                />
              </label>

              <label className="block space-y-1.5 text-xs font-semibold text-[#2D3A4F]">
                <span>{ar ? "اسم المشرف" : "Nom du superviseur"}</span>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={160}
                  value={supervisorName}
                  onChange={(e) => setSupervisorName(e.target.value)}
                  placeholder={ar ? "الاسم الكامل للمشرف" : "Nom complet du superviseur"}
                  className="w-full min-h-11 rounded-lg border border-[#C9D2DF] bg-white px-3 py-2 text-sm text-[#0B172A]"
                />
              </label>

              <label className="block space-y-1.5 text-xs font-semibold text-[#2D3A4F]">
                <span>
                  {ar
                    ? "البريد الإلكتروني للمشرف"
                    : "E-mail du superviseur"}
                </span>
                <input
                  type="email"
                  required={!establishmentId}
                  value={supervisorEmail}
                  onChange={(e) => setSupervisorEmail(e.target.value)}
                  placeholder="superviseur@etablissement.tn"
                  dir="ltr"
                  className="w-full min-h-11 rounded-lg border border-[#C9D2DF] bg-white px-3 py-2 text-sm text-[#0B172A]"
                />
              </label>

              <label className="block space-y-1.5 text-xs font-semibold text-[#2D3A4F]">
                <span>{ar ? "المؤسسة الشريكة (اختياري)" : "Établissement partenaire (optionnel)"}</span>
                <select
                  value={establishmentId}
                  onChange={(e) => setEstablishmentId(e.target.value)}
                  className="w-full min-h-11 rounded-lg border border-[#C9D2DF] bg-white px-3 py-2 text-sm text-[#0B172A]"
                >
                  <option value="">{ar ? "— اختيار مؤسسة —" : "— Aucun / saisie manuelle —"}</option>
                  {establishments.map((est) => (
                    <option key={est.id} value={est.id}>
                      {est.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block space-y-1.5 text-xs font-semibold text-[#2D3A4F]">
              <span>{ar ? "وصف المهام المنجزة" : "Description des activités réalisées"}</span>
              <textarea
                rows={2}
                maxLength={1000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  ar
                    ? "مرافقة التلميذ في الأنشطة الصفية وتكييف الوسائل..."
                    : "Accompagnement en classe, adaptation des supports pédagogiques..."
                }
                className="w-full rounded-lg border border-[#C9D2DF] bg-white px-3 py-2 text-sm text-[#0B172A]"
              />
            </label>

            {hoursFeedback ? (
              <div
                role="alert"
                className={`rounded-lg border px-3.5 py-2.5 text-xs font-semibold ${
                  hoursFeedback.type === "ok"
                    ? "border-[#14765A]/30 bg-[#EAF6F1] text-[#14765A]"
                    : "border-[#B91C1C]/30 bg-rose-50 text-[#B91C1C]"
                }`}
              >
                {hoursFeedback.text}
              </div>
            ) : null}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submittingHours || isPreviewReadOnly}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#2559D6] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1745B8] disabled:opacity-50"
              >
                <DirectionalIcon icon={Send} size={15} />
                <span>
                  {submittingHours
                    ? ar
                      ? "جارٍ الإرسال..."
                      : "Envoi en cours..."
                    : ar
                      ? "إرسال للتأكيد"
                      : "Soumettre pour confirmation"}
                </span>
              </button>
            </div>
          </form>
        ) : (
          <p className="rounded-xl border border-dashed border-[#C9D2DF] p-4 text-sm text-[#68758A]">
            {ar
              ? "سجّل في المسار أولاً لتتمكن من التصريح بساعات التدريب العملي."
              : "Inscrivez-vous au parcours ci-dessus pour déclarer vos heures pratiques."}
          </p>
        )}

        {/* Hours Log List */}
        {hoursList.length > 0 ? (
          <div className="space-y-2.5">
            {hoursList.map((entry) => (
              <article
                key={entry.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-[#DFE5EE] p-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm font-bold text-[#0B172A]" dir="ltr">
                      {formatHours(entry.hours)} h
                    </strong>
                    <span className="text-xs text-[#68758A]" dir="ltr">
                      · {entry.workDate}
                    </span>
                    <span className="text-xs font-medium text-[#2D3A4F]">
                      · {entry.place}
                    </span>
                  </div>
                  <p className="text-xs text-[#68758A]">
                    {ar ? "المشرف:" : "Superviseur :"} {entry.supervisorName}
                    {entry.establishmentName ? ` (${entry.establishmentName})` : ""}
                  </p>
                  {entry.description ? (
                    <p className="text-xs text-[#2D3A4F]">{entry.description}</p>
                  ) : null}
                  {entry.rejectionReason ? (
                    <p className="text-xs text-[#B91C1C]">
                      {ar ? "سبب الرفض:" : "Motif du refus :"} {entry.rejectionReason}
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {entry.confirmedVia ? (
                    <span className="inline-flex items-center rounded-full border border-[#C9D2DF] bg-[#F6F8FB] px-2.5 py-1 text-[11px] font-medium text-[#2D3A4F]">
                      {entry.confirmedVia === "ESTABLISHMENT_MANAGER"
                        ? ar
                          ? "عبر مسؤول المؤسسة"
                          : "Via responsable d’établissement"
                        : ar
                          ? "عبر البريد المصرّح به"
                          : "Via e-mail saisi"}
                    </span>
                  ) : null}
                  {entry.status === "CONFIRMED" ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EAF6F1] px-3 py-1 text-xs font-semibold text-[#14765A]">
                      <CheckCircle2 size={14} aria-hidden="true" />
                      {ar ? "مؤكدة" : "Confirmée"}
                    </span>
                  ) : entry.status === "REJECTED" ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-[#B91C1C]">
                      <XCircle size={14} aria-hidden="true" />
                      {ar ? "مرفوضة" : "Refusée"}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-semibold text-[#B45309]">
                      <Clock size={14} aria-hidden="true" />
                      {ar ? "بانتظار التأكيد" : "En attente"}
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="text-xs sm:text-sm text-[#68758A]">
            {ar ? "لم يتم تسجيل أي ساعات بعد." : "Aucune heure pratique enregistrée pour le moment."}
          </p>
        )}
      </section>

      {/* Step 4: Final Track Exam */}
      {exam ? (
        <section className="rounded-2xl border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-4">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-[#0B172A]">
                {ar ? "4. الامتحان النهائي للمسار" : "4. Examen final du parcours"}
              </h2>
              <p className="text-xs sm:text-sm text-[#68758A]">
                {ar ? exam.titleAr : exam.titleFr}
              </p>
            </div>
            {progress.examPassed ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EAF6F1] px-3 py-1 text-xs font-semibold text-[#14765A]">
                <Award size={14} aria-hidden="true" />
                {ar ? "ناجح" : "Réussi"}{" "}
                {progress.examBestScore !== null ? (
                  <bdi dir="ltr">({progress.examBestScore}%)</bdi>
                ) : null}
              </span>
            ) : !progress.examUnlocked ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F1F4F8] px-3 py-1 text-xs font-semibold text-[#68758A]">
                <Lock size={14} aria-hidden="true" />
                {ar ? "مغلق حتى إتمام المتطلبات" : "Verrouillé"}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F0F6FF] px-3 py-1 text-xs font-semibold text-[#2559D6]">
                <FileCheck2 size={14} aria-hidden="true" />
                {ar ? "متاح للاجتياز" : "Débloqué"}
              </span>
            )}
          </header>

          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-[#DFE5EE] bg-[#F6F8FB] p-4 text-xs">
            <div>
              <dt className="text-[#68758A]">{ar ? "درجة النجاح" : "Seuil de réussite"}</dt>
              <dd className="mt-0.5 text-sm font-bold text-[#0B172A]" dir="ltr">
                {exam.minScore}%
              </dd>
            </div>
            <div>
              <dt className="text-[#68758A]">{ar ? "المحاولات" : "Tentatives"}</dt>
              <dd className="mt-0.5 text-sm font-bold text-[#0B172A]" dir="ltr">
                {progress.examAttemptsUsed} / {exam.maxAttempts}
              </dd>
            </div>
            <div>
              <dt className="text-[#68758A]">{ar ? "المدة المحددة" : "Durée"}</dt>
              <dd className="mt-0.5 text-sm font-bold text-[#0B172A]" dir="ltr">
                {Math.round(exam.timeLimitSeconds / 60)} min
              </dd>
            </div>
            <div>
              <dt className="text-[#68758A]">{ar ? "فترة الانتظار" : "Délai entre échecs"}</dt>
              <dd className="mt-0.5 text-sm font-bold text-[#0B172A]" dir="ltr">
                {exam.cooldownHours} h
              </dd>
            </div>
          </dl>

          {!progress.examUnlocked ? (
            <div className="rounded-xl border border-dashed border-[#C9D2DF] bg-[#F6F8FB] p-4 text-xs sm:text-sm text-[#2D3A4F] space-y-1.5">
              <strong className="flex items-center gap-2 text-[#0B172A]">
                <Lock size={15} aria-hidden="true" />
                {ar
                  ? "يُفتح الامتحان تلقائيًا بعد استيفاء الشروط التالية:"
                  : "L’examen se débloque automatiquement lorsque ces conditions sont remplies :"}
              </strong>
              <ul className="list-disc ps-5 space-y-1 text-xs text-[#68758A]">
                {!progress.requiredSatisfied ? (
                  <li>
                    {ar
                      ? `الدورات الإجبارية (${progress.requiredPassed}/${progress.requiredTotal})`
                      : `Formations obligatoires (${progress.requiredPassed}/${progress.requiredTotal})`}
                  </li>
                ) : null}
                {!progress.optionalSatisfied ? (
                  <li>
                    {ar
                      ? `الدورات الاختيارية (${progress.optionalCounted}/${progress.optionalRequiredCount})`
                      : `Formations optionnelles (${progress.optionalCounted}/${progress.optionalRequiredCount})`}
                  </li>
                ) : null}
                {!progress.hoursSatisfied ? (
                  <li>
                    {ar
                      ? `ساعات التدريب المؤكدة (${formatHours(progress.confirmedHours)}/${progress.practicalHoursRequired} س)`
                      : `Heures pratiques confirmées (${formatHours(progress.confirmedHours)}/${progress.practicalHoursRequired} h)`}
                  </li>
                ) : null}
              </ul>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              {progress.examCooldownEndsAt ? (
                <p className="text-xs font-medium text-[#B45309]">
                  {ar ? "فترة الانتظار تنتهي في: " : "Prochaine tentative disponible le "}
                  <bdi dir="ltr">
                    {new Intl.DateTimeFormat("fr-TN", {
                      dateStyle: "short",
                      timeStyle: "short",
                    }).format(new Date(progress.examCooldownEndsAt))}
                  </bdi>
                </p>
              ) : progress.examMaxAttemptsReached ? (
                <p className="text-xs font-medium text-[#B91C1C]">
                  {ar
                    ? "تم استنفاد العدد الأقصى للمحاولات."
                    : "Nombre maximal de tentatives atteint."}
                </p>
              ) : (
                <span className="text-xs text-[#68758A]">
                  {progress.examPassed
                    ? ar
                      ? "تم اجتياز الامتحان بنجاح."
                      : "Épreuve validée avec succès."
                    : ar
                      ? "أنت مستعد لبدء الامتحان."
                      : "Vous pouvez lancer l’examen."}
                </span>
              )}

              {!progress.examPassed &&
              !progress.examCooldownEndsAt &&
              !progress.examMaxAttemptsReached &&
              exam.assessmentPublished &&
              !isPreviewReadOnly ? (
                <Link
                  href={`/${locale}/dashboard/parcours/${track.slug}/examen`}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#2559D6] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1745B8]"
                >
                  <span>{ar ? "بدء الامتحان النهائي" : "Passer l’examen final"}</span>
                  <DirectionalIcon icon={ArrowRight} size={16} />
                </Link>
              ) : null}
            </div>
          )}

          {examAttempts.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#DFE5EE] text-[#68758A]">
                    <th className="py-2 pe-3 font-semibold text-start">#</th>
                    <th className="py-2 pe-3 font-semibold text-start">
                      {ar ? "النتيجة" : "Score"}
                    </th>
                    <th className="py-2 pe-3 font-semibold text-start">
                      {ar ? "الحالة" : "Statut"}
                    </th>
                    <th className="py-2 font-semibold text-start">
                      {ar ? "التاريخ" : "Date"}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {examAttempts.map((a) => (
                    <tr key={a.id} className="border-b border-[#F1F4F8] text-[#2D3A4F]">
                      <td className="py-2 pe-3 font-mono" dir="ltr">
                        #{a.attemptNumber}
                      </td>
                      <td className="py-2 pe-3 font-semibold tabular-nums" dir="ltr">
                        {a.score !== null ? `${a.score}%` : "—"}
                      </td>
                      <td className="py-2 pe-3">
                        {a.status === "IN_PROGRESS"
                          ? ar
                            ? "قيد الإنجاز"
                            : "En cours"
                          : a.status === "EXPIRED"
                            ? ar
                              ? "منتهية الصلاحية"
                              : "Expirée"
                            : a.passed
                              ? ar
                                ? "ناجحة"
                                : "Réussie"
                              : ar
                                ? "غير ناجحة"
                                : "Non réussie"}
                      </td>
                      <td className="py-2" dir="ltr">
                        {a.finishedAt
                          ? new Intl.DateTimeFormat(ar ? "ar-TN" : "fr-TN", {
                              dateStyle: "short",
                            }).format(new Date(a.finishedAt))
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
