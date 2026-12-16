"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import { AdminSectionCard } from "@/modules/admin/components/AdminSectionCard";
import { DirectionalIcon } from "@/components/ui/Icon";
import type { Locale } from "@/types";

export type AdminTrackBuilderCourseOption = {
  id: string;
  slug: string;
  titleFr: string;
  titleAr: string;
  published: boolean;
  category: string;
};

export type AdminTrackBuilderAssessmentOption = {
  id: string;
  courseId: string;
  courseTitleFr: string;
  courseTitleAr: string;
  titleFr: string;
  titleAr: string;
  passingScore: number;
  maxAttempts: number;
  published: boolean;
  questionCount: number;
};

export type AdminTrackBuilderItem = {
  courseId: string;
  courseTitleFr: string;
  courseTitleAr: string;
  kind: "REQUIRED" | "OPTIONAL";
  minScore: number;
};

export type AdminTrackBuilderInitial = {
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
  items: AdminTrackBuilderItem[];
  exam: {
    assessmentId: string;
    minScore: number;
    maxAttempts: number;
    cooldownHours: number;
  } | null;
  enrollmentCounts: {
    active: number;
    completed: number;
    left: number;
  };
  practicalHoursLogs?: AdminPracticalHoursLogItem[];
};

export type AdminPracticalHoursLogItem = {
  id: string;
  enrollmentId: string;
  enrollmentStatus: "ACTIVE" | "COMPLETED" | "LEFT";
  learnerId: string;
  learnerName: string;
  learnerEmail: string;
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

function slugifyTitle(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function AdminTrackBuilder({
  locale,
  mode,
  initial,
  courses,
  assessments,
}: {
  locale: Locale;
  mode: "create" | "edit";
  initial?: AdminTrackBuilderInitial;
  courses: AdminTrackBuilderCourseOption[];
  assessments: AdminTrackBuilderAssessmentOption[];
}) {
  const router = useRouter();
  const ar = locale === "ar";

  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(mode === "edit");
  const [field, setField] = useState<"AVS" | "SPECIALIST">(initial?.field ?? "AVS");
  const [specialistCategory, setSpecialistCategory] = useState(initial?.specialistCategory ?? "");
  const [titleFr, setTitleFr] = useState(initial?.titleFr ?? "");
  const [titleAr, setTitleAr] = useState(initial?.titleAr ?? "");
  const [summaryFr, setSummaryFr] = useState(initial?.summaryFr ?? "");
  const [summaryAr, setSummaryAr] = useState(initial?.summaryAr ?? "");
  const [optionalCount, setOptionalCount] = useState(initial?.optionalCoursesRequiredCount ?? 0);
  const [practicalHours, setPracticalHours] = useState(initial?.practicalHoursRequired ?? 20);
  const [status, setStatus] = useState<"DRAFT" | "PUBLISHED" | "ARCHIVED">(
    initial?.status ?? "DRAFT",
  );

  const [items, setItems] = useState<AdminTrackBuilderItem[]>(initial?.items ?? []);
  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [newItemKind, setNewItemKind] = useState<"REQUIRED" | "OPTIONAL">("REQUIRED");
  const [newItemMinScore, setNewItemMinScore] = useState(70);

  const [examAssessmentId, setExamAssessmentId] = useState(initial?.exam?.assessmentId ?? "");
  const [examMinScore, setExamMinScore] = useState(initial?.exam?.minScore ?? 75);
  const [examMaxAttempts, setExamMaxAttempts] = useState(initial?.exam?.maxAttempts ?? 3);
  const [examCooldownHours, setExamCooldownHours] = useState(initial?.exam?.cooldownHours ?? 24);

  const [logs, setLogs] = useState<AdminPracticalHoursLogItem[]>(
    initial?.practicalHoursLogs ?? [],
  );
  const [rejectingLogId, setRejectingLogId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [submittingRejectId, setSubmittingRejectId] = useState<string | null>(null);

  const [savingMeta, setSavingMeta] = useState(false);
  const [savingItems, setSavingItems] = useState(false);
  const [savingExam, setSavingExam] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  const availableCourses = courses.filter(
    (c) => !items.some((existing) => existing.courseId === c.id),
  );
  const eligibleAssessments = assessments.filter((a) => a.published && a.questionCount > 0);

  async function handleSaveMetadata(e: React.FormEvent) {
    e.preventDefault();
    setSavingMeta(true);
    setFeedback(null);
    try {
      const payload = {
        slug: slug.trim(),
        field,
        specialistCategory: field === "SPECIALIST" ? specialistCategory.trim() || null : null,
        titleFr: titleFr.trim(),
        titleAr: titleAr.trim(),
        summaryFr: summaryFr.trim(),
        summaryAr: summaryAr.trim(),
        optionalCoursesRequiredCount: Number(optionalCount) || 0,
        practicalHoursRequired: Number(practicalHours) || 0,
      };

      if (mode === "create") {
        const res = await fetch("/api/admin/tracks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({
            type: "error",
            text:
              body.error === "SLUG_TAKEN"
                ? ar
                  ? "هذا المعرّف (slug) مستخدم بالفعل."
                  : "Ce slug est déjà utilisé."
                : ar
                  ? "تعذر إنشاء المسار. تحقق من الحقول."
                  : "Impossible de créer le parcours. Vérifiez les champs.",
          });
          return;
        }
        router.push(`/${locale}/admin/tracks/${body.track.id}`);
        router.refresh();
        return;
      }

      const res = await fetch(`/api/admin/tracks/${initial!.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          type: "error",
          text:
            body.error === "SLUG_TAKEN"
              ? ar
                ? "هذا المعرّف مستخدم بالفعل."
                : "Ce slug est déjà utilisé."
              : ar
                ? "تعذر تحديث بيانات المسار."
                : "Impossible de mettre à jour le parcours.",
        });
        return;
      }
      setFeedback({
        type: "ok",
        text: ar ? "تم حفظ معلومات المسار." : "Informations générales enregistrées.",
      });
      router.refresh();
    } finally {
      setSavingMeta(false);
    }
  }

  function addCourseItem() {
    if (!selectedCourseId) return;
    const course = courses.find((c) => c.id === selectedCourseId);
    if (!course) return;
    setItems((prev) => [
      ...prev,
      {
        courseId: course.id,
        courseTitleFr: course.titleFr,
        courseTitleAr: course.titleAr,
        kind: newItemKind,
        minScore: Math.min(100, Math.max(0, Number(newItemMinScore) || 0)),
      },
    ]);
    setSelectedCourseId("");
  }

  function moveItem(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    setItems((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  }

  async function handleSaveItems() {
    if (!initial) return;
    setSavingItems(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/tracks/${initial.id}/items`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: items.map((item) => ({
            courseId: item.courseId,
            kind: item.kind,
            minScore: item.minScore,
          })),
        }),
      });
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: ar ? "تعذر حفظ قائمة الدورات." : "Erreur lors de l’enregistrement des cours.",
        });
        return;
      }
      setFeedback({
        type: "ok",
        text: ar ? "تم حفظ ترتيب الدورات بنجاح." : "Programme du parcours enregistré.",
      });
      router.refresh();
    } finally {
      setSavingItems(false);
    }
  }

  async function handleSaveExam() {
    if (!initial || !examAssessmentId) return;
    setSavingExam(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/tracks/${initial.id}/exam`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assessmentId: examAssessmentId,
          minScore: Math.min(100, Math.max(0, Number(examMinScore) || 0)),
          maxAttempts: Math.min(20, Math.max(1, Number(examMaxAttempts) || 1)),
          cooldownHours: Math.min(720, Math.max(0, Number(examCooldownHours) || 0)),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          type: "error",
          text:
            body.error === "ASSESSMENT_NOT_PUBLISHED" || body.error === "ASSESSMENT_EMPTY"
              ? ar
                ? "يجب أن يكون الاختبار منشورًا ويحتوي على أسئلة."
                : "L’évaluation choisie doit être publiée et contenir des questions."
              : ar
                ? "تعذر حفظ إعدادات الامتحان."
                : "Impossible d’enregistrer l’examen final.",
        });
        return;
      }
      setFeedback({
        type: "ok",
        text: ar ? "تم حفظ إعدادات الامتحان النهائي." : "Examen final configuré.",
      });
      router.refresh();
    } finally {
      setSavingExam(false);
    }
  }

  async function handleRemoveExam() {
    if (!initial) return;
    setSavingExam(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/tracks/${initial.id}/exam`, { method: "DELETE" });
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: ar
            ? "لا يمكن إزالة الامتحان لوجود محاولات مسجلة."
            : "Impossible de retirer cet examen car des tentatives existent.",
        });
        return;
      }
      setExamAssessmentId("");
      setFeedback({
        type: "ok",
        text: ar ? "تمت إزالة الامتحان من المسار." : "Examen retiré du parcours.",
      });
      router.refresh();
    } finally {
      setSavingExam(false);
    }
  }

  async function handleStatusChange(nextStatus: "DRAFT" | "PUBLISHED" | "ARCHIVED") {
    if (!initial) return;
    setSavingStatus(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/tracks/${initial.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        let msg = ar ? "تعذر تغيير حالة المسار." : "Impossible de modifier le statut.";
        if (body.error === "INVALID_OPTIONAL_COUNT") {
          msg = ar
            ? "عدد الدورات الاختيارية المطلوبة يتجاوز الدورات الاختيارية المضافة."
            : "Le quota de cours optionnels requis dépasse le nombre de cours optionnels ajoutés.";
        } else if (body.error === "EMPTY_TRACK") {
          msg = ar
            ? "أضف دورة واحدة على الأقل أو ساعات عملية أو امتحانًا قبل النشر."
            : "Ajoutez au moins un cours, des heures pratiques ou un examen avant de publier.";
        } else if (body.error === "EXAM_NOT_PUBLISHED") {
          msg = ar
            ? "الامتحان المختار غير منشور."
            : "L’évaluation liée à l’examen final n’est pas publiée.";
        }
        setFeedback({ type: "error", text: msg });
        return;
      }
      setStatus(nextStatus);
      setFeedback({
        type: "ok",
        text:
          nextStatus === "PUBLISHED"
            ? ar
              ? "تم نشر المسار بنجاح."
              : "Parcours publié et accessible aux apprenants."
            : nextStatus === "ARCHIVED"
              ? ar
                ? "تمت أرشفة المسار مع إبقاء تسجيلات المتعلمين مقروءة."
                : "Parcours archivé (les inscriptions existantes restent lisibles)."
              : ar
                ? "تم تحويل المسار إلى مسودة."
                : "Parcours repassé en brouillon.",
      });
      router.refresh();
    } finally {
      setSavingStatus(false);
    }
  }

  async function handleDeleteDraft() {
    if (!initial) return;
    setSavingStatus(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/tracks/${initial.id}`, { method: "DELETE" });
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: ar
            ? "لا يمكن حذف مسار غير مسودة أو يحتوي على مسجلين."
            : "Seul un brouillon sans inscription peut être supprimé.",
        });
        return;
      }
      router.push(`/${locale}/admin/tracks`);
      router.refresh();
    } finally {
      setSavingStatus(false);
    }
  }

  async function handleRejectPracticalHours(logId: string) {
    if (!initial) return;
    const trimmed = rejectReason.trim();
    if (trimmed.length < 3) {
      setFeedback({
        type: "error",
        text: ar
          ? "يرجى إدخال سبب الرفض (3 أحرف على الأقل)."
          : "Veuillez saisir un motif de refus (3 caractères minimum).",
      });
      return;
    }

    setSubmittingRejectId(logId);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/admin/tracks/${initial.id}/practical-hours/${logId}/reject`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: trimmed }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        enrollmentAlreadyCompleted?: boolean;
        recalculatedProgressPercent?: number;
      };
      if (!res.ok) {
        setFeedback({
          type: "error",
          text:
            body.error === "ALREADY_REJECTED"
              ? ar
                ? "تم رفض هذا التصريح مسبقًا."
                : "Cette déclaration a déjà été refusée."
              : ar
                ? "تعذر رفض هذه الساعات."
                : "Impossible de refuser ces heures.",
        });
        return;
      }

      setLogs((prev) =>
        prev.map((item) =>
          item.id === logId
            ? { ...item, status: "REJECTED", rejectionReason: trimmed }
            : item,
        ),
      );
      setRejectingLogId(null);
      setRejectReason("");
      setFeedback({
        type: "ok",
        text: body.enrollmentAlreadyCompleted
          ? ar
            ? "تم رفض الساعات وتسجيل العملية في السجل الرقابي مع الحفاظ على إتمام المسار المسجّل مسبقًا."
            : "Heures refusées et journalisées dans l’audit (la validation déjà acquise du parcours est conservée)."
          : ar
            ? `تم رفض الساعات وإعادة احتساب التقدم (${body.recalculatedProgressPercent ?? 0}%).`
            : `Heures refusées et progression recalculée (${body.recalculatedProgressPercent ?? 0} %).`,
      });
      router.refresh();
    } finally {
      setSubmittingRejectId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/${locale}/admin/tracks`}
          className="inline-flex min-h-10 items-center gap-1.5 text-xs font-semibold text-[#2559D6] hover:text-[#1745B8]"
        >
          <DirectionalIcon icon={ArrowRight} size={14} className="-scale-x-100 rtl:scale-x-100" />
          <span>{ar ? "العودة إلى قائمة المسارات" : "Retour à la liste des parcours"}</span>
        </Link>

        {mode === "edit" && initial ? (
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`admin-status ${
                status === "PUBLISHED"
                  ? "is-success"
                  : status === "ARCHIVED"
                    ? "is-warning"
                    : "is-neutral"
              }`}
            >
              {status === "PUBLISHED"
                ? ar
                  ? "منشور"
                  : "Publié"
                : status === "ARCHIVED"
                  ? ar
                    ? "مؤرشف"
                    : "Archivé"
                  : ar
                    ? "مسودة"
                    : "Brouillon"}
            </span>
            <span className="text-xs text-slate-500">
              {ar ? "المسجلون:" : "Inscrits :"} <bdi dir="ltr">{initial.enrollmentCounts.active}</bdi>{" "}
              · {ar ? "المكتملون:" : "Terminés :"}{" "}
              <bdi dir="ltr">{initial.enrollmentCounts.completed}</bdi>
            </span>

            {status !== "PUBLISHED" ? (
              <button
                type="button"
                onClick={() => handleStatusChange("PUBLISHED")}
                disabled={savingStatus}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#14765A] px-3.5 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                <span>{ar ? "نشر المسار" : "Publier"}</span>
              </button>
            ) : null}

            {status !== "ARCHIVED" ? (
              <button
                type="button"
                onClick={() => handleStatusChange("ARCHIVED")}
                disabled={savingStatus}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Archive size={14} aria-hidden="true" />
                <span>{ar ? "أرشفة" : "Archiver"}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleStatusChange("DRAFT")}
                disabled={savingStatus}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <span>{ar ? "إعادة إلى مسودة" : "Repasser en brouillon"}</span>
              </button>
            )}

            {status === "DRAFT" &&
            initial.enrollmentCounts.active +
              initial.enrollmentCounts.completed +
              initial.enrollmentCounts.left ===
              0 ? (
              <button
                type="button"
                onClick={handleDeleteDraft}
                disabled={savingStatus}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 text-xs font-semibold text-[#B91C1C] hover:bg-rose-50 disabled:opacity-50"
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>{ar ? "حذف المسودة" : "Supprimer"}</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {feedback ? (
        <div
          role="alert"
          className={`rounded-lg border px-4 py-3 text-xs font-semibold ${
            feedback.type === "ok"
              ? "border-[#14765A]/30 bg-[#EAF6F1] text-[#14765A]"
              : "border-rose-200 bg-rose-50 text-[#B91C1C]"
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {/* 1. Metadata */}
      <AdminSectionCard
        title={ar ? "1. الهوية والمتطلبات العامة" : "1. Identité bilingue et objectifs du parcours"}
        subtitle={
          ar
            ? "العناوين بالفرنسية والعربية، المجال، وعدد الساعات العملية المطلوبة."
            : "Titres FR/AR, domaine professionnel, quota optionnel et volume d’heures pratiques."
        }
      >
        <form onSubmit={handleSaveMetadata} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>{ar ? "المعرّف (Slug)" : "Slug URL"}</span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value);
                }}
                dir="ltr"
                placeholder="parcours-avs-fondamental"
                className="w-full h-10 rounded-md border border-slate-300 px-3 text-sm text-slate-900"
              />
            </label>

            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>{ar ? "المجال" : "Domaine"}</span>
              <select
                value={field}
                onChange={(e) => setField(e.target.value as "AVS" | "SPECIALIST")}
                className="w-full h-10 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
              >
                <option value="AVS">AVS</option>
                <option value="SPECIALIST">{ar ? "مختص (SPECIALIST)" : "Spécialiste (SPECIALIST)"}</option>
              </select>
            </label>

            {field === "SPECIALIST" ? (
              <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
                <span>{ar ? "التخصص (اختياري)" : "Catégorie de spécialité"}</span>
                <input
                  type="text"
                  maxLength={120}
                  value={specialistCategory}
                  onChange={(e) => setSpecialistCategory(e.target.value)}
                  placeholder={ar ? "مثال: تقويم النطق" : "Ex : Orthophonie / Psychomotricité"}
                  className="w-full h-10 rounded-md border border-slate-300 px-3 text-sm text-slate-900"
                />
              </label>
            ) : (
              <div />
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>{ar ? "العنوان بالفرنسية" : "Titre (FR)"}</span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={200}
                value={titleFr}
                onChange={(e) => {
                  const val = e.target.value;
                  setTitleFr(val);
                  if (!slugTouched) setSlug(slugifyTitle(val));
                }}
                dir="ltr"
                placeholder="Parcours certifiant AVS"
                className="w-full h-10 rounded-md border border-slate-300 px-3 text-sm text-slate-900"
              />
            </label>

            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>{ar ? "العنوان بالعربية" : "Titre (AR)"}</span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={200}
                value={titleAr}
                onChange={(e) => setTitleAr(e.target.value)}
                dir="rtl"
                placeholder="المسار التأهيلي لمرافق التلميذ (AVS)"
                className="w-full h-10 rounded-md border border-slate-300 px-3 text-sm text-slate-900"
              />
            </label>

            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>{ar ? "الملخص بالفرنسية" : "Résumé (FR)"}</span>
              <textarea
                rows={3}
                maxLength={2000}
                value={summaryFr}
                onChange={(e) => setSummaryFr(e.target.value)}
                dir="ltr"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </label>

            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>{ar ? "الملخص بالعربية" : "Résumé (AR)"}</span>
              <textarea
                rows={3}
                maxLength={2000}
                value={summaryAr}
                onChange={(e) => setSummaryAr(e.target.value)}
                dir="rtl"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>
                {ar
                  ? "عدد الدورات الاختيارية المطلوبة"
                  : "Nombre de formations optionnelles requises"}
              </span>
              <input
                type="number"
                min={0}
                max={50}
                value={optionalCount}
                onChange={(e) => setOptionalCount(Number(e.target.value) || 0)}
                className="w-full h-10 rounded-md border border-slate-300 px-3 text-sm text-slate-900"
              />
            </label>

            <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>
                {ar ? "ساعات التدريب العملي المطلوبة" : "Heures pratiques supervisées requises"}
              </span>
              <input
                type="number"
                min={0}
                max={2000}
                value={practicalHours}
                onChange={(e) => setPracticalHours(Number(e.target.value) || 0)}
                className="w-full h-10 rounded-md border border-slate-300 px-3 text-sm text-slate-900"
              />
            </label>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={savingMeta}
              className="inline-flex h-10 items-center gap-2 rounded-md bg-[#2559D6] px-4 text-xs font-semibold text-white hover:bg-[#1745B8] disabled:opacity-50"
            >
              <Save size={14} aria-hidden="true" />
              <span>
                {savingMeta
                  ? ar
                    ? "جارٍ الحفظ..."
                    : "Enregistrement..."
                  : mode === "create"
                    ? ar
                      ? "إنشاء المسار والمتابعة"
                      : "Créer le parcours et continuer"
                    : ar
                      ? "حفظ التعديلات"
                      : "Enregistrer les modifications"}
              </span>
            </button>
          </div>
        </form>
      </AdminSectionCard>

      {mode === "edit" && initial ? (
        <>
          {/* 2. Course Items Builder */}
          <AdminSectionCard
            title={ar ? "2. الدورات المكونة للمسار" : "2. Formations du parcours (ordre, type, note min.)"}
            subtitle={
              ar
                ? "أضف الدورات الإجبارية والاختيارية ورتبها حسب التسلسل."
                : "Ajoutez des formations obligatoires ou optionnelles et définissez leur ordre et note minimale."
            }
            headerActions={
              <button
                type="button"
                onClick={handleSaveItems}
                disabled={savingItems}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2559D6] px-3 text-xs font-semibold text-white hover:bg-[#1745B8] disabled:opacity-50"
              >
                <Save size={13} aria-hidden="true" />
                <span>
                  {savingItems
                    ? ar
                      ? "جارٍ الحفظ..."
                      : "Enregistrement..."
                    : ar
                      ? "حفظ البرنامج"
                      : "Enregistrer le programme"}
                </span>
              </button>
            }
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <label className="md:col-span-5 block space-y-1 text-xs font-semibold text-slate-700">
                  <span>{ar ? "إضافة دورة" : "Ajouter une formation"}</span>
                  <select
                    value={selectedCourseId}
                    onChange={(e) => setSelectedCourseId(e.target.value)}
                    className="w-full h-10 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="">
                      {ar ? "— اختر دورة —" : "— Sélectionner une formation —"}
                    </option>
                    {availableCourses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {ar ? c.titleAr : c.titleFr} {!c.published ? (ar ? "(مسودة)" : "(Brouillon)") : ""}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="md:col-span-3 block space-y-1 text-xs font-semibold text-slate-700">
                  <span>{ar ? "النوع" : "Type"}</span>
                  <select
                    value={newItemKind}
                    onChange={(e) => setNewItemKind(e.target.value as "REQUIRED" | "OPTIONAL")}
                    className="w-full h-10 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="REQUIRED">{ar ? "إجبارية" : "Obligatoire"}</option>
                    <option value="OPTIONAL">{ar ? "اختيارية" : "Optionnelle"}</option>
                  </select>
                </label>

                <label className="md:col-span-2 block space-y-1 text-xs font-semibold text-slate-700">
                  <span>{ar ? "الحد الأدنى (%)" : "Note min. (%)"}</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={newItemMinScore}
                    onChange={(e) => setNewItemMinScore(Number(e.target.value) || 0)}
                    className="w-full h-10 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  />
                </label>

                <div className="md:col-span-2">
                  <button
                    type="button"
                    onClick={addCourseItem}
                    disabled={!selectedCourseId}
                    className="w-full inline-flex h-10 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-40"
                  >
                    <Plus size={14} aria-hidden="true" />
                    <span>{ar ? "إضافة" : "Ajouter"}</span>
                  </button>
                </div>
              </div>

              {items.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {ar ? "لم تُضف أي دورات بعد." : "Aucune formation ajoutée à ce parcours."}
                </p>
              ) : (
                <ul className="space-y-2">
                  {items.map((item, idx) => (
                    <li
                      key={item.courseId}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded bg-slate-100 text-xs font-bold text-slate-700">
                          {idx + 1}
                        </span>
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {ar ? item.courseTitleAr : item.courseTitleFr}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={ar ? "نوع الدورة" : "Type de cours"}
                          value={item.kind}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, kind: e.target.value as "REQUIRED" | "OPTIONAL" }
                                  : row,
                              ),
                            )
                          }
                          className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800"
                        >
                          <option value="REQUIRED">{ar ? "إجبارية" : "Obligatoire"}</option>
                          <option value="OPTIONAL">{ar ? "اختيارية" : "Optionnelle"}</option>
                        </select>

                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                          <span>{ar ? "الحد:" : "Min:"}</span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={item.minScore}
                            onChange={(e) =>
                              setItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        minScore: Math.min(
                                          100,
                                          Math.max(0, Number(e.target.value) || 0),
                                        ),
                                      }
                                    : row,
                                ),
                              )
                            }
                            className="w-16 h-9 rounded-md border border-slate-300 px-2 text-xs text-slate-900"
                          />
                          <span>%</span>
                        </label>

                        <button
                          type="button"
                          onClick={() => moveItem(idx, -1)}
                          disabled={idx === 0}
                          aria-label={ar ? "تحريك للأعلى" : "Monter"}
                          className="grid h-9 w-9 place-items-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                        >
                          <ArrowUp size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveItem(idx, 1)}
                          disabled={idx === items.length - 1}
                          aria-label={ar ? "تحريك للأسفل" : "Descendre"}
                          className="grid h-9 w-9 place-items-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                        >
                          <ArrowDown size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={ar ? "إزالة" : "Retirer"}
                          className="grid h-9 w-9 place-items-center rounded-md border border-rose-200 text-[#B91C1C] hover:bg-rose-50"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </AdminSectionCard>

          {/* 3. Final Track Exam */}
          <AdminSectionCard
            title={ar ? "3. الامتحان النهائي للمسار" : "3. Examen final du parcours"}
            subtitle={
              ar
                ? "اختر تقييمًا منشورًا من بنك التقييمات وحدد شروط النجاح والمحاولات."
                : "Sélectionnez une évaluation publiée existante et définissez le seuil, les tentatives et le délai."
            }
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <label className="md:col-span-2 block space-y-1.5 text-xs font-semibold text-slate-700">
                  <span>{ar ? "التقييم المعتمد للامتحان" : "Évaluation utilisée comme examen"}</span>
                  <select
                    value={examAssessmentId}
                    onChange={(e) => setExamAssessmentId(e.target.value)}
                    className="w-full h-10 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="">
                      {ar ? "— دون امتحان نهائي —" : "— Aucun examen sélectionné —"}
                    </option>
                    {eligibleAssessments.map((a) => (
                      <option key={a.id} value={a.id}>
                        {ar
                          ? `${a.courseTitleAr} · ${a.titleAr} (${a.questionCount} سؤال)`
                          : `${a.courseTitleFr} · ${a.titleFr} (${a.questionCount} questions)`}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
                  <span>{ar ? "درجة النجاح (%)" : "Note minimale (%)"}</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={examMinScore}
                    onChange={(e) => setExamMinScore(Number(e.target.value) || 0)}
                    className="w-full h-10 rounded-md border border-slate-300 px-3 text-sm text-slate-900"
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
                  <span>{ar ? "الحد الأقصى للمحاولات" : "Tentatives max."}</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={examMaxAttempts}
                    onChange={(e) => setExamMaxAttempts(Number(e.target.value) || 1)}
                    className="w-full h-10 rounded-md border border-slate-300 px-3 text-sm text-slate-900"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
                <label className="block space-y-1.5 text-xs font-semibold text-slate-700">
                  <span>{ar ? "فترة الانتظار (ساعات)" : "Délai entre échecs (heures)"}</span>
                  <input
                    type="number"
                    min={0}
                    max={720}
                    value={examCooldownHours}
                    onChange={(e) => setExamCooldownHours(Number(e.target.value) || 0)}
                    className="w-full h-10 rounded-md border border-slate-300 px-3 text-sm text-slate-900"
                  />
                </label>

                <div className="md:col-span-3 flex flex-wrap justify-end gap-2">
                  {initial.exam ? (
                    <button
                      type="button"
                      onClick={handleRemoveExam}
                      disabled={savingExam}
                      className="inline-flex h-10 items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3.5 text-xs font-semibold text-[#B91C1C] hover:bg-rose-50 disabled:opacity-50"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>{ar ? "إزالة الامتحان" : "Retirer l’examen"}</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={handleSaveExam}
                    disabled={savingExam || !examAssessmentId}
                    className="inline-flex h-10 items-center gap-1.5 rounded-md bg-[#2559D6] px-4 text-xs font-semibold text-white hover:bg-[#1745B8] disabled:opacity-50"
                  >
                    <Save size={14} aria-hidden="true" />
                    <span>
                      {savingExam
                        ? ar
                          ? "جارٍ الحفظ..."
                          : "Enregistrement..."
                        : ar
                          ? "حفظ الامتحان النهائي"
                          : "Enregistrer l’examen"}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </AdminSectionCard>

          {/* 4. Practical Hours Logs & Audit Control */}
          <AdminSectionCard
            title={ar ? "4. تصريحات ساعات التدريب العملي" : "4. Heures pratiques déclarées"}
            subtitle={
              ar
                ? "عرض سجل ساعات الممارسة للمتعلّمين مع مصدر التأكيد وإمكانية رفض الساعات عند الحاجة."
                : "Liste en lecture seule des déclarations d’heures pratiques, source de validation et refus administratif."
            }
          >
            {logs.length === 0 ? (
              <p className="text-xs sm:text-sm text-slate-500">
                {ar
                  ? "لم يقم أي متعلّم بتسجيل ساعات تدريب عملي في هذا المسار بعد."
                  : "Aucune heure pratique déclarée sur ce parcours pour le moment."}
              </p>
            ) : (
              <div className="space-y-4">
                <div className="hidden md:block overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-start text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <th className="px-3 py-2.5 text-start font-semibold">
                          {ar ? "المتعلّم(ة)" : "Apprenant(e)"}
                        </th>
                        <th className="px-3 py-2.5 text-start font-semibold">
                          {ar ? "التاريخ / الساعات" : "Date / Heures"}
                        </th>
                        <th className="px-3 py-2.5 text-start font-semibold">
                          {ar ? "المكان / المؤسسة" : "Lieu / Établissement"}
                        </th>
                        <th className="px-3 py-2.5 text-start font-semibold">
                          {ar ? "المشرف" : "Superviseur"}
                        </th>
                        <th className="px-3 py-2.5 text-start font-semibold">
                          {ar ? "مصدر التأكيد والتاريخ" : "Mode & date de confirmation"}
                        </th>
                        <th className="px-3 py-2.5 text-start font-semibold">
                          {ar ? "الحالة" : "Statut"}
                        </th>
                        <th className="px-3 py-2.5 text-end font-semibold">
                          {ar ? "إجراء" : "Action"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {logs.map((log) => (
                        <tr key={log.id} className="align-top text-slate-700">
                          <td className="px-3 py-2.5">
                            <p className="font-semibold text-slate-900">{log.learnerName}</p>
                            <p className="text-[11px] text-slate-500" dir="ltr">
                              {log.learnerEmail}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <p className="font-mono font-semibold text-slate-900" dir="ltr">
                              {log.workDate}
                            </p>
                            <p className="text-[11px] font-semibold text-[#2559D6]" dir="ltr">
                              {log.hours} h
                            </p>
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-medium text-slate-800">{log.place}</p>
                            {log.establishmentName ? (
                              <p className="text-[11px] text-slate-500">{log.establishmentName}</p>
                            ) : null}
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-medium text-slate-800">{log.supervisorName}</p>
                            {log.supervisorEmail ? (
                              <p className="text-[11px] text-slate-500" dir="ltr">
                                {log.supervisorEmail}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-3 py-2.5">
                            {log.confirmedVia ? (
                              <p className="font-medium text-slate-800">
                                {log.confirmedVia === "ESTABLISHMENT_MANAGER"
                                  ? ar
                                    ? "مسؤول المؤسسة (ESTABLISHMENT_MANAGER)"
                                    : "Responsable d’établissement (ESTABLISHMENT_MANAGER)"
                                  : ar
                                    ? "بريد حر (FREE_EMAIL)"
                                    : "E-mail saisi (FREE_EMAIL)"}
                              </p>
                            ) : (
                              <p className="text-slate-400">—</p>
                            )}
                            {log.confirmedAt ? (
                              <p className="text-[11px] text-slate-500" dir="ltr">
                                {new Intl.DateTimeFormat("fr-TN", {
                                  dateStyle: "short",
                                  timeStyle: "short",
                                }).format(new Date(log.confirmedAt))}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`admin-status ${
                                log.status === "CONFIRMED"
                                  ? "is-success"
                                  : log.status === "REJECTED"
                                    ? "is-danger"
                                    : "is-warning"
                              }`}
                            >
                              {log.status === "CONFIRMED"
                                ? ar
                                  ? "مؤكدة"
                                  : "Confirmée"
                                : log.status === "REJECTED"
                                  ? ar
                                    ? "مرفوضة"
                                    : "Refusée"
                                  : ar
                                    ? "قيد الانتظار"
                                    : "En attente"}
                            </span>
                            {log.rejectionReason ? (
                              <p className="mt-1 text-[11px] text-[#B91C1C] max-w-[200px]">
                                {log.rejectionReason}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-3 py-2.5 text-end">
                            {log.status !== "REJECTED" ? (
                              rejectingLogId === log.id ? (
                                <div className="space-y-2 text-start min-w-[210px]">
                                  <textarea
                                    rows={2}
                                    value={rejectReason}
                                    onChange={(e) => setRejectReason(e.target.value)}
                                    placeholder={
                                      ar ? "سبب الرفض الإجباري..." : "Motif obligatoire du refus..."
                                    }
                                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                                  />
                                  <div className="flex flex-wrap gap-1.5 justify-end">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRejectingLogId(null);
                                        setRejectReason("");
                                      }}
                                      className="rounded-md border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                                    >
                                      {ar ? "إلغاء" : "Annuler"}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={submittingRejectId === log.id}
                                      onClick={() => handleRejectPracticalHours(log.id)}
                                      className="rounded-md bg-[#B91C1C] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-95 disabled:opacity-50"
                                    >
                                      {submittingRejectId === log.id
                                        ? ar
                                          ? "جارٍ الرفض..."
                                          : "Refus..."
                                        : ar
                                          ? "تأكيد الرفض"
                                          : "Confirmer le refus"}
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRejectingLogId(log.id);
                                    setRejectReason("");
                                  }}
                                  className="inline-flex h-8 items-center rounded-md border border-rose-200 bg-white px-2.5 text-[11px] font-semibold text-[#B91C1C] hover:bg-rose-50"
                                >
                                  {ar ? "رفض هذه الساعات" : "Refuser ces heures"}
                                </button>
                              )
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile cards */}
                <div className="md:hidden space-y-3">
                  {logs.map((log) => (
                    <article
                      key={`mob-${log.id}`}
                      className="rounded-lg border border-slate-200 p-3.5 space-y-2 text-xs text-slate-700"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-slate-900">{log.learnerName}</strong>
                        <span
                          className={`admin-status ${
                            log.status === "CONFIRMED"
                              ? "is-success"
                              : log.status === "REJECTED"
                                ? "is-danger"
                                : "is-warning"
                          }`}
                        >
                          {log.status === "CONFIRMED"
                            ? ar
                              ? "مؤكدة"
                              : "Confirmée"
                            : log.status === "REJECTED"
                              ? ar
                                ? "مرفوضة"
                                : "Refusée"
                              : ar
                                ? "قيد الانتظار"
                                : "En attente"}
                        </span>
                      </div>
                      <p dir="ltr" className="text-[11px] text-slate-500">
                        {log.workDate} · {log.hours} h
                      </p>
                      <p>
                        {log.place}
                        {log.establishmentName ? ` (${log.establishmentName})` : ""}
                      </p>
                      <p>
                        {ar ? "المشرف:" : "Superviseur :"} {log.supervisorName}
                        {log.supervisorEmail ? ` (${log.supervisorEmail})` : ""}
                      </p>
                      {log.confirmedVia ? (
                        <p className="text-[11px] text-slate-600">
                          {log.confirmedVia === "ESTABLISHMENT_MANAGER"
                            ? ar
                              ? "مصدر التأكيد: مسؤول المؤسسة"
                              : "Source : Responsable d’établissement"
                            : ar
                              ? "مصدر التأكيد: بريد حر"
                              : "Source : E-mail saisi"}
                          {log.confirmedAt ? (
                            <bdi dir="ltr">
                              {" · "}
                              {new Intl.DateTimeFormat("fr-TN", {
                                dateStyle: "short",
                                timeStyle: "short",
                              }).format(new Date(log.confirmedAt))}
                            </bdi>
                          ) : null}
                        </p>
                      ) : null}
                      {log.rejectionReason ? (
                        <p className="text-[#B91C1C]">{log.rejectionReason}</p>
                      ) : null}
                      {log.status !== "REJECTED" ? (
                        rejectingLogId === log.id ? (
                          <div className="space-y-2 pt-1">
                            <textarea
                              rows={2}
                              value={rejectReason}
                              onChange={(e) => setRejectReason(e.target.value)}
                              placeholder={
                                ar ? "سبب الرفض الإجباري..." : "Motif obligatoire du refus..."
                              }
                              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingLogId(null);
                                  setRejectReason("");
                                }}
                                className="rounded-md border border-slate-300 px-3 py-1.5 text-[11px] font-semibold text-slate-700"
                              >
                                {ar ? "إلغاء" : "Annuler"}
                              </button>
                              <button
                                type="button"
                                disabled={submittingRejectId === log.id}
                                onClick={() => handleRejectPracticalHours(log.id)}
                                className="rounded-md bg-[#B91C1C] px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
                              >
                                {ar ? "تأكيد الرفض" : "Confirmer le refus"}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingLogId(log.id);
                              setRejectReason("");
                            }}
                            className="inline-flex h-9 items-center rounded-md border border-rose-200 bg-white px-3 text-xs font-semibold text-[#B91C1C]"
                          >
                            {ar ? "رفض هذه الساعات" : "Refuser ces heures"}
                          </button>
                        )
                      ) : null}
                    </article>
                  ))}
                </div>
              </div>
            )}
          </AdminSectionCard>
        </>
      ) : null}
    </div>
  );
}
