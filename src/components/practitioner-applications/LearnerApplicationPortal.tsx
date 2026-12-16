"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Award,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  FileText,
  RefreshCw,
  ShieldCheck,
  Upload,
  Video,
  XCircle,
} from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import {
  APPLICATION_DOCUMENT_MAX_BYTES,
  DOCUMENT_TYPE_LABELS,
  DOCUMENT_TYPES,
  PRACTITIONER_LEVEL_LABELS,
  SPECIALIST_CATEGORIES,
  type ApplicationDocumentType,
  type ApplicationPath,
  type ApplicationStatus,
  type PractitionerTarget,
} from "@/server/practitioner-applications/constants";
import type { Locale } from "@/types";

export type LearnerWorkspacePayload = {
  applications: Array<{
    id: string;
    target: PractitionerTarget;
    specialistCategory: string | null;
    path: ApplicationPath;
    trackId: string | null;
    status: ApplicationStatus;
    documentsStatus: string;
    examStatus: string;
    interviewStatus: string;
    equivalenceAssessmentId: string | null;
    examScorePercent: number | null;
    cityFr: string | null;
    cityAr: string | null;
    governorateFr: string | null;
    governorateAr: string | null;
    specialtyFr: string | null;
    specialtyAr: string | null;
    motivation: string | null;
    equivalenceDiplomaTitle: string | null;
    equivalenceInstitution: string | null;
    locale: string;
    submittedAt: string | null;
    decidedAt: string | null;
    decisionReason: string | null;
    decidedLevel: number | null;
    reapplyEligibleAt: string | null;
    withdrawnAt: string | null;
    createdAt: string;
    updatedAt: string;
    documents: Array<{
      id: string;
      type: ApplicationDocumentType;
      originalName: string;
      mime: string;
      size: number;
      status: "PENDING" | "ACCEPTED" | "REJECTED";
      reason: string | null;
      issuedAt: string | null;
      expiresAt: string | null;
      createdAt: string;
    }>;
    interview: {
      id: string;
      interviewStatus: string;
      interviewScheduledAt: string | null;
      interviewVideoUrl: string | null;
      interviewScore: number | null;
    } | null;
    assignedAssessment: {
      id: string;
      titleFr: string;
      titleAr: string;
      passingScore: number;
      timeLimitSeconds: number;
      courseSlug: string;
    } | null;
  }>;
  eligibility: {
    AVS: { eligible: boolean; trackId: string | null; reason: string; progressPercent: number };
    SPECIALIST: { eligible: boolean; trackId: string | null; reason: string; progressPercent: number };
  };
  approvals: Array<{
    id: string;
    target: PractitionerTarget;
    status: "ACTIVE" | "RENEWAL_DUE" | "SUSPENDED";
    approvedAt: string;
    renewalDueAt: string;
    b3ExpiresAt: string | null;
    suspensionReason: string | null;
    level: number | null;
    levelLabelFr: string | null;
    levelLabelAr: string | null;
  }>;
};

type Props = {
  locale: Locale;
  initialData: LearnerWorkspacePayload;
  isPreviewReadOnly: boolean;
};

function formatDateLocal(iso: string | null | undefined, locale: Locale): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-TN" : locale === "en" ? "en-GB" : "fr-TN", {
    dateStyle: "medium",
    timeZone: "Africa/Tunis",
  }).format(d);
}

function formatDateTimeLocal(iso: string | null | undefined, locale: Locale): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-TN" : locale === "en" ? "en-GB" : "fr-TN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Tunis",
  }).format(d);
}

function formatBytes(size: number, locale: Locale): string {
  const units =
    locale === "ar"
      ? ["بايت", "ك.ب", "م.ب"]
      : locale === "en"
        ? ["B", "KB", "MB"]
        : ["o", "Ko", "Mo"];
  if (size < 1024) return `${size} ${units[0]}`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} ${units[1]}`;
  return `${(size / (1024 * 1024)).toFixed(2)} ${units[2]}`;
}

const STEP_INDEX: Record<ApplicationStatus, number> = {
  DRAFT: 0,
  SUBMITTED: 1,
  DOCUMENTS_REVIEW: 1,
  EXAM: 2,
  INTERVIEW: 3,
  DECISION: 4,
  APPROVED: 4,
  REJECTED: 4,
  WITHDRAWN: 0,
};

export function LearnerApplicationPortal({ locale, initialData, isPreviewReadOnly }: Props) {
  const ar = locale === "ar";
  const en = locale === "en";
  const [data, setData] = useState<LearnerWorkspacePayload>(initialData);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Creation form state
  const [newTarget, setNewTarget] = useState<PractitionerTarget>("AVS");
  const [newCategory, setNewCategory] = useState<string>(SPECIALIST_CATEGORIES[0].value);
  const [newPath, setNewPath] = useState<ApplicationPath>("EQUIVALENCE");
  const [newCity, setNewCity] = useState("");
  const [newGovernorate, setNewGovernorate] = useState("Tunis");
  const [newDiplomaTitle, setNewDiplomaTitle] = useState("");
  const [newInstitution, setNewInstitution] = useState("");
  const [newMotivation, setNewMotivation] = useState("");

  // Upload state
  const [docType, setDocType] = useState<ApplicationDocumentType>("DIPLOMA");
  const [docIssuedAt, setDocIssuedAt] = useState("");
  const [docExpiresAt, setDocExpiresAt] = useState("");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [failedUploadPayload, setFailedUploadPayload] = useState<{
    applicationId: string;
    type: ApplicationDocumentType;
    file: File;
    replaceDocumentId?: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [replacingDoc, setReplacingDoc] = useState<{ id: string; type: ApplicationDocumentType } | null>(null);

  // Withdraw confirmation modal
  const withdrawDialogRef = useRef<HTMLDialogElement>(null);
  const [withdrawTargetId, setWithdrawTargetId] = useState<string | null>(null);

  const activeApplication = useMemo(
    () =>
      data.applications.find((a) =>
        ["DRAFT", "SUBMITTED", "DOCUMENTS_REVIEW", "EXAM", "INTERVIEW", "DECISION"].includes(a.status),
      ) ?? data.applications[0] ?? null,
    [data.applications],
  );

  const canCreateNew = useMemo(
    () =>
      !data.applications.some((a) =>
        ["DRAFT", "SUBMITTED", "DOCUMENTS_REVIEW", "EXAM", "INTERVIEW", "DECISION"].includes(a.status),
      ),
    [data.applications],
  );

  const [showCreateForm, setShowCreateForm] = useState(canCreateNew && data.applications.length === 0);

  async function refreshWorkspace() {
    const res = await fetch("/api/practitioner-applications", { cache: "no-store" });
    if (!res.ok) return;
    const json = await res.json();
    if (json.ok) {
      setData({
        applications: json.applications,
        eligibility: json.eligibility,
        approvals: json.approvals,
      });
    }
  }

  async function handleCreateDraft(e: React.FormEvent) {
    e.preventDefault();
    if (isPreviewReadOnly) return;
    setBusyAction("create");
    setFeedback(null);

    try {
      const res = await fetch("/api/practitioner-applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: newTarget,
          specialistCategory: newTarget === "SPECIALIST" ? newCategory : null,
          path: newPath,
          locale,
          cityFr: newCity.trim() || null,
          cityAr: newCity.trim() || null,
          governorateFr: newGovernorate.trim() || null,
          governorateAr: newGovernorate.trim() || null,
          equivalenceDiplomaTitle: newPath === "EQUIVALENCE" ? newDiplomaTitle.trim() || null : null,
          equivalenceInstitution: newPath === "EQUIVALENCE" ? newInstitution.trim() || null : null,
          motivation: newMotivation.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        if (json.error === "REAPPLY_COOLDOWN") {
          setFeedback({
            kind: "error",
            text: ar
              ? `يجب انتظار انقضاء 30 يوماً بعد الرفض قبل تقديم طلب جديد (${formatDateLocal(json.reapplyEligibleAt, locale)}).`
              : `Un délai de 30 jours après un refus est requis avant de déposer un nouveau dossier (${formatDateLocal(json.reapplyEligibleAt, locale)}).`,
          });
        } else if (json.error === "OPEN_APPLICATION_EXISTS") {
          setFeedback({
            kind: "error",
            text: ar ? "لديكم طلب مفتوح بالفعل لهذا التخصص." : "Une candidature ouverte existe déjà pour cette cible.",
          });
        } else {
          setFeedback({
            kind: "error",
            text: ar ? "تعذر إنشاء ملف الترشح. يرجى التحقق من المعطيات." : "Impossible de créer la candidature. Vérifiez vos informations.",
          });
        }
        return;
      }

      await refreshWorkspace();
      setShowCreateForm(false);
      setFeedback({
        kind: "ok",
        text: ar
          ? "تم إنشاء مسودة الترشح. أرفق الوثائق المطلوبة ثم أرسل طلبك."
          : "Brouillon créé. Déposez vos pièces justificatives puis soumettez votre dossier.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  function performUploadWithProgress(params: {
    applicationId: string;
    type: ApplicationDocumentType;
    file: File;
    replaceDocumentId?: string;
  }) {
    if (isPreviewReadOnly) return;
    setUploadError(null);
    setFailedUploadPayload(null);

    if (params.file.size <= 0 || params.file.size > APPLICATION_DOCUMENT_MAX_BYTES) {
      setUploadError(
        ar ? "حجم الملف يتجاوز الحد المسموح به (10 ميغابايت)." : "La taille du fichier doit être inférieure ou égale à 10 Mo.",
      );
      return;
    }

    const formData = new FormData();
    formData.append("file", params.file);
    formData.append("type", params.type);
    if (docIssuedAt) formData.append("issuedAt", docIssuedAt);
    if (docExpiresAt) formData.append("expiresAt", docExpiresAt);
    if (params.replaceDocumentId) formData.append("replaceDocumentId", params.replaceDocumentId);

    setUploadProgress(5);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/practitioner-applications/${params.applicationId}/documents`);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        const pct = Math.min(95, Math.round((evt.loaded / evt.total) * 100));
        setUploadProgress(pct);
      }
    };

    xhr.onload = async () => {
      setUploadProgress(null);
      let json: { ok?: boolean; error?: string } = {};
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        json = {};
      }
      if (xhr.status >= 200 && xhr.status < 300 && json.ok) {
        setFeedback({
          kind: "ok",
          text: ar ? "تم تحميل الوثيقة وحفظها بأمان." : "Document téléversé et sécurisé avec succès.",
        });
        setReplacingDoc(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (replaceInputRef.current) replaceInputRef.current.value = "";
        await refreshWorkspace();
      } else {
        const msg =
          json.error === "UNSUPPORTED_MEDIA_TYPE"
            ? ar
              ? "صيغة الملف غير مقبولة. يُسمح فقط بـ PDF أو JPEG أو PNG."
              : "Format non reconnu par le contrôle serveur. Seuls PDF, JPEG et PNG sont autorisés."
            : json.error === "INVALID_FILE_SIZE"
              ? ar
                ? "حجم الملف يتجاوز 10 ميغابايت."
                : "Le fichier dépasse la limite de 10 Mo."
              : ar
                ? "فشل تحميل الملف. يمكنك إعادة المحاولة."
                : "Échec du téléversement. Vous pouvez réessayer.";
        setUploadError(msg);
        setFailedUploadPayload(params);
      }
    };

    xhr.onerror = () => {
      setUploadProgress(null);
      setUploadError(ar ? "انقطع الاتصال أثناء التحميل. أعد المحاولة." : "Erreur réseau pendant l’envoi. Réessayez.");
      setFailedUploadPayload(params);
    };

    xhr.send(formData);
  }

  async function handleSubmitApplication(applicationId: string) {
    if (isPreviewReadOnly) return;
    setBusyAction("submit");
    setFeedback(null);
    try {
      const res = await fetch(`/api/practitioner-applications/${applicationId}/submit`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        const errorMsg =
          json.error === "DIPLOMA_DOCUMENT_REQUIRED"
            ? ar
              ? "يرجى إرفاق وثيقة الشهادة العلمية (DIPLOMA) قبل تقديم طلب المعادلة."
              : "Veuillez déposer au minimum votre diplôme avant de soumettre par équivalence."
            : json.error === "TRACK_NOT_COMPLETED"
              ? ar
                ? "يجب إكمال المسار التكويني المطلوب قبل التقديم."
                : "Vous devez d’abord valider le parcours de formation requis."
              : ar
                ? "تعذر إرسال الطلب حالياً."
                : "Impossible de soumettre la candidature.";
        setFeedback({ kind: "error", text: errorMsg });
        return;
      }
      await refreshWorkspace();
      setFeedback({
        kind: "ok",
        text: ar ? "تم تقديم طلبكم بنجاح إلى لجنة التحقق." : "Votre candidature a bien été soumise à la commission de vérification.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmWithdraw() {
    if (!withdrawTargetId || isPreviewReadOnly) return;
    setBusyAction("withdraw");
    setFeedback(null);
    try {
      const res = await fetch(`/api/practitioner-applications/${withdrawTargetId}/withdraw`, {
        method: "POST",
      });
      if (res.ok) {
        withdrawDialogRef.current?.close();
        setWithdrawTargetId(null);
        await refreshWorkspace();
        setFeedback({
          kind: "ok",
          text: ar ? "تم سحب الطلب." : "Votre candidature a été retirée.",
        });
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleVerifyExam(applicationId: string) {
    if (isPreviewReadOnly) return;
    setBusyAction("verify-exam");
    setFeedback(null);
    try {
      const res = await fetch(`/api/practitioner-applications/${applicationId}/verify-exam`, {
        method: "POST",
      });
      const json = await res.json();
      await refreshWorkspace();
      if (json.passed) {
        setFeedback({
          kind: "ok",
          text: ar ? "تهانينا! تم تأكيد نجاحكم في الامتحان." : "Réussite à l’examen confirmée côté serveur.",
        });
      } else {
        setFeedback({
          kind: "error",
          text: ar
            ? "لم يتم رصد اجتياز ناجح للامتحان بعد. تأكدوا من إتمام المحاولة."
            : "Aucune tentative réussie détectée pour le moment.",
        });
      }
    } finally {
      setBusyAction(null);
    }
  }

  function statusLabel(status: ApplicationStatus): string {
    const labels: Record<ApplicationStatus, { fr: string; ar: string; en: string }> = {
      DRAFT: { fr: "Brouillon", ar: "مسودة", en: "Draft" },
      SUBMITTED: { fr: "Soumise", ar: "مُقدّمة", en: "Submitted" },
      DOCUMENTS_REVIEW: { fr: "Vérification des documents", ar: "مراجعة الوثائق", en: "Documents review" },
      EXAM: { fr: "Examen en ligne", ar: "الامتحان عبر الإنترنت", en: "Online exam" },
      INTERVIEW: { fr: "Entretien vidéo", ar: "المقابلة عن بُعد", en: "Video interview" },
      DECISION: { fr: "Décision finale", ar: "القرار النهائي", en: "Final decision" },
      APPROVED: { fr: "Approuvée", ar: "مقبولة", en: "Approved" },
      REJECTED: { fr: "Refusée", ar: "مرفوضة", en: "Rejected" },
      WITHDRAWN: { fr: "Retirée", ar: "مسحوبة", en: "Withdrawn" },
    };
    return labels[status][ar ? "ar" : en ? "en" : "fr"];
  }

  function nextActionSummary(app: LearnerWorkspacePayload["applications"][number]): string {
    if (app.status === "DRAFT") {
      return app.path === "EQUIVALENCE"
        ? ar
          ? "الخطوة التالية: أرفق نسخة من الشهادة العلمية (PDF أو صورة) والوثائق الداعمة ثم اضغط على تقديم الطلب."
          : "Prochaine étape : déposez votre diplôme (PDF, JPEG ou PNG) et vos pièces justificatives, puis soumettez votre dossier."
        : ar
          ? "الخطوة التالية: أرفق وثائق الهوية وبطاقة عدد 3 والشهادة ثم اضغط على تقديم الطلب."
          : "Prochaine étape : déposez vos pièces justificatives puis soumettez votre dossier.";
    }
    if (app.status === "SUBMITTED" || app.status === "DOCUMENTS_REVIEW") {
      const hasRejected = app.documents.some((d) => d.status === "REJECTED");
      if (hasRejected) {
        return ar
          ? "إجراء مطلوب: تم رفض وثيقة واحدة على الأقل. يرجى تعويضها أسفله."
          : "Action requise : au moins un document a été refusé. Remplacez-le ci-dessous.";
      }
      return ar
        ? "ملفكم قيد المراجعة من لجنة التحقق. ستصلكم إشعارات فور الانتقال للخطوة الموالية."
        : "Votre dossier est en cours d’examen par la commission de vérification.";
    }
    if (app.status === "EXAM") {
      if (app.examStatus === "PASSED") {
        return ar
          ? "تم اجتياز الامتحان بنجاح. ستقوم اللجنة ببرمجة المقابلة عن بُعد قريباً."
          : "Examen validé. La commission va prochainement planifier votre entretien.";
      }
      if (app.assignedAssessment) {
        return ar
          ? "إجراء مطلوب: اجتز امتحان المعادلة المعيّن لك ثم اضغط على التحقق من النتيجة."
          : "Action requise : passez votre examen d’équivalence puis cliquez sur Vérifier mon résultat.";
      }
      return ar
        ? "في انتظار إسناد اختبار المعادلة من لجنة التحقق."
        : "En attente d’assignation de votre examen d’équivalence par l’équipe ANEI.";
    }
    if (app.status === "INTERVIEW") {
      if (app.interview?.interviewScheduledAt) {
        return ar
          ? `موعد المقابلة محدد بتاريخ ${formatDateTimeLocal(app.interview.interviewScheduledAt, locale)}.`
          : `Votre entretien est planifié le ${formatDateTimeLocal(app.interview.interviewScheduledAt, locale)}.`;
      }
      return ar
        ? "في انتظار تحديد موعد المقابلة عن بُعد."
        : "En attente de planification de votre entretien vidéo.";
    }
    if (app.status === "DECISION") {
      return ar
        ? "اكتملت المقابلة وملفكم بصدد القرار النهائي وتحديد المستوى."
        : "Entretien validé. Votre dossier est en attente de décision finale et d’attribution de niveau.";
    }
    if (app.status === "APPROVED") {
      return ar
        ? "تم اعتمادكم رسمياً! تم تفعيل فضائكم المهني وإدراج ملفكم في الدليل."
        : "Agrément approuvé ! Votre espace professionnel et votre profil annuaire sont actifs.";
    }
    if (app.status === "REJECTED") {
      return ar
        ? `تم رفض الطلب. يمكنكم التقديم مجدداً ابتداءً من ${formatDateLocal(app.reapplyEligibleAt, locale)}.`
        : `Dossier non retenu. Vous pourrez déposer une nouvelle candidature à partir du ${formatDateLocal(app.reapplyEligibleAt, locale)}.`;
    }
    return ar ? "تم سحب هذا الطلب." : "Ce dossier a été retiré.";
  }

  const steps = [
    { key: "submit", fr: "Soumission", ar: "التقديم", en: "Submit" },
    { key: "docs", fr: "Documents", ar: "الوثائق", en: "Documents" },
    { key: "exam", fr: "Examen", ar: "الامتحان", en: "Exam" },
    { key: "interview", fr: "Entretien", ar: "المقابلة", en: "Interview" },
    { key: "decision", fr: "Décision", ar: "القرار", en: "Decision" },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[#2559D6]">
            {ar ? "الاعتماد المهني · ANEI" : en ? "Accreditation · ANEI" : "Agrément professionnel · ANEI"}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0B172A] sm:text-3xl">
            {ar ? "طلبي للانضمام كمرافق أو مختص" : en ? "My Practitioner Application" : "Ma candidature AVS & Spécialiste"}
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#475569]">
            {ar
              ? "تابع مراحل التحقق من ملفك، وأرفق وثائقك بأمان، واجتز التقييم والمقابلة للحصول على اعتماد ANEI."
              : "Suivez l’avancement de votre agrément étape par étape, déposez vos pièces justificatives et préparez votre entretien."}
          </p>
        </div>

        {canCreateNew && activeApplication && !showCreateForm && !isPreviewReadOnly ? (
          <button
            type="button"
            onClick={() => setShowCreateForm(true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-[9px] bg-[#2559D6] px-4 py-2.5 text-sm font-semibold text-white transition-transform duration-150 hover:bg-[#1745B8] active:scale-[0.98]"
          >
            <FileCheck2 className="h-4 w-4" aria-hidden="true" />
            <span>{ar ? "طلب جديد" : "Nouvelle candidature"}</span>
          </button>
        ) : null}
      </header>

      {isPreviewReadOnly ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[10px] border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span>
            {ar
              ? "حساب المعاينة للقراءة فقط: لا يمكن إرسال طلبات اعتماد أو تحميل وثائق."
              : "Compte de prévisualisation en lecture seule : les actions de candidature et de téléversement sont désactivées."}
          </span>
        </div>
      ) : null}

      {feedback ? (
        <div
          role="status"
          className={`flex items-start gap-3 rounded-[10px] border px-4 py-3 text-sm ${
            feedback.kind === "ok"
              ? "border-[#A7F3D0] bg-[#EAF6F1] text-[#14765A]"
              : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
          }`}
        >
          {feedback.kind === "ok" ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {/* Existing approvals / renewal status */}
      {data.approvals.length > 0 ? (
        <section aria-label={ar ? "الاعتمادات النشطة" : "Mes agréments"} className="grid gap-4 sm:grid-cols-2">
          {data.approvals.map((approval) => (
            <article
              key={approval.id}
              className="rounded-[12px] border border-[#DFE5EE] bg-white p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Award className="h-5 w-5 text-[#2559D6]" aria-hidden="true" />
                  <h2 className="text-base font-bold text-[#0B172A]">
                    {approval.target === "AVS"
                      ? ar
                        ? "اعتماد مرافق (AVS)"
                        : "Agrément AVS"
                      : ar
                        ? "اعتماد مختص"
                        : "Agrément Spécialiste"}
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                    approval.status === "ACTIVE"
                      ? "bg-[#EAF6F1] text-[#14765A]"
                      : approval.status === "RENEWAL_DUE"
                        ? "bg-[#FEF3C7] text-[#B45309]"
                        : "bg-[#FEF2F2] text-[#B91C1C]"
                  }`}
                >
                  {approval.status === "ACTIVE"
                    ? ar
                      ? "نشط"
                      : "Actif"
                    : approval.status === "RENEWAL_DUE"
                      ? ar
                        ? "مطلوب التجديد"
                        : "Renouvellement requis"
                      : ar
                        ? "معلق"
                        : "Suspendu"}
                </span>
              </div>

              <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-[#68758A]">{ar ? "المستوى" : "Niveau"}</dt>
                  <dd className="mt-0.5 font-semibold text-[#0B172A]">
                    {ar ? approval.levelLabelAr ?? "—" : approval.levelLabelFr ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#68758A]">{ar ? "تاريخ التجديد" : "Renouvellement"}</dt>
                  <dd className="mt-0.5 font-semibold text-[#0B172A]">
                    {formatDateLocal(approval.renewalDueAt, locale)}
                  </dd>
                </div>
              </dl>

              {approval.status === "SUSPENDED" && approval.suspensionReason ? (
                <p className="mt-3 rounded-lg bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                  {ar ? "سبب التعليق:" : "Motif :"} {approval.suspensionReason}
                </p>
              ) : null}

              <div className="mt-4 flex flex-wrap gap-2">
                <Link
                  href={approval.target === "AVS" ? `/${locale}/avs` : `/${locale}/specialistes`}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-[8px] border border-[#C9D2DF] px-3 py-1.5 text-xs font-semibold text-[#0B172A] hover:bg-[#F1F4F8]"
                >
                  <span>{ar ? "عرض الدليل العام" : "Voir l’annuaire public"}</span>
                  <DirectionalIcon icon={ArrowRight} size={14} />
                </Link>
              </div>
            </article>
          ))}
        </section>
      ) : null}

      {/* Create application form when no open application or user opened new form */}
      {(!activeApplication || showCreateForm) && canCreateNew ? (
        <section
          aria-labelledby="new-app-heading"
          className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 sm:p-6"
        >
          <h2 id="new-app-heading" className="text-lg font-bold text-[#0B172A]">
            {ar ? "بدء طلب اعتماد جديد" : "Démarrer une nouvelle candidature"}
          </h2>
          <p className="mt-1 text-sm text-[#68758A]">
            {ar
              ? "اختر التخصص ومسار الترشح المناسب لوضعيتك."
              : "Sélectionnez votre profil cible et votre voie d’accès à la certification ANEI."}
          </p>

          <form onSubmit={handleCreateDraft} className="mt-5 space-y-5">
            {/* Target */}
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-[#0B172A]">
                {ar ? "1. التخصص المطلوب" : "1. Profil visé"}
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {(["AVS", "SPECIALIST"] as const).map((t) => (
                  <label
                    key={t}
                    className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] border p-3.5 transition-colors ${
                      newTarget === t
                        ? "border-[#2559D6] bg-[#F0F6FF]"
                        : "border-[#DFE5EE] bg-white hover:border-[#C9D2DF]"
                    }`}
                  >
                    <input
                      type="radio"
                      name="target"
                      value={t}
                      checked={newTarget === t}
                      onChange={() => setNewTarget(t)}
                      className="mt-1 h-4 w-4 accent-[#2559D6]"
                    />
                    <div>
                      <span className="block text-sm font-semibold text-[#0B172A]">
                        {t === "AVS"
                          ? ar
                            ? "مرافق الحياة المدرسية (AVS)"
                            : "Accompagnant de Vie Scolaire (AVS)"
                          : ar
                            ? "مختص معتمد (نطق، نفس، تأهيل...)"
                            : "Spécialiste certifié"}
                      </span>
                      <span className="mt-0.5 block text-xs text-[#68758A]">
                        {t === "AVS"
                          ? ar
                            ? "مرافقة التلاميذ في الإدماج المدرسي."
                            : "Accompagnement individuel et adaptation en milieu scolaire."
                          : ar
                            ? "تقييم ومتابعة تخصصية ضمن شبكة ANEI."
                            : "Prise en charge clinique ou paramédicale au sein du réseau."}
                      </span>
                    </div>
                  </label>
                ))}
              </div>
            </fieldset>

            {newTarget === "SPECIALIST" ? (
              <div>
                <label htmlFor="spec-cat" className="block text-sm font-semibold text-[#0B172A]">
                  {ar ? "التخصص الدقيق" : "Catégorie de spécialité"}
                </label>
                <select
                  id="spec-cat"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="mt-1.5 min-h-11 w-full rounded-[9px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A] focus:border-[#2559D6] focus:outline-none"
                >
                  {SPECIALIST_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {ar ? c.ar : en ? c.en : c.fr}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {/* Path */}
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-[#0B172A]">
                {ar ? "2. مسار الاعتماد" : "2. Voie d’accès"}
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label
                  className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] border p-3.5 transition-colors ${
                    newPath === "TRACK"
                      ? "border-[#2559D6] bg-[#F0F6FF]"
                      : "border-[#DFE5EE] bg-white hover:border-[#C9D2DF]"
                  }`}
                >
                  <input
                    type="radio"
                    name="path"
                    value="TRACK"
                    checked={newPath === "TRACK"}
                    onChange={() => setNewPath("TRACK")}
                    className="mt-1 h-4 w-4 accent-[#2559D6]"
                  />
                  <div>
                    <span className="block text-sm font-semibold text-[#0B172A]">
                      {ar ? "مسار التكوين المعتمد (ANEI)" : "Parcours certifiant ANEI"}
                    </span>
                    <span className="mt-0.5 block text-xs text-[#68758A]">
                      {data.eligibility[newTarget].eligible
                        ? ar
                          ? "مؤهل: تم إتمام المسار بنجاح (100%)."
                          : "Éligible : parcours complété."
                        : ar
                          ? `التقدم الحالي: ${data.eligibility[newTarget].progressPercent}% (يتطلب إتمام المسار).`
                          : `Progression actuelle : ${data.eligibility[newTarget].progressPercent}% (requiert le parcours complet).`}
                    </span>
                  </div>
                </label>

                <label
                  className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] border p-3.5 transition-colors ${
                    newPath === "EQUIVALENCE"
                      ? "border-[#2559D6] bg-[#F0F6FF]"
                      : "border-[#DFE5EE] bg-white hover:border-[#C9D2DF]"
                  }`}
                >
                  <input
                    type="radio"
                    name="path"
                    value="EQUIVALENCE"
                    checked={newPath === "EQUIVALENCE"}
                    onChange={() => setNewPath("EQUIVALENCE")}
                    className="mt-1 h-4 w-4 accent-[#2559D6]"
                  />
                  <div>
                    <span className="block text-sm font-semibold text-[#0B172A]">
                      {ar ? "المعادلة على أساس شهادة خارجية" : "Équivalence sur diplôme externe"}
                    </span>
                    <span className="mt-0.5 block text-xs text-[#68758A]">
                      {ar
                        ? "للحاصلين على شهادة معترف بها: مراجعة الوثائق + امتحان + مقابلة."
                        : "Pour les titulaires d’un diplôme externe : dossier + examen + entretien."}
                    </span>
                  </div>
                </label>
              </div>
            </fieldset>

            {/* Progressive details */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="app-city" className="block text-sm font-medium text-[#2D3A4F]">
                  {ar ? "المدينة" : "Ville"}
                </label>
                <input
                  id="app-city"
                  type="text"
                  value={newCity}
                  onChange={(e) => setNewCity(e.target.value)}
                  placeholder={ar ? "مثال: تونس" : "Ex. Tunis"}
                  className="mt-1 min-h-11 w-full rounded-[9px] border border-[#C9D2DF] px-3 text-sm text-[#0B172A] focus:border-[#2559D6] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="app-gov" className="block text-sm font-medium text-[#2D3A4F]">
                  {ar ? "الولاية" : "Gouvernorat"}
                </label>
                <input
                  id="app-gov"
                  type="text"
                  value={newGovernorate}
                  onChange={(e) => setNewGovernorate(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-[9px] border border-[#C9D2DF] px-3 text-sm text-[#0B172A] focus:border-[#2559D6] focus:outline-none"
                />
              </div>
            </div>

            {newPath === "EQUIVALENCE" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="eq-diploma" className="block text-sm font-medium text-[#2D3A4F]">
                    {ar ? "عنوان الشهادة العلمية" : "Intitulé du diplôme"}
                  </label>
                  <input
                    id="eq-diploma"
                    type="text"
                    value={newDiplomaTitle}
                    onChange={(e) => setNewDiplomaTitle(e.target.value)}
                    placeholder={ar ? "مثال: الإجازة في التربية المختصة" : "Ex. Licence en éducation spécialisée"}
                    className="mt-1 min-h-11 w-full rounded-[9px] border border-[#C9D2DF] px-3 text-sm text-[#0B172A] focus:border-[#2559D6] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="eq-inst" className="block text-sm font-medium text-[#2D3A4F]">
                    {ar ? "المؤسسة المانحة للشهادة" : "Établissement / Université"}
                  </label>
                  <input
                    id="eq-inst"
                    type="text"
                    value={newInstitution}
                    onChange={(e) => setNewInstitution(e.target.value)}
                    placeholder={ar ? "مثال: جامعة تونس" : "Ex. Université de Tunis"}
                    className="mt-1 min-h-11 w-full rounded-[9px] border border-[#C9D2DF] px-3 text-sm text-[#0B172A] focus:border-[#2559D6] focus:outline-none"
                  />
                </div>
              </div>
            ) : null}

            <div>
              <label htmlFor="app-motivation" className="block text-sm font-medium text-[#2D3A4F]">
                {ar ? "نبذة مهنية / الدافع (اختياري)" : "Présentation & motivation (optionnel)"}
              </label>
              <textarea
                id="app-motivation"
                rows={3}
                value={newMotivation}
                onChange={(e) => setNewMotivation(e.target.value)}
                className="mt-1 w-full rounded-[9px] border border-[#C9D2DF] p-3 text-sm text-[#0B172A] focus:border-[#2559D6] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={busyAction === "create" || isPreviewReadOnly}
                className="inline-flex min-h-11 items-center gap-2 rounded-[9px] bg-[#2559D6] px-5 py-2.5 text-sm font-semibold text-white transition-transform duration-150 hover:bg-[#1745B8] active:scale-[0.98] disabled:opacity-50"
              >
                <span>
                  {busyAction === "create"
                    ? ar
                      ? "جاري الإنشاء..."
                      : "Création..."
                    : ar
                      ? "إنشاء ملف الترشح"
                      : "Créer mon dossier"}
                </span>
                <DirectionalIcon icon={ArrowRight} size={16} />
              </button>

              {activeApplication ? (
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="min-h-11 rounded-[9px] border border-[#C9D2DF] px-4 py-2.5 text-sm font-semibold text-[#2D3A4F] hover:bg-[#F1F4F8]"
                >
                  {ar ? "إلغاء" : "Annuler"}
                </button>
              ) : null}
            </div>
          </form>
        </section>
      ) : null}

      {/* Active / latest application details */}
      {activeApplication && !showCreateForm ? (
        <div className="space-y-6">
          {/* Next action summary banner */}
          <section
            aria-label={ar ? "ملخص الحالة" : "État de la candidature"}
            className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F0F6FF] px-3 py-1 text-xs font-semibold text-[#2559D6]">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{statusLabel(activeApplication.status)}</span>
                  </span>
                  <span className="rounded-full bg-[#F1F4F8] px-3 py-1 text-xs font-medium text-[#2D3A4F]">
                    {activeApplication.target}
                    {activeApplication.specialistCategory ? ` · ${activeApplication.specialistCategory}` : ""}
                  </span>
                  <span className="rounded-full bg-[#F6F3EE] px-3 py-1 text-xs font-medium text-[#2D3A4F]">
                    {activeApplication.path === "EQUIVALENCE"
                      ? ar
                        ? "مسار المعادلة"
                        : "Voie Équivalence"
                      : ar
                        ? "مسار التكوين"
                        : "Voie Parcours"}
                  </span>
                </div>
                <p className="mt-3 text-sm font-medium text-[#0B172A]">
                  {nextActionSummary(activeApplication)}
                </p>
              </div>

              {["DRAFT", "SUBMITTED", "DOCUMENTS_REVIEW", "EXAM", "INTERVIEW", "DECISION"].includes(
                activeApplication.status,
              ) && !isPreviewReadOnly ? (
                <button
                  type="button"
                  onClick={() => {
                    setWithdrawTargetId(activeApplication.id);
                    withdrawDialogRef.current?.showModal();
                  }}
                  className="min-h-11 rounded-[9px] border border-[#FECACA] bg-white px-3.5 py-2 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]"
                >
                  {ar ? "سحب الطلب" : "Retirer la candidature"}
                </button>
              ) : null}
            </div>

            {/* Stepper */}
            {activeApplication.status !== "WITHDRAWN" ? (
              <ol className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                {steps.map((step, idx) => {
                  const currentIdx = STEP_INDEX[activeApplication.status];
                  const done =
                    activeApplication.status === "APPROVED" || idx < currentIdx;
                  const current = idx === currentIdx && activeApplication.status !== "APPROVED";
                  return (
                    <li
                      key={step.key}
                      className={`flex items-center gap-2 rounded-[9px] border px-3 py-2.5 text-xs font-semibold ${
                        done
                          ? "border-[#A7F3D0] bg-[#EAF6F1] text-[#14765A]"
                          : current
                            ? "border-[#2559D6] bg-[#F0F6FF] text-[#2559D6]"
                            : "border-[#DFE5EE] bg-[#F8FAFC] text-[#68758A]"
                      }`}
                    >
                      {done ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      ) : current ? (
                        <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <span
                          className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-current text-[10px]"
                          aria-hidden="true"
                        >
                          {idx + 1}
                        </span>
                      )}
                      <span>{ar ? step.ar : en ? step.en : step.fr}</span>
                    </li>
                  );
                })}
              </ol>
            ) : null}

            {/* Decision info if approved or rejected */}
            {activeApplication.status === "APPROVED" && activeApplication.decidedLevel ? (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#A7F3D0] bg-[#EAF6F1] p-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#14765A]">
                    {ar ? "المستوى الممنوح" : "Niveau attribué"}
                  </p>
                  <p className="mt-0.5 text-base font-bold text-[#0B172A]">
                    {
                      PRACTITIONER_LEVEL_LABELS[
                        activeApplication.decidedLevel as 1 | 2 | 3
                      ][ar ? "ar" : en ? "en" : "fr"]
                    }
                  </p>
                </div>
                <Link
                  href={activeApplication.target === "AVS" ? `/${locale}/avs` : `/${locale}/specialistes`}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-[8px] bg-[#14765A] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-95"
                >
                  <span>{ar ? "عرض ملفي في الدليل" : "Voir mon profil public"}</span>
                  <DirectionalIcon icon={ArrowRight} size={14} />
                </Link>
              </div>
            ) : null}

            {activeApplication.status === "REJECTED" && activeApplication.decisionReason ? (
              <div className="mt-5 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C]">
                <strong>{ar ? "سبب الرفض:" : "Motif du refus :"}</strong> {activeApplication.decisionReason}
              </div>
            ) : null}
          </section>

          {/* Exam step card */}
          {["EXAM", "INTERVIEW", "DECISION", "APPROVED"].includes(activeApplication.status) ||
          activeApplication.assignedAssessment ? (
            <section
              aria-labelledby="exam-step-heading"
              className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 id="exam-step-heading" className="text-base font-bold text-[#0B172A]">
                    {ar ? "الامتحان التقييمي" : "Évaluation en ligne"}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#68758A]">
                    {activeApplication.path === "TRACK"
                      ? ar
                        ? "يتم احتساب نتيجة الامتحان النهائي للمسار التكويني تلقائياً."
                        : "Le résultat de l’examen final de votre parcours est réutilisé automatiquement."
                      : ar
                        ? "امتحان المعادلة المعيّن من لجنة التحقق."
                        : "Évaluation assignée dans le cadre de la voie par équivalence."}
                  </p>
                </div>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    activeApplication.examStatus === "PASSED"
                      ? "bg-[#EAF6F1] text-[#14765A]"
                      : activeApplication.examStatus === "FAILED"
                        ? "bg-[#FEF2F2] text-[#B91C1C]"
                        : "bg-[#F1F4F8] text-[#2D3A4F]"
                  }`}
                >
                  {activeApplication.examStatus === "PASSED"
                    ? ar
                      ? "ناجح"
                      : "Réussi"
                    : activeApplication.examStatus === "FAILED"
                      ? ar
                        ? "غير ناجح"
                        : "Échoué"
                      : activeApplication.examStatus === "ASSIGNED"
                        ? ar
                          ? "مُعيّن"
                          : "Assigné"
                        : ar
                          ? "قيد الانتظار"
                          : "En attente"}
                  {activeApplication.examScorePercent !== null ? ` (${activeApplication.examScorePercent}%)` : ""}
                </span>
              </div>

              {activeApplication.assignedAssessment && activeApplication.examStatus !== "PASSED" ? (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#DFE5EE] bg-[#F8FAFC] p-4">
                  <div>
                    <p className="text-sm font-semibold text-[#0B172A]">
                      {ar ? activeApplication.assignedAssessment.titleAr : activeApplication.assignedAssessment.titleFr}
                    </p>
                    <p className="text-xs text-[#68758A]">
                      {ar
                        ? `عتبة النجاح: ${activeApplication.assignedAssessment.passingScore}%`
                        : `Seuil de réussite : ${activeApplication.assignedAssessment.passingScore}%`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Link
                      href={`/${locale}/apprendre/${activeApplication.assignedAssessment.courseSlug}/quiz/${activeApplication.assignedAssessment.id}`}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-[9px] bg-[#2559D6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1745B8]"
                    >
                      <span>{ar ? "اجتياز الامتحان" : "Passer l’examen"}</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                    <button
                      type="button"
                      disabled={busyAction === "verify-exam" || isPreviewReadOnly}
                      onClick={() => handleVerifyExam(activeApplication.id)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-[9px] border border-[#C9D2DF] bg-white px-3.5 py-2 text-xs font-semibold text-[#0B172A] hover:bg-[#F1F4F8] disabled:opacity-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{ar ? "التحقق من النتيجة" : "Vérifier mon résultat"}</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {/* Interview card */}
          {activeApplication.interview &&
          ["INTERVIEW", "DECISION", "APPROVED"].includes(activeApplication.status) ? (
            <section
              aria-labelledby="interview-step-heading"
              className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="interview-step-heading" className="text-base font-bold text-[#0B172A]">
                  {ar ? "المقابلة عن بُعد" : "Entretien vidéo"}
                </h2>
                <span className="rounded-full bg-[#F1F4F8] px-3 py-1 text-xs font-semibold text-[#2D3A4F]">
                  {activeApplication.interview.interviewStatus}
                  {activeApplication.interview.interviewScore !== null
                    ? ` · ${activeApplication.interview.interviewScore}/100`
                    : ""}
                </span>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="flex items-center gap-2.5 rounded-[9px] border border-[#DFE5EE] p-3 text-sm">
                  <Calendar className="h-4 w-4 shrink-0 text-[#2559D6]" aria-hidden="true" />
                  <div>
                    <span className="block text-xs text-[#68758A]">
                      {ar ? "الموعد المبرمج" : "Date et heure (Tunis)"}
                    </span>
                    <span className="font-semibold text-[#0B172A]">
                      {formatDateTimeLocal(activeApplication.interview.interviewScheduledAt, locale)}
                    </span>
                  </div>
                </div>

                {activeApplication.interview.interviewVideoUrl ? (
                  <div className="flex items-center justify-between gap-2 rounded-[9px] border border-[#DFE5EE] p-3 text-sm">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Video className="h-4 w-4 shrink-0 text-[#2559D6]" aria-hidden="true" />
                      <span className="truncate text-xs font-medium text-[#2D3A4F]">
                        {activeApplication.interview.interviewVideoUrl}
                      </span>
                    </div>
                    <a
                      href={activeApplication.interview.interviewVideoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-[8px] bg-[#2559D6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1745B8]"
                    >
                      <span>{ar ? "دخول" : "Rejoindre"}</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}

          {/* Documents section */}
          <section
            aria-labelledby="docs-heading"
            className="rounded-[12px] border border-[#DFE5EE] bg-white p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="docs-heading" className="text-base font-bold text-[#0B172A]">
                  {ar ? "الوثائق المرفقة (تخزين خاص وآمن)" : "Pièces justificatives (stockage privé)"}
                </h2>
                <p className="mt-0.5 text-xs text-[#68758A]">
                  {ar
                    ? "الصيغ المقبولة: PDF أو JPEG أو PNG (الحد الأقصى 10 ميغابايت لكل ملف). الوثائق سرية ولا تُنشر أبداً."
                    : "Formats autorisés : PDF, JPEG, PNG (max 10 Mo). Vos documents restent strictement privés."}
                </p>
              </div>

              {activeApplication.status === "DRAFT" && !isPreviewReadOnly ? (
                <button
                  type="button"
                  disabled={busyAction === "submit"}
                  onClick={() => handleSubmitApplication(activeApplication.id)}
                  className="inline-flex min-h-11 items-center gap-2 rounded-[9px] bg-[#14765A] px-4 py-2.5 text-sm font-semibold text-white transition-transform duration-150 hover:opacity-95 active:scale-[0.98] disabled:opacity-50"
                >
                  <span>
                    {busyAction === "submit"
                      ? ar
                        ? "جاري الإرسال..."
                        : "Envoi..."
                      : ar
                        ? "تقديم طلبي"
                        : "Soumettre ma candidature"}
                  </span>
                  <DirectionalIcon icon={ArrowRight} size={16} />
                </button>
              ) : null}
            </div>

            {/* Upload form when status allows uploading */}
            {["DRAFT", "SUBMITTED", "DOCUMENTS_REVIEW"].includes(activeApplication.status) && !isPreviewReadOnly ? (
              <div className="mt-5 rounded-[10px] border border-[#DFE5EE] bg-[#F8FAFC] p-4 space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="doc-type-select" className="block text-xs font-semibold text-[#2D3A4F]">
                      {ar ? "نوع الوثيقة" : "Type de document"}
                    </label>
                    <select
                      id="doc-type-select"
                      value={docType}
                      onChange={(e) => setDocType(e.target.value as ApplicationDocumentType)}
                      className="mt-1 min-h-11 w-full rounded-[9px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A]"
                    >
                      {DOCUMENT_TYPES.map((dt) => (
                        <option key={dt} value={dt}>
                          {DOCUMENT_TYPE_LABELS[dt][ar ? "ar" : en ? "en" : "fr"]}
                        </option>
                      ))}
                    </select>
                  </div>

                  {docType === "CRIMINAL_RECORD_B3" ? (
                    <>
                      <div>
                        <label htmlFor="b3-issued" className="block text-xs font-semibold text-[#2D3A4F]">
                          {ar ? "تاريخ الإصدار" : "Date d’émission"}
                        </label>
                        <input
                          id="b3-issued"
                          type="date"
                          value={docIssuedAt}
                          onChange={(e) => setDocIssuedAt(e.target.value)}
                          className="mt-1 min-h-11 w-full rounded-[9px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A]"
                        />
                      </div>
                      <div>
                        <label htmlFor="b3-expires" className="block text-xs font-semibold text-[#2D3A4F]">
                          {ar ? "تاريخ انتهاء الصلاحية" : "Date d’expiration"}
                        </label>
                        <input
                          id="b3-expires"
                          type="date"
                          value={docExpiresAt}
                          onChange={(e) => setDocExpiresAt(e.target.value)}
                          className="mt-1 min-h-11 w-full rounded-[9px] border border-[#C9D2DF] bg-white px-3 text-sm text-[#0B172A]"
                        />
                      </div>
                    </>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[9px] border border-[#2559D6] bg-white px-4 py-2 text-sm font-semibold text-[#2559D6] hover:bg-[#F0F6FF]">
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    <span>{ar ? "اختيار ملف للتحميل" : "Choisir un fichier (PDF / Image)"}</span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        performUploadWithProgress({
                          applicationId: activeApplication.id,
                          type: docType,
                          file,
                        });
                      }}
                    />
                  </label>

                  {uploadProgress !== null ? (
                    <div className="flex min-w-[180px] flex-1 items-center gap-2">
                      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#DFE5EE]">
                        <div
                          className="h-full bg-[#2559D6] transition-all duration-150"
                          style={{ width: `${uploadProgress}%` }}
                        />
                      </div>
                      <span className="text-xs font-semibold tabular-nums text-[#2559D6]">
                        {uploadProgress}%
                      </span>
                    </div>
                  ) : null}
                </div>

                {uploadError ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                    <span>{uploadError}</span>
                    {failedUploadPayload ? (
                      <button
                        type="button"
                        onClick={() => performUploadWithProgress(failedUploadPayload)}
                        className="inline-flex min-h-9 items-center gap-1 rounded-[7px] bg-[#B91C1C] px-2.5 py-1 font-semibold text-white"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{ar ? "إعادة المحاولة" : "Réessayer"}</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Hidden replacement input */}
            <input
              ref={replaceInputRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file || !replacingDoc || !activeApplication) return;
                performUploadWithProgress({
                  applicationId: activeApplication.id,
                  type: replacingDoc.type,
                  file,
                  replaceDocumentId: replacingDoc.id,
                });
              }}
            />

            {/* Uploaded documents list */}
            {activeApplication.documents.length === 0 ? (
              <div className="mt-5 rounded-[10px] border border-dashed border-[#C9D2DF] p-6 text-center text-sm text-[#68758A]">
                {ar
                  ? "لم يتم إرفاق أي وثيقة بعد."
                  : "Aucun document déposé pour le moment."}
              </div>
            ) : (
              <ul className="mt-5 divide-y divide-[#DFE5EE] rounded-[10px] border border-[#DFE5EE]">
                {activeApplication.documents.map((doc) => (
                  <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-[#2559D6]" aria-hidden="true" />
                        <span className="text-sm font-semibold text-[#0B172A]">
                          {DOCUMENT_TYPE_LABELS[doc.type][ar ? "ar" : en ? "en" : "fr"]}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            doc.status === "ACCEPTED"
                              ? "bg-[#EAF6F1] text-[#14765A]"
                              : doc.status === "REJECTED"
                                ? "bg-[#FEF2F2] text-[#B91C1C]"
                                : "bg-[#F1F4F8] text-[#2D3A4F]"
                          }`}
                        >
                          {doc.status === "ACCEPTED" ? (
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          ) : doc.status === "REJECTED" ? (
                            <XCircle className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <Clock className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>
                            {doc.status === "ACCEPTED"
                              ? ar
                                ? "مقبولة"
                                : "Accepté"
                              : doc.status === "REJECTED"
                                ? ar
                                  ? "مرفوضة"
                                  : "Refusé"
                                : ar
                                  ? "قيد المراجعة"
                                  : "En attente"}
                          </span>
                        </span>
                      </div>
                      <p className="truncate text-xs text-[#68758A]">
                        {doc.originalName} · {formatBytes(doc.size, locale)}
                        {doc.expiresAt
                          ? ` · ${ar ? "ينتهي:" : "Expire le"} ${formatDateLocal(doc.expiresAt, locale)}`
                          : ""}
                      </p>
                      {doc.status === "REJECTED" && doc.reason ? (
                        <p className="text-xs font-medium text-[#B91C1C]">
                          {ar ? "السبب:" : "Motif :"} {doc.reason}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`/api/practitioner-applications/documents/${doc.id}/file`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-10 items-center gap-1 rounded-[8px] border border-[#C9D2DF] px-3 py-1.5 text-xs font-semibold text-[#0B172A] hover:bg-[#F1F4F8]"
                      >
                        <span>{ar ? "عرض" : "Consulter"}</span>
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>

                      {doc.status === "REJECTED" &&
                      ["DRAFT", "SUBMITTED", "DOCUMENTS_REVIEW"].includes(activeApplication.status) &&
                      !isPreviewReadOnly ? (
                        <button
                          type="button"
                          onClick={() => {
                            setReplacingDoc({ id: doc.id, type: doc.type });
                            replaceInputRef.current?.click();
                          }}
                          className="inline-flex min-h-10 items-center gap-1 rounded-[8px] bg-[#2559D6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1745B8]"
                        >
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{ar ? "تعويض الملف" : "Remplacer"}</span>
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}

      {/* Withdraw confirmation modal */}
      <dialog
        ref={withdrawDialogRef}
        aria-labelledby="withdraw-dialog-title"
        className="m-auto w-full max-w-md rounded-[14px] border border-[#DFE5EE] bg-white p-6 shadow-xl backdrop:bg-black/40"
      >
        <h3 id="withdraw-dialog-title" className="text-lg font-bold text-[#0B172A]">
          {ar ? "تأكيد سحب الطلب" : "Confirmer le retrait"}
        </h3>
        <p className="mt-2 text-sm text-[#475569]">
          {ar
            ? "هل أنت متأكد من سحب طلب الترشح؟ سيتم الاحتفاظ بالوثائق مؤقتاً وفق سياسة الحفظ ثم حذفها تلقائياً."
            : "Voulez-vous vraiment retirer votre candidature ? Vos pièces seront purgées conformément à notre politique de rétention."}
        </p>
        <div className="mt-5 flex justify-end gap-3">
          <button
            type="button"
            onClick={() => withdrawDialogRef.current?.close()}
            className="min-h-11 rounded-[9px] border border-[#C9D2DF] px-4 py-2 text-sm font-semibold text-[#2D3A4F]"
          >
            {ar ? "إلغاء" : "Annuler"}
          </button>
          <button
            type="button"
            disabled={busyAction === "withdraw"}
            onClick={handleConfirmWithdraw}
            className="min-h-11 rounded-[9px] bg-[#B91C1C] px-4 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-50"
          >
            {ar ? "تأكيد السحب" : "Confirmer le retrait"}
          </button>
        </div>
      </dialog>
    </div>
  );
}
