"use client";

import { useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Filter,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import {
  DOCUMENT_TYPE_LABELS,
  PRACTITIONER_LEVEL_LABELS,
  type ApplicationDocumentType,
  type ApplicationPath,
  type ApplicationStatus,
  type PractitionerLevelNumber,
  type PractitionerTarget,
} from "@/server/practitioner-applications/constants";
import { AdminFilterSheet } from "@/components/admin/AdminFilterSheet";
import type { Locale } from "@/types";

export type AdminBoardApplication = {
  id: string;
  userId: string;
  target: PractitionerTarget;
  specialistCategory: string | null;
  path: ApplicationPath;
  status: ApplicationStatus;
  documentsStatus: string;
  examStatus: string;
  interviewStatus: string;
  equivalenceAssessmentId: string | null;
  examScorePercent: number | null;
  submittedAt: string | null;
  decidedAt: string | null;
  decidedLevel: number | null;
  decisionReason: string | null;
  updatedAt: string;
  applicantName: string;
  applicantEmail: string;
  applicantPhone: string | null;
  waitingDays: number;
  documentCounts: {
    total: number;
    pending: number;
    accepted: number;
    rejected: number;
  };
  interview: {
    id: string;
    status: string;
    score: number | null;
    scheduledAt: string | null;
    videoUrl: string | null;
    notes: string | null;
  } | null;
};

export type AdminBoardApproval = {
  id: string;
  userId: string;
  target: PractitionerTarget;
  status: "ACTIVE" | "RENEWAL_DUE" | "SUSPENDED";
  approvedAt: string;
  renewalDueAt: string;
  b3ExpiresAt: string | null;
  suspensionReason: string | null;
  userName: string;
  userEmail: string;
  profileSlug: string | null;
  profileVisible: boolean | null;
  profileVerificationStatus: string | null;
  level: PractitionerLevelNumber | null;
  levelLabelFr: string | null;
  levelLabelAr: string | null;
  daysUntilRenewal: number;
  isDueWithin30Days: boolean;
  isB3Expired: boolean;
};

export type AdminBoardAssessment = {
  id: string;
  titleFr: string;
  titleAr: string;
  passingScore: number;
  courseTitleFr: string;
  courseTitleAr: string;
};

export type AdminBoardData = {
  applications: AdminBoardApplication[];
  approvals: AdminBoardApproval[];
  assessments: AdminBoardAssessment[];
};

type ApplicationDetailPayload = {
  application: AdminBoardApplication & {
    cityFr: string | null;
    cityAr: string | null;
    governorateFr: string | null;
    governorateAr: string | null;
    motivation: string | null;
    equivalenceDiplomaTitle: string | null;
    equivalenceInstitution: string | null;
  };
  applicant: { id: string; name: string; email: string; phone: string | null };
  documents: Array<{
    id: string;
    type: ApplicationDocumentType;
    originalName: string;
    mime: string;
    size: number;
    sha256: string;
    status: "PENDING" | "ACCEPTED" | "REJECTED";
    reason: string | null;
    issuedAt: string | null;
    expiresAt: string | null;
    deletedFromStorageAt: string | null;
    createdAt: string;
  }>;
  interview: {
    id: string;
    interviewStatus: string;
    interviewScore: number | null;
    interviewScheduledAt: string | null;
    interviewVideoUrl: string | null;
    interviewNotes: string | null;
  } | null;
  auditTrail: Array<{
    id: string;
    action: string;
    actorUserId: string | null;
    createdAt: string;
    metadata: Record<string, unknown> | null;
  }>;
};

const PIPELINE_COLUMNS: Array<{
  status: ApplicationStatus;
  fr: string;
  ar: string;
  en: string;
}> = [
  { status: "SUBMITTED", fr: "Soumises", ar: "مُقدّمة", en: "Submitted" },
  { status: "DOCUMENTS_REVIEW", fr: "Documents", ar: "الوثائق", en: "Documents" },
  { status: "EXAM", fr: "Examen", ar: "الامتحان", en: "Exam" },
  { status: "INTERVIEW", fr: "Entretien", ar: "المقابلة", en: "Interview" },
  { status: "DECISION", fr: "Décision", ar: "القرار", en: "Decision" },
];

function formatDate(iso: string | null | undefined, locale: Locale): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-TN" : locale === "en" ? "en-GB" : "fr-TN", {
    dateStyle: "medium",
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

export function AdminVerificationBoard({
  locale,
  initialData,
  currentAdminUserId = "",
}: {
  locale: Locale;
  initialData: AdminBoardData;
  currentAdminUserId?: string;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const ownAppBadgeLabel = ar ? "طلبك" : en ? "Your application" : "Votre candidature";
  const ownAppReason = ar
    ? "لا يمكن معالجة أو اعتماد طلبكم الخاص. يتولى مسؤول تحقق آخر ذلك."
    : en
      ? "Conflict of interest: another verification admin must review or approve your application."
      : "Vous ne pouvez pas instruire ni approuver votre propre candidature. Un autre administrateur de vérification doit s’en charger.";
  const [data, setData] = useState<AdminBoardData>(initialData);
  const [activeTab, setActiveTab] = useState<"pipeline" | "renewals" | "approvals" | "history">("pipeline");

  // Filters
  const [targetFilter, setTargetFilter] = useState<"ALL" | PractitionerTarget>("ALL");
  const [pathFilter, setPathFilter] = useState<"ALL" | ApplicationPath>("ALL");
  const [waitingFilter, setWaitingFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  // Detail modal state
  const detailDialogRef = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<ApplicationDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [boardMessage, setBoardMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Document open & rejection inputs
  const [openReason, setOpenReason] = useState(
    ar ? "مراجعة ملف الترشح" : "Vérification dossier candidature",
  );
  const [signedLinks, setSignedLinks] = useState<Record<string, { url: string; expiresAt: string }>>({});
  const [docRejectReasons, setDocRejectReasons] = useState<Record<string, string>>({});

  // Exam & interview & decision form state
  const [selectedAssessmentId, setSelectedAssessmentId] = useState(
    initialData.assessments[0]?.id ?? "",
  );
  const [interviewStatus, setInterviewStatus] = useState<"SCHEDULED" | "PASSED" | "FAILED">("PASSED");
  const [interviewDate, setInterviewDate] = useState("");
  const [interviewVideoUrl, setInterviewVideoUrl] = useState("https://meet.jit.si/anei-verification-entretien");
  const [interviewScore, setInterviewScore] = useState("85");
  const [interviewNotes, setInterviewNotes] = useState("");
  const [approveLevel, setApproveLevel] = useState<PractitionerLevelNumber>(2);
  const [approveReason, setApproveReason] = useState("");
  const [rejectReason, setRejectReason] = useState("");

  // Suspension & level management on approvals tab
  const [suspendTarget, setSuspendTarget] = useState<AdminBoardApproval | null>(null);
  const [suspendReason, setSuspendReason] = useState("");
  const [suspendedBookingsNotice, setSuspendedBookingsNotice] = useState<
    Array<{
      id: string;
      parentName: string;
      childName: string;
      requestedDate: string;
      requestedTimeSlot: string;
      status: string;
    }> | null
  >(null);
  const [levelEditTarget, setLevelEditTarget] = useState<AdminBoardApproval | null>(null);
  const [levelEditValue, setLevelEditValue] = useState<PractitionerLevelNumber>(2);
  const [levelEditReason, setLevelEditReason] = useState("");

  async function refreshBoard() {
    const res = await fetch("/api/admin/practitioner-applications", { cache: "no-store" });
    if (!res.ok) return;
    const json = await res.json();
    if (json.ok) {
      setData({
        applications: json.applications,
        approvals: json.approvals,
        assessments: json.assessments,
      });
    }
  }

  async function openDetail(applicationId: string, opts?: { preserveSignedLinks?: boolean }) {
    setDetailLoading(true);
    setBoardMessage(null);
    if (!opts?.preserveSignedLinks) {
      setSignedLinks({});
    }
    if (detailDialogRef.current && !detailDialogRef.current.open) {
      detailDialogRef.current.showModal();
    }
    try {
      const res = await fetch(`/api/admin/practitioner-applications/${applicationId}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setBoardMessage({
          kind: "error",
          text: ar ? "تعذر تحميل تفاصيل الملف." : "Impossible de charger le dossier.",
        });
        return;
      }
      const json = (await res.json()) as { ok: boolean } & ApplicationDetailPayload;
      if (json.ok) {
        setDetail(json);
        if (json.application.equivalenceAssessmentId) {
          setSelectedAssessmentId(json.application.equivalenceAssessmentId);
        }
        if (json.interview) {
          if (
            json.interview.interviewStatus === "SCHEDULED" ||
            json.interview.interviewStatus === "PASSED" ||
            json.interview.interviewStatus === "FAILED"
          ) {
            setInterviewStatus(json.interview.interviewStatus);
          }
          if (json.interview.interviewVideoUrl) setInterviewVideoUrl(json.interview.interviewVideoUrl);
          if (json.interview.interviewScore !== null) setInterviewScore(String(json.interview.interviewScore));
          if (json.interview.interviewNotes) setInterviewNotes(json.interview.interviewNotes);
        }
      }
    } finally {
      setDetailLoading(false);
    }
  }

  const isOwnDetail = Boolean(currentAdminUserId && detail?.application.userId === currentAdminUserId);

  const filteredApplications = useMemo(() => {
    const qLower = searchQuery.trim().toLowerCase();
    const minDays = waitingFilter === "ALL" ? 0 : Number(waitingFilter);
    return data.applications.filter((app) => {
      if (targetFilter !== "ALL" && app.target !== targetFilter) return false;
      if (pathFilter !== "ALL" && app.path !== pathFilter) return false;
      if (minDays > 0 && app.waitingDays < minDays) return false;
      if (qLower) {
        const hay = `${app.applicantName} ${app.applicantEmail} ${app.specialistCategory ?? ""}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [data.applications, targetFilter, pathFilter, waitingFilter, searchQuery]);

  const renewalsList = useMemo(
    () =>
      data.approvals.filter(
        (a) => a.status === "RENEWAL_DUE" || a.isDueWithin30Days || a.isB3Expired,
      ),
    [data.approvals],
  );

  const historyApps = useMemo(
    () =>
      filteredApplications.filter((a) =>
        ["APPROVED", "REJECTED", "WITHDRAWN"].includes(a.status),
      ),
    [filteredApplications],
  );

  const openPipelineCount = useMemo(
    () =>
      data.applications.filter((a) =>
        ["SUBMITTED", "DOCUMENTS_REVIEW", "EXAM", "INTERVIEW", "DECISION"].includes(a.status),
      ).length,
    [data.applications],
  );

  async function handleOpenSignedDocument(applicationId: string, docId: string) {
    setBusyAction(`open-${docId}`);
    setBoardMessage(null);
    try {
      const res = await fetch(
        `/api/admin/practitioner-applications/${applicationId}/documents/${docId}/open-url`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: openReason.trim() || "Vérification dossier" }),
        },
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBoardMessage({
          kind: "error",
          text: ar ? "تعذر إنشاء الرابط المؤقت." : "Impossible de générer l’URL signée.",
        });
        return;
      }
      setSignedLinks((prev) => ({
        ...prev,
        [docId]: { url: json.signedUrl, expiresAt: json.expiresAt },
      }));
      await openDetail(applicationId, { preserveSignedLinks: true });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReviewDocument(
    applicationId: string,
    docId: string,
    decision: "ACCEPTED" | "REJECTED",
  ) {
    const reason = docRejectReasons[docId]?.trim() || "";
    if (decision === "REJECTED" && reason.length < 3) {
      setBoardMessage({
        kind: "error",
        text: ar ? "يرجى إدخال سبب الرفض (3 أحرف على الأقل)." : "Saisissez un motif de refus (3 caractères min.).",
      });
      return;
    }
    setBusyAction(`review-${docId}`);
    setBoardMessage(null);
    try {
      const res = await fetch(
        `/api/admin/practitioner-applications/${applicationId}/documents/${docId}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision, reason: reason || null }),
        },
      );
      if (res.ok) {
        await Promise.all([refreshBoard(), openDetail(applicationId)]);
      } else {
        const json = await res.json().catch(() => ({}));
        setBoardMessage({ kind: "error", text: json.error || "Erreur" });
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAdvance(
    applicationId: string,
    toStatus: "DOCUMENTS_REVIEW" | "EXAM" | "INTERVIEW" | "DECISION",
  ) {
    setBusyAction(`advance-${toStatus}`);
    setBoardMessage(null);
    try {
      const res = await fetch(`/api/admin/practitioner-applications/${applicationId}/advance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toStatus }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBoardMessage({
          kind: "error",
          text: `${ar ? "لا يمكن الانتقال:" : "Transition impossible :"} ${json.error}`,
        });
        return;
      }
      await Promise.all([refreshBoard(), openDetail(applicationId)]);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAssignOrSyncExam(applicationId: string, action: "assign" | "sync") {
    setBusyAction(`exam-${action}`);
    setBoardMessage(null);
    try {
      const res = await fetch(`/api/admin/practitioner-applications/${applicationId}/assign-exam`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "assign"
            ? { action: "assign", assessmentId: selectedAssessmentId }
            : { action: "sync" },
        ),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBoardMessage({ kind: "error", text: json.error || "Erreur" });
        return;
      }
      await Promise.all([refreshBoard(), openDetail(applicationId)]);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveInterview(applicationId: string) {
    setBusyAction("interview");
    setBoardMessage(null);
    try {
      const parsedScore = interviewScore.trim() ? Number(interviewScore) : null;
      const res = await fetch(`/api/admin/practitioner-applications/${applicationId}/interview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          interviewStatus,
          scheduledAt: interviewDate ? new Date(interviewDate).toISOString() : null,
          videoUrl: interviewVideoUrl.trim() || null,
          score: parsedScore,
          notes: interviewNotes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBoardMessage({ kind: "error", text: json.error || "Erreur" });
        return;
      }
      await Promise.all([refreshBoard(), openDetail(applicationId)]);
      setBoardMessage({
        kind: "ok",
        text: ar ? "تم حفظ معطيات المقابلة." : "Entretien enregistré.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleApprove(applicationId: string) {
    setBusyAction("approve");
    setBoardMessage(null);
    try {
      const res = await fetch(`/api/admin/practitioner-applications/${applicationId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "APPROVE",
          level: approveLevel,
          reason: approveReason.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBoardMessage({ kind: "error", text: json.error || "Erreur" });
        return;
      }
      await Promise.all([refreshBoard(), openDetail(applicationId)]);
      setBoardMessage({
        kind: "ok",
        text: ar
          ? "تمت الموافقة وتفعيل حساب الممارس وظهوره في الدليل."
          : "Candidature approuvée : persona activé et fiche publiée dans l’annuaire.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReject(applicationId: string) {
    if (rejectReason.trim().length < 3) {
      setBoardMessage({
        kind: "error",
        text: ar ? "يرجى كتابة سبب الرفض." : "Un motif de refus est requis.",
      });
      return;
    }
    setBusyAction("reject");
    setBoardMessage(null);
    try {
      const res = await fetch(`/api/admin/practitioner-applications/${applicationId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "REJECT", reason: rejectReason.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBoardMessage({ kind: "error", text: json.error || "Erreur" });
        return;
      }
      await Promise.all([refreshBoard(), openDetail(applicationId)]);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSuspendApproval() {
    if (!suspendTarget || suspendReason.trim().length < 3) return;
    setBusyAction("suspend");
    setBoardMessage(null);
    try {
      const res = await fetch(`/api/admin/practitioner-approvals/${suspendTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SUSPEND", reason: suspendReason.trim() }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setSuspendedBookingsNotice(json.existingBookings ?? []);
        setSuspendTarget(null);
        setSuspendReason("");
        await refreshBoard();
        setBoardMessage({
          kind: "ok",
          text: ar
            ? "تم تعليق الممارس وإخفاء ملفه من الدليل مع إبقاء المواعيد القائمة للمراجعة اليدوية."
            : "Praticien suspendu, profil masqué et réservations existantes listées sans annulation automatique.",
        });
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUpdateLevel() {
    if (!levelEditTarget || levelEditReason.trim().length < 3) return;
    setBusyAction("set-level");
    try {
      const res = await fetch(`/api/admin/practitioner-approvals/${levelEditTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SET_LEVEL",
          level: levelEditValue,
          reason: levelEditReason.trim(),
        }),
      });
      if (res.ok) {
        setLevelEditTarget(null);
        setLevelEditReason("");
        await refreshBoard();
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRenewApproval(approvalId: string) {
    setBusyAction(`renew-${approvalId}`);
    try {
      const res = await fetch(`/api/admin/practitioner-approvals/${approvalId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RENEW" }),
      });
      if (res.ok) {
        await refreshBoard();
      }
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Compact KPI strip */}
      <section aria-label={ar ? "مؤشرات التحقق" : "Indicateurs de vérification"} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-[10px] border border-[#DFE5EE] bg-white p-4">
          <p className="text-xs font-medium text-[#68758A]">
            {ar ? "طلبات قيد المعالجة" : "Dossiers en cours"}
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#0B172A]">{openPipelineCount}</p>
        </div>
        <div className="rounded-[10px] border border-[#DFE5EE] bg-white p-4">
          <p className="text-xs font-medium text-[#68758A]">
            {ar ? "ممارسون معتمدون" : "Praticiens actifs"}
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#14765A]">
            {data.approvals.filter((a) => a.status === "ACTIVE").length}
          </p>
        </div>
        <div className="rounded-[10px] border border-[#DFE5EE] bg-white p-4">
          <p className="text-xs font-medium text-[#68758A]">
            {ar ? "تجديدات مستحقة ≤ 30 يوم" : "Renouvellements ≤ 30 j"}
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#B45309]">{renewalsList.length}</p>
        </div>
        <div className="rounded-[10px] border border-[#DFE5EE] bg-white p-4">
          <p className="text-xs font-medium text-[#68758A]">
            {ar ? "اعتمادات معلقة" : "Suspendus"}
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#B91C1C]">
            {data.approvals.filter((a) => a.status === "SUSPENDED").length}
          </p>
        </div>
      </section>

      {boardMessage ? (
        <div
          role="status"
          className={`rounded-[10px] border px-4 py-3 text-sm ${
            boardMessage.kind === "ok"
              ? "border-[#A7F3D0] bg-[#EAF6F1] text-[#14765A]"
              : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
          }`}
        >
          {boardMessage.text}
        </div>
      ) : null}

      {suspendedBookingsNotice && suspendedBookingsNotice.length > 0 ? (
        <div className="rounded-[10px] border border-[#FCD34D] bg-[#FFFBEB] p-4 text-sm text-[#92400E]">
          <p className="font-semibold">
            {ar
              ? "المواعيد القائمة للممارس المعلق (لم يتم إلغاؤها تلقائياً — يرجى متابعتها):"
              : "Réservations actives à traiter manuellement (aucune annulation automatique) :"}
          </p>
          <ul className="mt-2 list-disc ps-5 text-xs space-y-1">
            {suspendedBookingsNotice.map((b) => (
              <li key={b.id}>
                {b.parentName} / {b.childName} — {b.requestedDate} ({b.requestedTimeSlot}) [{b.status}]
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Navigation Tabs */}
      <div
        role="tablist"
        aria-label={ar ? "أقسام لوحة التحقق" : "Vues de vérification"}
        className="admin-tablist-scroll border-b border-[#DFE5EE] pb-3 sm:flex sm:flex-wrap sm:gap-2"
      >
        {(
          [
            { key: "pipeline", fr: "Pipeline Kanban", ar: "لوحة المتابعة", count: openPipelineCount },
            { key: "renewals", fr: "Renouvellements & B3", ar: "التجديدات وB3", count: renewalsList.length },
            { key: "approvals", fr: "Praticiens agréés", ar: "الممارسون المعتمدون", count: data.approvals.length },
            { key: "history", fr: "Historique", ar: "الأرشيف", count: historyApps.length },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            role="tab"
            type="button"
            aria-selected={activeTab === tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-[8px] px-3.5 py-2 text-xs font-semibold transition-colors ${
              activeTab === tab.key
                ? "bg-[#0B172A] text-white"
                : "border border-[#DFE5EE] bg-white text-[#2D3A4F] hover:bg-[#F1F4F8]"
            }`}
          >
            <span>{ar ? tab.ar : tab.fr}</span>
            <span className="rounded-full bg-black/10 px-2 py-0.5 text-[11px] tabular-nums">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* Filters bar for Pipeline & History */}
      {activeTab === "pipeline" || activeTab === "history" ? (
        <div className="flex flex-wrap items-center gap-2.5 rounded-[10px] border border-[#DFE5EE] bg-white p-3">
          <div className="relative min-w-[160px] flex-1 sm:order-last">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#68758A]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={ar ? "بحث بالاسم أو البريد..." : "Rechercher un candidat..."}
              className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] ps-9 pe-3 text-xs text-[#0B172A]"
            />
          </div>

          <AdminFilterSheet
            locale={locale}
            activeCount={
              (targetFilter !== "ALL" ? 1 : 0) +
              (pathFilter !== "ALL" ? 1 : 0) +
              (waitingFilter !== "ALL" ? 1 : 0)
            }
            title={ar ? "تصفية المترشحين" : "Filtrer les dossiers"}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="hidden sm:flex items-center gap-1.5 text-xs font-semibold text-[#68758A]">
                <Filter className="h-4 w-4" aria-hidden="true" />
                <span>{ar ? "تصفية:" : "Filtres :"}</span>
              </div>

              <select
                aria-label={ar ? "تصفية حسب التخصص" : "Filtrer par cible"}
                value={targetFilter}
                onChange={(e) => setTargetFilter(e.target.value as "ALL" | PractitionerTarget)}
                className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-xs font-medium text-[#0B172A] sm:w-auto"
              >
                <option value="ALL">{ar ? "كل التخصصات" : "Toutes cibles"}</option>
                <option value="AVS">AVS</option>
                <option value="SPECIALIST">{ar ? "مختص" : "Spécialiste"}</option>
              </select>

              <select
                aria-label={ar ? "تصفية حسب المسار" : "Filtrer par voie"}
                value={pathFilter}
                onChange={(e) => setPathFilter(e.target.value as "ALL" | ApplicationPath)}
                className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-xs font-medium text-[#0B172A] sm:w-auto"
              >
                <option value="ALL">{ar ? "كل المسارات" : "Toutes voies"}</option>
                <option value="TRACK">{ar ? "مسار تكويني" : "Parcours"}</option>
                <option value="EQUIVALENCE">{ar ? "معادلة" : "Équivalence"}</option>
              </select>

              <select
                aria-label={ar ? "تصفية حسب مدة الانتظار" : "Filtrer par temps d’attente"}
                value={waitingFilter}
                onChange={(e) => setWaitingFilter(e.target.value)}
                className="min-h-[44px] w-full rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-xs font-medium text-[#0B172A] sm:w-auto"
              >
                <option value="ALL">{ar ? "كل مدد الانتظار" : "Tout délai"}</option>
                <option value="3">{ar ? "> 3 أيام" : "> 3 jours"}</option>
                <option value="7">{ar ? "> 7 أيام" : "> 7 jours"}</option>
                <option value="14">{ar ? "> 14 يوماً" : "> 14 jours"}</option>
              </select>

              {(targetFilter !== "ALL" || pathFilter !== "ALL" || waitingFilter !== "ALL") ? (
                <button
                  type="button"
                  onClick={() => {
                    setTargetFilter("ALL");
                    setPathFilter("ALL");
                    setWaitingFilter("ALL");
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] border border-[#C9D2DF] px-3 text-xs font-semibold text-[#0B172A] hover:bg-[#F1F4F8]"
                >
                  {ar ? "إعادة الضبط" : "Réinitialiser"}
                </button>
              ) : null}
            </div>
          </AdminFilterSheet>
        </div>
      ) : null}

      {/* TAB 1: KANBAN PIPELINE */}
      {activeTab === "pipeline" ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          {PIPELINE_COLUMNS.map((col) => {
            const colItems = filteredApplications.filter((a) => a.status === col.status);
            return (
              <section
                key={col.status}
                aria-label={ar ? col.ar : en ? col.en : col.fr}
                className="flex flex-col rounded-[10px] border border-[#DFE5EE] bg-[#F8FAFC] p-3"
              >
                <header className="mb-3 flex items-center justify-between border-b border-[#DFE5EE] pb-2">
                  <h2 className="text-xs font-bold uppercase tracking-wide text-[#0B172A]">
                    {ar ? col.ar : en ? col.en : col.fr}
                  </h2>
                  <span className="rounded-full bg-[#0B172A] px-2 py-0.5 text-[11px] font-bold tabular-nums text-white">
                    {colItems.length}
                  </span>
                </header>

                {colItems.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#68758A]">
                    {ar ? "لا توجد طلبات" : "Aucun dossier"}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {colItems.map((item) => {
                      const isOwnCard = Boolean(currentAdminUserId && item.userId === currentAdminUserId);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => openDetail(item.id)}
                          className="w-full rounded-[9px] border border-[#DFE5EE] bg-white p-3 text-start transition-colors hover:border-[#2559D6] focus-visible:outline-2 focus-visible:outline-[#2559D6]"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <strong className="text-sm font-semibold text-[#0B172A]">
                              {item.applicantName}
                            </strong>
                            <span className="shrink-0 rounded bg-[#F1F4F8] px-1.5 py-0.5 text-[10px] font-bold text-[#2D3A4F]">
                              {item.target}
                            </span>
                          </div>
                          {isOwnCard ? (
                            <span className="mt-1 inline-flex rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                              {ownAppBadgeLabel}
                            </span>
                          ) : null}
                          <p className="mt-0.5 truncate text-xs text-[#68758A]">{item.applicantEmail}</p>
                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-[#475569]">
                            <span className="rounded bg-[#F6F3EE] px-1.5 py-0.5 font-medium">
                              {item.path === "EQUIVALENCE"
                                ? ar
                                  ? "معادلة"
                                  : "Équivalence"
                                : ar
                                  ? "مسار"
                                  : "Parcours"}
                            </span>
                            <span className="tabular-nums">
                              {item.documentCounts.accepted}/{item.documentCounts.total} docs
                            </span>
                            <span className="inline-flex items-center gap-1 tabular-nums text-[#68758A]">
                              <Clock className="h-3 w-3" aria-hidden="true" />
                              {item.waitingDays}j
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : null}

      {/* TAB 2: RENEWALS & B3 */}
      {activeTab === "renewals" ? (
        <div className="overflow-x-auto rounded-[10px] border border-[#DFE5EE] bg-white">
          <table className="admin-responsive-table w-full text-start text-sm">
            <thead className="border-b border-[#DFE5EE] bg-[#F1F4F8] text-xs font-semibold text-[#2D3A4F]">
              <tr>
                <th className="px-4 py-3 text-start">{ar ? "الممارس" : "Praticien"}</th>
                <th className="px-4 py-3 text-start">{ar ? "التخصص" : "Cible"}</th>
                <th className="px-4 py-3 text-start">{ar ? "الحالة" : "Statut"}</th>
                <th className="px-4 py-3 text-start">{ar ? "تاريخ الاستحقاق" : "Échéance"}</th>
                <th className="px-4 py-3 text-start">{ar ? "صلاحية B3" : "Expiration B3"}</th>
                <th className="px-4 py-3 text-end">{ar ? "إجراء" : "Action"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFE5EE]">
              {renewalsList.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-[#68758A]">
                    {ar ? "لا توجد تجديدات مستحقة خلال 30 يوماً." : "Aucun renouvellement dû dans les 30 prochains jours."}
                  </td>
                </tr>
              ) : (
                renewalsList.map((ap) => {
                  const isOwnApproval = Boolean(currentAdminUserId && ap.userId === currentAdminUserId);
                  return (
                    <tr key={ap.id}>
                      <td data-label={ar ? "الممارس" : "Praticien"} className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#0B172A]">
                          <span>{ap.userName}</span>
                          {isOwnApproval ? (
                            <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                              {ownAppBadgeLabel}
                            </span>
                          ) : null}
                        </div>
                        <div className="text-xs text-[#68758A]">{ap.userEmail}</div>
                      </td>
                      <td data-label={ar ? "التخصص" : "Cible"} className="px-4 py-3 text-xs font-medium">{ap.target}</td>
                      <td data-label={ar ? "الحالة" : "Statut"} className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            ap.status === "RENEWAL_DUE"
                              ? "bg-[#FEF3C7] text-[#B45309]"
                              : "bg-[#EAF6F1] text-[#14765A]"
                          }`}
                        >
                          {ap.status}
                        </span>
                      </td>
                      <td data-label={ar ? "تاريخ الاستحقاق" : "Échéance"} className="px-4 py-3 text-xs tabular-nums">
                        {formatDate(ap.renewalDueAt, locale)} ({ap.daysUntilRenewal}j)
                      </td>
                      <td data-label={ar ? "صلاحية B3" : "Expiration B3"} className="px-4 py-3 text-xs tabular-nums">
                        {formatDate(ap.b3ExpiresAt, locale)}
                        {ap.isB3Expired ? (
                          <span className="ms-1.5 rounded bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-bold text-[#B91C1C]">
                            {ar ? "منتهية" : "Expiré"}
                          </span>
                        ) : null}
                      </td>
                      <td data-label={ar ? "إجراء" : "Action"} className="px-4 py-3 text-end">
                        <button
                          type="button"
                          disabled={isOwnApproval || busyAction === `renew-${ap.id}`}
                          title={isOwnApproval ? ownAppReason : undefined}
                          onClick={() => handleRenewApproval(ap.id)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] bg-[#14765A] px-3 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{ar ? "تأكيد التجديد (+1 سنة)" : "Marquer renouvelé (+1 an)"}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* TAB 3: APPROVED PRACTITIONERS & SUSPENSION */}
      {activeTab === "approvals" ? (
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-[10px] border border-[#DFE5EE] bg-white">
            <table className="admin-responsive-table w-full text-start text-sm">
              <thead className="border-b border-[#DFE5EE] bg-[#F1F4F8] text-xs font-semibold text-[#2D3A4F]">
                <tr>
                  <th className="px-4 py-3 text-start">{ar ? "الممارس" : "Praticien"}</th>
                  <th className="px-4 py-3 text-start">{ar ? "التخصص" : "Cible"}</th>
                  <th className="px-4 py-3 text-start">{ar ? "المستوى" : "Niveau"}</th>
                  <th className="px-4 py-3 text-start">{ar ? "الحالة" : "Statut"}</th>
                  <th className="px-4 py-3 text-start">{ar ? "الدليل" : "Annuaire"}</th>
                  <th className="px-4 py-3 text-end">{ar ? "الإجراءات" : "Actions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFE5EE]">
                {data.approvals.map((ap) => {
                  const isOwnApproval = Boolean(currentAdminUserId && ap.userId === currentAdminUserId);
                  return (
                    <tr key={ap.id}>
                      <td data-label={ar ? "الممارس" : "Praticien"} className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#0B172A]">
                          <span>{ap.userName}</span>
                          {isOwnApproval ? (
                            <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                              {ownAppBadgeLabel}
                            </span>
                          ) : null}
                        </div>
                        <div className="text-xs text-[#68758A]">{ap.userEmail}</div>
                      </td>
                      <td data-label={ar ? "التخصص" : "Cible"} className="px-4 py-3 text-xs font-medium">{ap.target}</td>
                      <td data-label={ar ? "المستوى" : "Niveau"} className="px-4 py-3 text-xs font-semibold">
                        {ar ? ap.levelLabelAr ?? "—" : ap.levelLabelFr ?? "—"}
                      </td>
                      <td data-label={ar ? "الحالة" : "Statut"} className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            ap.status === "ACTIVE"
                              ? "bg-[#EAF6F1] text-[#14765A]"
                              : ap.status === "RENEWAL_DUE"
                                ? "bg-[#FEF3C7] text-[#B45309]"
                                : "bg-[#FEF2F2] text-[#B91C1C]"
                          }`}
                        >
                          {ap.status}
                        </span>
                      </td>
                      <td data-label={ar ? "الدليل" : "Annuaire"} className="px-4 py-3 text-xs">
                        {ap.profileVisible ? (ar ? "مرئي" : "Visible") : ar ? "مخفي" : "Masqué"}
                      </td>
                      <td data-label={ar ? "الإجراءات" : "Actions"} className="px-4 py-3 text-end">
                        <div className="inline-flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            disabled={isOwnApproval}
                            title={isOwnApproval ? ownAppReason : undefined}
                            onClick={() => {
                              setLevelEditTarget(ap);
                              setLevelEditValue(ap.level ?? 1);
                              setLevelEditReason("");
                            }}
                            className="min-h-[44px] rounded-[8px] border border-[#C9D2DF] px-3 py-2 text-xs font-semibold text-[#0B172A] hover:bg-[#F1F4F8] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {ar ? "تغيير المستوى" : "Niveau"}
                          </button>
                          {ap.status !== "SUSPENDED" ? (
                            <button
                              type="button"
                              disabled={isOwnApproval}
                              title={isOwnApproval ? ownAppReason : undefined}
                              onClick={() => {
                                setSuspendTarget(ap);
                                setSuspendReason("");
                              }}
                              className="min-h-[44px] rounded-[8px] border border-[#FECACA] px-3 py-2 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {ar ? "تعليق" : "Suspendre"}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isOwnApproval}
                              title={isOwnApproval ? ownAppReason : undefined}
                              onClick={() => handleRenewApproval(ap.id)}
                              className="min-h-[44px] rounded-[8px] bg-[#14765A] px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {ar ? "إعادة التفعيل" : "Réactiver"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Inline modal panels for suspend / level edit */}
          {suspendTarget ? (
            <div className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] p-4 space-y-3">
              <p className="text-sm font-bold text-[#B91C1C]">
                {ar ? `تعليق اعتماد: ${suspendTarget.userName}` : `Suspendre l’agrément : ${suspendTarget.userName}`}
              </p>
              <input
                type="text"
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder={ar ? "سبب التعليق (إلزامي)..." : "Motif de suspension (requis)..."}
                className="min-h-[44px] w-full rounded-[8px] border border-[#FECACA] bg-white px-3 text-sm"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyAction === "suspend" || suspendReason.trim().length < 3}
                  onClick={handleSuspendApproval}
                  className="min-h-[44px] rounded-[8px] bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {ar ? "تأكيد التعليق" : "Confirmer la suspension"}
                </button>
                <button
                  type="button"
                  onClick={() => setSuspendTarget(null)}
                  className="min-h-[44px] rounded-[8px] border border-[#C9D2DF] bg-white px-3.5 py-2 text-xs font-semibold"
                >
                  {ar ? "إلغاء" : "Annuler"}
                </button>
              </div>
            </div>
          ) : null}

          {levelEditTarget ? (
            <div className="rounded-[10px] border border-[#DFE5EE] bg-white p-4 space-y-3">
              <p className="text-sm font-bold text-[#0B172A]">
                {ar ? `تحديث مستوى: ${levelEditTarget.userName}` : `Modifier le niveau : ${levelEditTarget.userName}`}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <select
                  value={levelEditValue}
                  onChange={(e) => setLevelEditValue(Number(e.target.value) as PractitionerLevelNumber)}
                  className="min-h-[44px] rounded-[8px] border border-[#C9D2DF] bg-white px-3 text-sm"
                >
                  {([1, 2, 3] as const).map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {PRACTITIONER_LEVEL_LABELS[lvl][ar ? "ar" : en ? "en" : "fr"]}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={levelEditReason}
                  onChange={(e) => setLevelEditReason(e.target.value)}
                  placeholder={ar ? "سبب تغيير المستوى..." : "Motif du changement..."}
                  className="min-h-[44px] rounded-[8px] border border-[#C9D2DF] px-3 text-sm"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyAction === "set-level" || levelEditReason.trim().length < 3}
                  onClick={handleUpdateLevel}
                  className="min-h-[44px] rounded-[8px] bg-[#2559D6] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {ar ? "حفظ" : "Enregistrer"}
                </button>
                <button
                  type="button"
                  onClick={() => setLevelEditTarget(null)}
                  className="min-h-[44px] rounded-[8px] border border-[#C9D2DF] px-3.5 py-2 text-xs font-semibold"
                >
                  {ar ? "إلغاء" : "Annuler"}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 4: HISTORY */}
      {activeTab === "history" ? (
        <div className="overflow-x-auto rounded-[10px] border border-[#DFE5EE] bg-white">
          <table className="admin-responsive-table w-full text-start text-sm">
            <thead className="border-b border-[#DFE5EE] bg-[#F1F4F8] text-xs font-semibold text-[#2D3A4F]">
              <tr>
                <th className="px-4 py-3 text-start">{ar ? "المترشح" : "Candidat"}</th>
                <th className="px-4 py-3 text-start">{ar ? "التخصص / المسار" : "Cible / Voie"}</th>
                <th className="px-4 py-3 text-start">{ar ? "الحالة" : "Statut"}</th>
                <th className="px-4 py-3 text-start">{ar ? "القرار" : "Décision"}</th>
                <th className="px-4 py-3 text-end">{ar ? "تفاصيل" : "Détail"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFE5EE]">
              {historyApps.map((app) => {
                const isOwnHistory = Boolean(currentAdminUserId && app.userId === currentAdminUserId);
                return (
                  <tr key={app.id}>
                    <td data-label={ar ? "المترشح" : "Candidat"} className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#0B172A]">
                        <span>{app.applicantName}</span>
                        {isOwnHistory ? (
                          <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                            {ownAppBadgeLabel}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-xs text-[#68758A]">{app.applicantEmail}</div>
                    </td>
                    <td data-label={ar ? "التخصص / المسار" : "Cible / Voie"} className="px-4 py-3 text-xs">
                      {app.target} · {app.path}
                    </td>
                    <td data-label={ar ? "الحالة" : "Statut"} className="px-4 py-3 text-xs font-semibold">{app.status}</td>
                    <td data-label={ar ? "القرار" : "Décision"} className="px-4 py-3 text-xs text-[#475569]">
                      {app.decidedLevel
                        ? PRACTITIONER_LEVEL_LABELS[app.decidedLevel as 1 | 2 | 3][ar ? "ar" : "fr"]
                        : app.decisionReason || "—"}
                    </td>
                    <td data-label={ar ? "تفاصيل" : "Détail"} className="px-4 py-3 text-end">
                      <button
                        type="button"
                        onClick={() => openDetail(app.id)}
                        className="min-h-[44px] rounded-[8px] border border-[#C9D2DF] px-3.5 py-2 text-xs font-semibold"
                      >
                        {ar ? "فتح" : "Ouvrir"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* APPLICATION DETAIL DIALOG */}
      <dialog
        ref={detailDialogRef}
        aria-labelledby="app-detail-title"
        className="m-auto max-h-[90vh] w-[min(96vw,56rem)] overflow-y-auto rounded-[12px] border border-[#DFE5EE] bg-white p-0 shadow-2xl backdrop:bg-black/50"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#DFE5EE] bg-white px-5 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="app-detail-title" className="text-lg font-bold text-[#0B172A]">
                {detail?.applicant.name ?? (ar ? "تفاصيل ملف الترشح" : "Dossier de candidature")}
              </h2>
              {isOwnDetail ? (
                <span className="rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-xs font-bold text-[#92400E]">
                  {ownAppBadgeLabel}
                </span>
              ) : null}
            </div>
            {detail ? (
              <p className="text-xs text-[#68758A]">
                {detail.applicant.email} · {detail.application.target} · {detail.application.path} ·{" "}
                <strong className="text-[#2559D6]">{detail.application.status}</strong>
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => detailDialogRef.current?.close()}
            aria-label={ar ? "إغلاق" : "Fermer"}
            className="grid h-10 w-10 place-items-center rounded-[8px] border border-[#DFE5EE] text-[#2D3A4F] hover:bg-[#F1F4F8]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-6 p-5">
          {detailLoading || !detail ? (
            <p className="py-8 text-center text-sm text-[#68758A]">
              {ar ? "جاري التحميل..." : "Chargement du dossier..."}
            </p>
          ) : (
            <>
              {isOwnDetail ? (
                <div
                  role="status"
                  className="rounded-[8px] border border-[#FCD34D] bg-[#FEF3C7] px-3.5 py-2.5 text-xs font-medium text-[#92400E]"
                >
                  {ownAppReason}
                </div>
              ) : null}

              {boardMessage ? (
                <div
                  role="status"
                  className={`rounded-[8px] border px-3.5 py-2.5 text-xs ${
                    boardMessage.kind === "ok"
                      ? "border-[#A7F3D0] bg-[#EAF6F1] text-[#14765A]"
                      : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                  }`}
                >
                  {boardMessage.text}
                </div>
              ) : null}

              {/* Applicant context */}
              <div className="grid gap-3 rounded-[10px] border border-[#DFE5EE] bg-[#F8FAFC] p-4 text-xs sm:grid-cols-3">
                <div>
                  <span className="text-[#68758A]">{ar ? "المدينة / الولاية" : "Ville / Gouvernorat"}</span>
                  <p className="mt-0.5 font-semibold text-[#0B172A]">
                    {detail.application.cityFr || "—"} / {detail.application.governorateFr || "—"}
                  </p>
                </div>
                <div>
                  <span className="text-[#68758A]">{ar ? "الشهادة الخارجية" : "Diplôme déclaré"}</span>
                  <p className="mt-0.5 font-semibold text-[#0B172A]">
                    {detail.application.equivalenceDiplomaTitle || "—"}
                  </p>
                </div>
                <div>
                  <span className="text-[#68758A]">{ar ? "تاريخ الإيداع" : "Déposé le"}</span>
                  <p className="mt-0.5 font-semibold text-[#0B172A]">
                    {formatDate(detail.application.submittedAt, locale)}
                  </p>
                </div>
              </div>

              {/* SECTION 1: DOCUMENTS */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[#0B172A]">
                    {ar ? "1. الوثائق المرفقة (تفتح عبر رابط موقّع مسجّل)" : "1. Pièces justificatives (ouverture auditée)"}
                  </h3>
                  {["SUBMITTED", "DOCUMENTS_REVIEW"].includes(detail.application.status) ? (
                    <button
                      type="button"
                      disabled={isOwnDetail || busyAction === "advance-EXAM"}
                      title={isOwnDetail ? ownAppReason : undefined}
                      onClick={() => handleAdvance(detail.application.id, "EXAM")}
                      className="min-h-9 rounded-[8px] bg-[#2559D6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1745B8] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {ar ? "اعتماد الوثائق ← الامتحان" : "Valider documents → Examen"}
                    </button>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="audit-open-reason" className="block text-xs font-medium text-[#68758A]">
                    {ar ? "سبب الاطلاع على الوثيقة (يُسجّل في سجل التدقيق):" : "Motif d’ouverture (journalisé dans l’audit) :"}
                  </label>
                  <input
                    id="audit-open-reason"
                    type="text"
                    value={openReason}
                    onChange={(e) => setOpenReason(e.target.value)}
                    disabled={isOwnDetail}
                    className="mt-1 min-h-9 w-full rounded-[8px] border border-[#C9D2DF] px-3 text-xs disabled:bg-[#F8FAFC] disabled:opacity-60"
                  />
                </div>

                <ul className="divide-y divide-[#DFE5EE] rounded-[10px] border border-[#DFE5EE]">
                  {detail.documents.map((doc) => (
                    <li key={doc.id} className="space-y-2 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <FileText className="h-4 w-4 text-[#2559D6]" aria-hidden="true" />
                            <span className="text-sm font-semibold text-[#0B172A]">
                              {DOCUMENT_TYPE_LABELS[doc.type][ar ? "ar" : en ? "en" : "fr"]}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                doc.status === "ACCEPTED"
                                  ? "bg-[#EAF6F1] text-[#14765A]"
                                  : doc.status === "REJECTED"
                                    ? "bg-[#FEF2F2] text-[#B91C1C]"
                                    : "bg-[#F1F4F8] text-[#2D3A4F]"
                              }`}
                            >
                              {doc.status}
                            </span>
                          </div>
                          <p className="text-xs text-[#68758A]">
                            {doc.originalName} · {formatBytes(doc.size, locale)} · SHA-256: {doc.sha256.slice(0, 12)}…
                          </p>
                        </div>

                        {!doc.deletedFromStorageAt ? (
                          <button
                            type="button"
                            disabled={isOwnDetail || busyAction === `open-${doc.id}`}
                            title={isOwnDetail ? ownAppReason : undefined}
                            onClick={() => handleOpenSignedDocument(detail.application.id, doc.id)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-[8px] border border-[#2559D6] px-3 py-1 text-xs font-semibold text-[#2559D6] hover:bg-[#F0F6FF] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{ar ? "فتح (رابط موقّع)" : "Ouvrir (URL signée)"}</span>
                          </button>
                        ) : (
                          <span className="text-xs italic text-[#68758A]">
                            {ar ? "محذوفة وفق سياسة الاحتفاظ" : "Purgée"}
                          </span>
                        )}
                      </div>

                      {signedLinks[doc.id] ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#F0F6FF] px-3 py-1.5 text-xs">
                          <a
                            href={signedLinks[doc.id].url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-[#2559D6] underline"
                          >
                            {ar ? "رابط آمن مؤقت جاهز — افتح الوثيقة" : "Lien signé temporaire prêt — Ouvrir le document"}
                          </a>
                          <span className="text-[11px] text-[#475569]">
                            {ar ? "صالح لفترة وجيزة" : "Expire dans 2 min"}
                          </span>
                        </div>
                      ) : null}

                      {!doc.deletedFromStorageAt &&
                      ["SUBMITTED", "DOCUMENTS_REVIEW"].includes(detail.application.status) ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={isOwnDetail || busyAction === `review-${doc.id}`}
                            title={isOwnDetail ? ownAppReason : undefined}
                            onClick={() => handleReviewDocument(detail.application.id, doc.id, "ACCEPTED")}
                            className="inline-flex min-h-9 items-center gap-1 rounded-[8px] bg-[#14765A] px-3 py-1 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{ar ? "قبول" : "Accepter"}</span>
                          </button>
                          <input
                            type="text"
                            value={docRejectReasons[doc.id] ?? ""}
                            onChange={(e) =>
                              setDocRejectReasons((prev) => ({ ...prev, [doc.id]: e.target.value }))
                            }
                            disabled={isOwnDetail}
                            placeholder={ar ? "سبب الرفض..." : "Motif de refus..."}
                            className="min-h-9 flex-1 rounded-[8px] border border-[#C9D2DF] px-2.5 text-xs disabled:bg-[#F8FAFC] disabled:opacity-60"
                          />
                          <button
                            type="button"
                            disabled={isOwnDetail || busyAction === `review-${doc.id}`}
                            title={isOwnDetail ? ownAppReason : undefined}
                            onClick={() => handleReviewDocument(detail.application.id, doc.id, "REJECTED")}
                            className="inline-flex min-h-9 items-center gap-1 rounded-[8px] bg-[#B91C1C] px-3 py-1 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{ar ? "رفض" : "Refuser"}</span>
                          </button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>

              {/* SECTION 2: EXAM */}
              <section className="space-y-3 rounded-[10px] border border-[#DFE5EE] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[#0B172A]">
                    {ar ? "2. الامتحان التقييمي" : "2. Examen en ligne"}
                  </h3>
                  <span className="rounded-full bg-[#F1F4F8] px-2.5 py-0.5 text-xs font-semibold">
                    {detail.application.examStatus}
                    {detail.application.examScorePercent !== null
                      ? ` (${detail.application.examScorePercent}%)`
                      : ""}
                  </span>
                </div>

                {detail.application.path === "EQUIVALENCE" &&
                ["DOCUMENTS_REVIEW", "EXAM"].includes(detail.application.status) ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={ar ? "اختيار الامتحان" : "Sélectionner un examen"}
                      value={selectedAssessmentId}
                      onChange={(e) => setSelectedAssessmentId(e.target.value)}
                      disabled={isOwnDetail}
                      className="min-h-10 flex-1 rounded-[8px] border border-[#C9D2DF] bg-white px-2.5 text-xs disabled:bg-[#F8FAFC] disabled:opacity-60"
                    >
                      {data.assessments.map((a) => (
                        <option key={a.id} value={a.id}>
                          {ar ? `${a.courseTitleAr} — ${a.titleAr}` : `${a.courseTitleFr} — ${a.titleFr}`} ({a.passingScore}%)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={isOwnDetail || !selectedAssessmentId || busyAction === "exam-assign"}
                      title={isOwnDetail ? ownAppReason : undefined}
                      onClick={() => handleAssignOrSyncExam(detail.application.id, "assign")}
                      className="min-h-10 rounded-[8px] bg-[#0B172A] px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {ar ? "تعيين الامتحان" : "Assigner l’examen"}
                    </button>
                    <button
                      type="button"
                      disabled={isOwnDetail || busyAction === "exam-sync"}
                      title={isOwnDetail ? ownAppReason : undefined}
                      onClick={() => handleAssignOrSyncExam(detail.application.id, "sync")}
                      className="min-h-10 rounded-[8px] border border-[#C9D2DF] px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {ar ? "التحقق من النتيجة" : "Vérifier résultat"}
                    </button>
                  </div>
                ) : null}

                {detail.application.status === "EXAM" ? (
                  <button
                    type="button"
                    disabled={isOwnDetail || busyAction === "advance-INTERVIEW"}
                    title={isOwnDetail ? ownAppReason : undefined}
                    onClick={() => handleAdvance(detail.application.id, "INTERVIEW")}
                    className="min-h-9 rounded-[8px] bg-[#2559D6] px-3.5 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {ar ? "الانتقال إلى المقابلة" : "Passer à l’entretien"}
                  </button>
                ) : null}
              </section>

              {/* SECTION 3: INTERVIEW (practitioner_promotions) */}
              {["EXAM", "INTERVIEW", "DECISION"].includes(detail.application.status) ? (
                <section className="space-y-3 rounded-[10px] border border-[#DFE5EE] p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[#0B172A]">
                      {ar ? "3. المقابلة عن بُعد" : "3. Entretien vidéo"}
                    </h3>
                    <span className="rounded-full bg-[#F1F4F8] px-2.5 py-0.5 text-xs font-semibold">
                      {detail.application.interviewStatus}
                    </span>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#68758A]">
                        {ar ? "حالة المقابلة" : "Statut de l’entretien"}
                      </label>
                      <select
                        aria-label={ar ? "حالة المقابلة" : "Statut de l’entretien"}
                        value={interviewStatus}
                        onChange={(e) =>
                          setInterviewStatus(e.target.value as "SCHEDULED" | "PASSED" | "FAILED")
                        }
                        className="mt-1 min-h-10 w-full rounded-[8px] border border-[#C9D2DF] bg-white px-2.5 text-xs"
                      >
                        <option value="SCHEDULED">{ar ? "مجدولة" : "Planifié (SCHEDULED)"}</option>
                        <option value="PASSED">{ar ? "ناجحة (PASSED)" : "Réussi (PASSED)"}</option>
                        <option value="FAILED">{ar ? "غير ناجحة (FAILED)" : "Échoué (FAILED)"}</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#68758A]">
                        {ar ? "التاريخ والتوقيت" : "Date & heure"}
                      </label>
                      <input
                        type="datetime-local"
                        value={interviewDate}
                        onChange={(e) => setInterviewDate(e.target.value)}
                        className="mt-1 min-h-10 w-full rounded-[8px] border border-[#C9D2DF] px-2.5 text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#68758A]">
                        {ar ? "رابط جلسة الفيديو" : "Lien vidéo"}
                      </label>
                      <input
                        type="text"
                        value={interviewVideoUrl}
                        onChange={(e) => setInterviewVideoUrl(e.target.value)}
                        className="mt-1 min-h-10 w-full rounded-[8px] border border-[#C9D2DF] px-2.5 text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#68758A]">
                        {ar ? "التقييم (/100)" : "Score (/100)"}
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={interviewScore}
                        onChange={(e) => setInterviewScore(e.target.value)}
                        className="mt-1 min-h-10 w-full rounded-[8px] border border-[#C9D2DF] px-2.5 text-xs"
                      />
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    value={interviewNotes}
                    onChange={(e) => setInterviewNotes(e.target.value)}
                    placeholder={ar ? "ملاحظات اللجنة..." : "Notes d’entretien..."}
                    className="w-full rounded-[8px] border border-[#C9D2DF] p-2.5 text-xs"
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isOwnDetail || busyAction === "interview"}
                      title={isOwnDetail ? ownAppReason : undefined}
                      onClick={() => handleSaveInterview(detail.application.id)}
                      className="min-h-10 rounded-[8px] bg-[#0B172A] px-4 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {ar ? "حفظ معطيات المقابلة" : "Enregistrer l’entretien"}
                    </button>
                    {detail.application.status === "INTERVIEW" ? (
                      <button
                        type="button"
                        disabled={isOwnDetail || busyAction === "advance-DECISION"}
                        title={isOwnDetail ? ownAppReason : undefined}
                        onClick={() => handleAdvance(detail.application.id, "DECISION")}
                        className="min-h-10 rounded-[8px] bg-[#2559D6] px-4 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {ar ? "الانتقال إلى القرار النهائي" : "Passer à la décision"}
                      </button>
                    ) : null}
                  </div>
                </section>
              ) : null}

              {/* SECTION 4: FINAL DECISION */}
              {["DOCUMENTS_REVIEW", "EXAM", "INTERVIEW", "DECISION"].includes(detail.application.status) ? (
                <section className="space-y-4 rounded-[10px] border border-[#DFE5EE] p-4">
                  <h3 className="text-sm font-bold text-[#0B172A]">
                    {ar ? "4. القرار النهائي" : "4. Décision finale"}
                  </h3>

                  {detail.application.status === "DECISION" ? (
                    <div className="space-y-3 rounded-[9px] border border-[#A7F3D0] bg-[#EAF6F1] p-3.5">
                      <p className="text-xs font-bold text-[#14765A]">
                        {ar ? "الموافقة وتحديد المستوى" : "Approuver et attribuer le niveau"}
                      </p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <select
                          aria-label={ar ? "المستوى المهني" : "Niveau attribué"}
                          value={approveLevel}
                          onChange={(e) =>
                            setApproveLevel(Number(e.target.value) as PractitionerLevelNumber)
                          }
                          disabled={isOwnDetail}
                          className="min-h-10 rounded-[8px] border border-[#A7F3D0] bg-white px-2.5 text-xs font-semibold disabled:bg-[#F8FAFC] disabled:opacity-60"
                        >
                          {([1, 2, 3] as const).map((lvl) => (
                            <option key={lvl} value={lvl}>
                              {PRACTITIONER_LEVEL_LABELS[lvl][ar ? "ar" : en ? "en" : "fr"]}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={approveReason}
                          onChange={(e) => setApproveReason(e.target.value)}
                          disabled={isOwnDetail}
                          placeholder={ar ? "ملاحظة الاعتماد (اختياري)..." : "Commentaire d’agrément (optionnel)..."}
                          className="min-h-10 rounded-[8px] border border-[#A7F3D0] bg-white px-2.5 text-xs disabled:bg-[#F8FAFC] disabled:opacity-60"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={isOwnDetail || busyAction === "approve"}
                        title={isOwnDetail ? ownAppReason : undefined}
                        onClick={() => handleApprove(detail.application.id)}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-[8px] bg-[#14765A] px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                        <span>{ar ? "اعتماد وتفعيل الحساب" : "Approuver l’agrément"}</span>
                      </button>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2 rounded-[9px] border border-[#FECACA] bg-[#FEF2F2] p-3">
                    <input
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      disabled={isOwnDetail}
                      placeholder={ar ? "سبب رفض الترشح (إلزامي)..." : "Motif de refus du dossier (requis)..."}
                      className="min-h-10 flex-1 rounded-[8px] border border-[#FECACA] bg-white px-2.5 text-xs disabled:bg-[#F8FAFC] disabled:opacity-60"
                    />
                    <button
                      type="button"
                      disabled={isOwnDetail || busyAction === "reject"}
                      title={isOwnDetail ? ownAppReason : undefined}
                      onClick={() => handleReject(detail.application.id)}
                      className="min-h-10 rounded-[8px] bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {ar ? "رفض الطلب" : "Refuser la candidature"}
                    </button>
                  </div>
                </section>
              ) : null}

              {/* SECTION 5: AUDIT TRAIL */}
              {detail.auditTrail.length > 0 ? (
                <section className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#68758A]">
                    {ar ? "سجل التدقيق" : "Journal d’audit récent"}
                  </h3>
                  <ul className="max-h-40 overflow-y-auto divide-y divide-[#DFE5EE] rounded-[8px] border border-[#DFE5EE] text-xs">
                    {detail.auditTrail.map((log) => (
                      <li key={log.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className="font-mono font-semibold text-[#0B172A]">{log.action}</span>
                        <span className="text-[#68758A]">{formatDate(log.createdAt, locale)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </>
          )}
        </div>
      </dialog>
    </div>
  );
}
