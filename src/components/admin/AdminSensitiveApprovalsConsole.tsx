"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { AdminSectionCard } from "@/modules/admin/components/AdminSectionCard";
import type { Locale } from "@/types";

interface ActionSummary {
  actionKey: string;
  targetType: string;
  targetIds: Record<string, string>;
  organizationId: string | null;
  organizationName: string | null;
  targetLabelFr: string;
  targetLabelAr: string;
  hasRedactedNotes: boolean;
}

interface ProposalItem {
  id: string;
  toolName: string;
  riskLevel: string;
  organizationId: string | null;
  status: string;
  ledgerStatus: "NONE" | "PENDING" | "RECORDED" | "AUDIT_FAILED" | "RECONCILED";
  auditErrorCode: string | null;
  inputHash: string;
  actionSummary: ActionSummary | null;
  safeInputPreview: Record<string, unknown>;
  requestedAt: string;
  expiresAt: string;
  confirmedAt: string | null;
  rejectedAt: string | null;
  expiredAt: string | null;
  committedAt: string | null;
  executedAt: string | null;
  resultCode: string | null;
  errorMessage: string | null;
}

interface ManagedOrg {
  organizationId: string;
  organizationName: string;
  role: string;
}

interface ApprovalOptions {
  teachers: Array<{ id: string; name: string }>;
  courses: Array<{ id: string; titleFr: string; titleAr: string }>;
  activeAssignments: Array<{
    id: string;
    teacherName: string;
    courseTitleFr: string;
    courseTitleAr: string;
  }>;
}

interface FeedbackState {
  kind: "success" | "warning" | "error";
  message: string;
}

export function AdminSensitiveApprovalsConsole({ locale }: { locale: Locale }) {
  const ar = locale === "ar";

  const [organizations, setOrganizations] = useState<ManagedOrg[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [proposals, setProposals] = useState<ProposalItem[]>([]);
  const [options, setOptions] = useState<ApprovalOptions>({
    teachers: [],
    courses: [],
    activeAssignments: [],
  });
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [reviewedProposal, setReviewedProposal] = useState<ProposalItem | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [reviewLoading, setReviewLoading] = useState<boolean>(false);
  const [submittingComposer, setSubmittingComposer] = useState<boolean>(false);
  const [actingProposalId, setActingProposalId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);

  // Explicit admin action composer state (never exposed as autonomous LLM tools)
  const [toolName, setToolName] = useState<"assign_teacher" | "end_teacher_assignment">("assign_teacher");
  const [teacherId, setTeacherId] = useState<string>("");
  const [courseId, setCourseId] = useState<string>("");
  const [assignmentId, setAssignmentId] = useState<string>("");
  const [reasonNote, setReasonNote] = useState<string>("");

  const formatDateTime = useCallback(
    (iso: string | null) => {
      if (!iso) return "—";
      try {
        return new Intl.DateTimeFormat(ar ? "ar-TN" : "fr-TN", {
          dateStyle: "short",
          timeStyle: "short",
        }).format(new Date(iso));
      } catch {
        return iso;
      }
    },
    [ar],
  );

  const loadWorkspace = useCallback(
    async (orgOverride?: string, focusId?: string | null) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ includeOptions: "1" });
        const orgToUse = orgOverride ?? selectedOrgId;
        if (orgToUse) {
          params.set("organizationId", orgToUse);
        }
        const res = await fetch(`/api/admin/tool-approvals?${params.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) {
          setFeedback({
            kind: "error",
            message:
              data.error ||
              (ar ? "تعذر تحميل طلبات الموافقة الحساسة." : "Impossible de charger les approbations sensibles."),
          });
          setProposals([]);
          return;
        }

        const nextOrgs: ManagedOrg[] = Array.isArray(data.organizations) ? data.organizations : [];
        const resolvedOrgId: string = data.organizationId ?? "";
        const nextProposals: ProposalItem[] = Array.isArray(data.proposals) ? data.proposals : [];
        const nextOptions: ApprovalOptions = data.options ?? {
          teachers: [],
          courses: [],
          activeAssignments: [],
        };

        setOrganizations(nextOrgs);
        if (resolvedOrgId && resolvedOrgId !== selectedOrgId) {
          setSelectedOrgId(resolvedOrgId);
        }
        setProposals(nextProposals);
        setOptions(nextOptions);

        setTeacherId((prev) =>
          prev && nextOptions.teachers.some((t) => t.id === prev) ? prev : (nextOptions.teachers[0]?.id ?? ""),
        );
        setCourseId((prev) =>
          prev && nextOptions.courses.some((c) => c.id === prev) ? prev : (nextOptions.courses[0]?.id ?? ""),
        );
        setAssignmentId((prev) =>
          prev && nextOptions.activeAssignments.some((a) => a.id === prev)
            ? prev
            : (nextOptions.activeAssignments[0]?.id ?? ""),
        );

        const targetFocus =
          focusId !== undefined ? focusId : (selectedProposalId ?? nextProposals[0]?.id ?? null);
        setSelectedProposalId(targetFocus);
      } catch {
        setFeedback({
          kind: "error",
          message: ar ? "حدث خطأ في الاتصال بالخادم." : "Erreur réseau lors du chargement des approbations.",
        });
      } finally {
        setLoading(false);
      }
    },
    [ar, selectedOrgId, selectedProposalId],
  );

  const loadSelectedDetail = useCallback(
    async (executionId: string | null, orgId: string) => {
      if (!executionId || !orgId) {
        setReviewedProposal(null);
        return;
      }
      setReviewLoading(true);
      try {
        const res = await fetch(
          `/api/admin/tool-approvals/${executionId}?organizationId=${encodeURIComponent(orgId)}`,
          { cache: "no-store" },
        );
        const data = await res.json();
        if (res.ok && data.proposal) {
          setReviewedProposal(data.proposal as ProposalItem);
        } else {
          setReviewedProposal(null);
        }
      } catch {
        setReviewedProposal(null);
      } finally {
        setReviewLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    async function initWorkspace() {
      try {
        const res = await fetch("/api/admin/tool-approvals?includeOptions=1", {
          cache: "no-store",
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setFeedback({
            kind: "error",
            message:
              data.error ||
              (ar ? "تعذر تحميل طلبات الموافقة الحساسة." : "Impossible de charger les approbations sensibles."),
          });
          setProposals([]);
          return;
        }
        const nextOrgs: ManagedOrg[] = Array.isArray(data.organizations) ? data.organizations : [];
        const resolvedOrgId: string = data.organizationId ?? "";
        const nextProposals: ProposalItem[] = Array.isArray(data.proposals) ? data.proposals : [];
        const nextOptions: ApprovalOptions = data.options ?? {
          teachers: [],
          courses: [],
          activeAssignments: [],
        };
        setOrganizations(nextOrgs);
        if (resolvedOrgId) {
          setSelectedOrgId(resolvedOrgId);
        }
        setProposals(nextProposals);
        setOptions(nextOptions);
        setTeacherId(nextOptions.teachers[0]?.id ?? "");
        setCourseId(nextOptions.courses[0]?.id ?? "");
        setAssignmentId(nextOptions.activeAssignments[0]?.id ?? "");
        setSelectedProposalId(nextProposals[0]?.id ?? null);
      } catch {
        if (!cancelled) {
          setFeedback({
            kind: "error",
            message: ar ? "حدث خطأ في الاتصال بالخادم." : "Erreur réseau lors du chargement des approbations.",
          });
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void initWorkspace();
    return () => {
      cancelled = true;
    };
  }, [ar]);

  useEffect(() => {
    let cancelled = false;
    async function syncDetail() {
      if (!selectedProposalId || !selectedOrgId) {
        return;
      }
      try {
        const res = await fetch(
          `/api/admin/tool-approvals/${selectedProposalId}?organizationId=${encodeURIComponent(selectedOrgId)}`,
          { cache: "no-store" },
        );
        const data = await res.json();
        if (!cancelled) {
          setReviewedProposal(res.ok && data.proposal ? (data.proposal as ProposalItem) : null);
        }
      } catch {
        if (!cancelled) {
          setReviewedProposal(null);
        }
      }
    }
    void syncDetail();
    return () => {
      cancelled = true;
    };
  }, [selectedProposalId, selectedOrgId]);

  const filteredProposals = useMemo(() => {
    if (statusFilter === "ALL") return proposals;
    if (statusFilter === "AUDIT_PENDING") {
      return proposals.filter(
        (p) => p.ledgerStatus === "AUDIT_FAILED" || (p.status === "CONFIRMED" && Boolean(p.committedAt)),
      );
    }
    return proposals.filter((p) => p.status === statusFilter);
  }, [proposals, statusFilter]);

  const activeDetail =
    reviewedProposal && reviewedProposal.id === selectedProposalId
      ? reviewedProposal
      : (proposals.find((p) => p.id === selectedProposalId) ?? null);

  const isCommittedAuditPending = (p: ProposalItem): boolean =>
    p.ledgerStatus === "AUDIT_FAILED" || (p.status === "CONFIRMED" && Boolean(p.committedAt));

  const renderStatusBadge = (p: ProposalItem) => {
    if (isCommittedAuditPending(p)) {
      return (
        <span
          data-testid={`proposal-status-${p.id}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#B45309]/30 bg-[#B45309]/10 px-2.5 py-0.5 text-xs font-semibold text-[#B45309]"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{ar ? "تم التنفيذ — السجل معلق" : "Appliqué — Audit en attente"}</span>
        </span>
      );
    }

    switch (p.status) {
      case "PROPOSED":
        return (
          <span
            data-testid={`proposal-status-${p.id}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#2559D6]/30 bg-[#2559D6]/10 px-2.5 py-0.5 text-xs font-semibold text-[#2559D6]"
          >
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span>{ar ? "بانتظار الموافقة" : "En attente"}</span>
          </span>
        );
      case "EXECUTED":
        return (
          <span
            data-testid={`proposal-status-${p.id}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#14765A]/30 bg-[#14765A]/10 px-2.5 py-0.5 text-xs font-semibold text-[#14765A]"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>
              {p.ledgerStatus === "RECONCILED"
                ? ar
                  ? "مُنفذ (تمت المطابقة)"
                  : "Exécuté (Réconcilié)"
                : ar
                  ? "مُنفذ"
                  : "Exécuté"}
            </span>
          </span>
        );
      case "REJECTED":
        return (
          <span
            data-testid={`proposal-status-${p.id}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-2.5 py-0.5 text-xs font-semibold text-[#B91C1C]"
          >
            <XCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{ar ? "مرفوض" : "Rejeté"}</span>
          </span>
        );
      case "EXPIRED":
        return (
          <span
            data-testid={`proposal-status-${p.id}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700"
          >
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span>{ar ? "منتهي الصلاحية" : "Expiré"}</span>
          </span>
        );
      default:
        return (
          <span
            data-testid={`proposal-status-${p.id}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-2.5 py-0.5 text-xs font-semibold text-[#B91C1C]"
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>{ar ? "تعذر التنفيذ" : "Échec"}</span>
          </span>
        );
    }
  };

  async function handleProposeSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedOrgId) return;
    setSubmittingComposer(true);
    setFeedback(null);

    try {
      const payloadArgs =
        toolName === "assign_teacher"
          ? {
              teacherUserId: teacherId,
              courseId,
            }
          : {
              assignmentId,
              ...(reasonNote.trim() ? { reason: reasonNote.trim() } : {}),
            };

      const res = await fetch("/api/admin/tool-approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolName,
          organizationId: selectedOrgId,
          arguments: payloadArgs,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          kind: "error",
          message:
            data.error ||
            (ar ? "تعذر إنشاء مقترح الإجراء الحساس." : "Impossible de créer la proposition d'action sensible."),
        });
        return;
      }

      setReasonNote("");
      setFeedback({
        kind: "success",
        message: ar
          ? "تم تسجيل المقترح للمراجعة. راجع الملخص والبيانات قبل التأكيد أو الرفض."
          : "Proposition enregistrée pour révision. Vérifiez l'aperçu avant de confirmer ou rejeter.",
      });
      await loadWorkspace(selectedOrgId, data.executionId ?? null);
    } catch {
      setFeedback({
        kind: "error",
        message: ar ? "تعذر إرسال المقترح بسبب خطأ في الشبكة." : "Erreur réseau lors de la création.",
      });
    } finally {
      setSubmittingComposer(false);
    }
  }

  async function handleConfirm(proposal: ProposalItem) {
    setActingProposalId(proposal.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/tool-approvals/${proposal.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedInputHash: proposal.inputHash,
          organizationId: proposal.organizationId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const isCommittedErr = data.code === "ALREADY_COMMITTED" || data.committed === true;
        setFeedback({
          kind: isCommittedErr ? "warning" : "error",
          message:
            data.error ||
            (ar ? "تعذر تنفيذ الإجراء الحساس." : "Impossible de confirmer la proposition."),
        });
      } else if (data.committed && data.auditRecorded === false) {
        setFeedback({
          kind: "warning",
          message: ar
            ? "تم تطبيق الإجراء بنجاح، لكن تعذر تسجيل سجل التدقيق. يرجى استخدام مطابقة السجل دون إعادة المحاولة."
            : "L'action a été appliquée avec succès, mais la journalisation d'audit est en attente. Utilisez « Réconcilier le journal » sans relancer.",
        });
      } else {
        setFeedback({
          kind: "success",
          message: ar ? "تم تأكيد الإجراء وتنفيذه بنجاح." : "Action approuvée et exécutée avec succès.",
        });
      }
      await loadWorkspace(selectedOrgId, proposal.id);
      await loadSelectedDetail(proposal.id, selectedOrgId || proposal.organizationId || "");
    } catch {
      setFeedback({
        kind: "error",
        message: ar ? "تعذر الاتصال بالخادم أثناء التأكيد." : "Erreur réseau lors de la confirmation.",
      });
    } finally {
      setActingProposalId(null);
    }
  }

  async function handleReject(proposal: ProposalItem) {
    setActingProposalId(proposal.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/tool-approvals/${proposal.id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: proposal.organizationId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          kind: "error",
          message: data.error || (ar ? "تعذر رفض المقترح." : "Impossible de rejeter la proposition."),
        });
      } else {
        setFeedback({
          kind: "success",
          message: ar ? "تم رفض المقترح دون أي تعديل على البيانات." : "Proposition rejetée sans aucune mutation.",
        });
      }
      await loadWorkspace(selectedOrgId, proposal.id);
      await loadSelectedDetail(proposal.id, selectedOrgId || proposal.organizationId || "");
    } catch {
      setFeedback({
        kind: "error",
        message: ar ? "تعذر الاتصال بالخادم أثناء الرفض." : "Erreur réseau lors du rejet.",
      });
    } finally {
      setActingProposalId(null);
    }
  }

  async function handleReconcile(proposal: ProposalItem) {
    setActingProposalId(proposal.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/tool-approvals/${proposal.id}/reconcile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: proposal.organizationId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          kind: "error",
          message: data.error || (ar ? "تعذر مطابقة السجل." : "Échec de la réconciliation."),
        });
      } else {
        setFeedback({
          kind: "success",
          message: ar
            ? "تم التحقق من النتيجة ومطابقة سجل التدقيق بنجاح."
            : "État métier vérifié et journal d'audit réconcilié.",
        });
      }
      await loadWorkspace(selectedOrgId, proposal.id);
      await loadSelectedDetail(proposal.id, selectedOrgId || proposal.organizationId || "");
    } catch {
      setFeedback({
        kind: "error",
        message: ar ? "تعذر الاتصال بالخادم أثناء المطابقة." : "Erreur réseau lors de la réconciliation.",
      });
    } finally {
      setActingProposalId(null);
    }
  }

  return (
    <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
      {/* Governance policy & organization selector */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#2559D6]/20 bg-[#2559D6]/10 text-[#2559D6]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#0B172A]">
                {ar
                  ? "سير عمل الموافقة المزدوجة على الإجراءات الحساسة"
                  : "Workflow de validation explicite des actions sensibles"}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {ar
                  ? "تبقى الأدوات الحساسة محجوبة عن التنفيذ التلقائي للذكاء الاصطناعي وMCP. يُربط كل تأكيد بالمعرف والملخص المفحوصين وبصمة الحمولة الثابتة."
                  : "Les outils sensibles restent bloqués en exécution autonome (IA/MCP). Chaque confirmation est strictement liée à la proposition examinée et à son empreinte cryptographique."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="flex flex-col gap-1 min-w-[200px]">
              <label htmlFor="approvals-org-select" className="text-xs font-semibold text-slate-700">
                {ar ? "المؤسسة" : "Organisation"}
              </label>
              <select
                id="approvals-org-select"
                value={selectedOrgId}
                onChange={(e) => {
                  const nextOrg = e.target.value;
                  setSelectedOrgId(nextOrg);
                  setSelectedProposalId(null);
                  void loadWorkspace(nextOrg, null);
                }}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0B172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2559D6]"
              >
                {organizations.length === 0 ? (
                  <option value="">{ar ? "لا توجد مؤسسة مُدارة" : "Aucune organisation gérée"}</option>
                ) : (
                  organizations.map((org) => (
                    <option key={org.organizationId} value={org.organizationId}>
                      {org.organizationName} ({org.role})
                    </option>
                  ))
                )}
              </select>
            </div>

            <button
              type="button"
              onClick={() => void loadWorkspace()}
              disabled={loading}
              className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-[#0B172A] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2559D6] disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              <span>{ar ? "تحديث" : "Actualiser"}</span>
            </button>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          role="alert"
          aria-live="polite"
          data-testid="approvals-feedback"
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.kind === "success"
              ? "border-[#14765A]/30 bg-[#14765A]/10 text-[#14765A]"
              : feedback.kind === "warning"
                ? "border-[#B45309]/30 bg-[#B45309]/10 text-[#B45309]"
                : "border-[#B91C1C]/30 bg-[#B91C1C]/10 text-[#B91C1C]"
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Composer Card */}
      <AdminSectionCard
        title={ar ? "تحضير مقترح إجراء حساس" : "Préparer une proposition d’action sensible"}
        subtitle={
          ar
            ? "يُنشئ مقترحًا للمراجعة فقط دون تنفيذ فوري. لا يتم حفظ النص الحساس الحر في معاينات المراجعة."
            : "Crée uniquement une proposition en attente de revue. Le texte libre confidentiel n'est jamais exposé dans l'aperçu."
        }
      >
        {organizations.length === 0 ? (
          <p className="text-sm text-slate-600">
            {ar
              ? "يتطلب هذا القسم عضوية مالك أو مدير في مؤسسة واحدة على الأقل."
              : "Vous devez détenir un rôle OWNER ou MANAGER dans au moins une organisation."}
          </p>
        ) : (
          <form onSubmit={handleProposeSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="composer-tool-select" className="text-xs font-semibold text-slate-700">
                  {ar ? "الإجراء المطلوب" : "Action sensible"}
                </label>
                <select
                  id="composer-tool-select"
                  value={toolName}
                  onChange={(e) =>
                    setToolName(e.target.value as "assign_teacher" | "end_teacher_assignment")
                  }
                  className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0B172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2559D6]"
                >
                  <option value="assign_teacher">
                    {ar ? "تعيين أستاذ لدورة" : "Affecter un enseignant"}
                  </option>
                  <option value="end_teacher_assignment">
                    {ar ? "إنهاء تكليف أستاذ" : "Clôturer une affectation"}
                  </option>
                </select>
              </div>

              {toolName === "assign_teacher" ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="composer-teacher-select" className="text-xs font-semibold text-slate-700">
                      {ar ? "الأستاذ" : "Enseignant"}
                    </label>
                    <select
                      id="composer-teacher-select"
                      value={teacherId}
                      onChange={(e) => setTeacherId(e.target.value)}
                      required
                      className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0B172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2559D6]"
                    >
                      {options.teachers.length === 0 ? (
                        <option value="">{ar ? "لا يوجد أستاذ متاح" : "Aucun enseignant disponible"}</option>
                      ) : (
                        options.teachers.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="composer-course-select" className="text-xs font-semibold text-slate-700">
                      {ar ? "الدورة التدريبية" : "Cours"}
                    </label>
                    <select
                      id="composer-course-select"
                      value={courseId}
                      onChange={(e) => setCourseId(e.target.value)}
                      required
                      className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0B172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2559D6]"
                    >
                      {options.courses.length === 0 ? (
                        <option value="">{ar ? "لا توجد دورات" : "Aucun cours disponible"}</option>
                      ) : (
                        options.courses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {ar ? c.titleAr || c.titleFr : c.titleFr}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex flex-col gap-1.5 md:col-span-2">
                    <label htmlFor="composer-assignment-select" className="text-xs font-semibold text-slate-700">
                      {ar ? "التكليف النشط" : "Affectation active"}
                    </label>
                    <select
                      id="composer-assignment-select"
                      value={assignmentId}
                      onChange={(e) => setAssignmentId(e.target.value)}
                      required
                      className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0B172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2559D6]"
                    >
                      {options.activeAssignments.length === 0 ? (
                        <option value="">
                          {ar ? "لا توجد تكليفات نشطة" : "Aucune affectation active dans cette organisation"}
                        </option>
                      ) : (
                        options.activeAssignments.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.teacherName} — {ar ? a.courseTitleAr || a.courseTitleFr : a.courseTitleFr}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5 md:col-span-2">
                    <label htmlFor="composer-reason-input" className="text-xs font-semibold text-slate-700">
                      {ar
                        ? "مذكرة مبرر داخلية (اختيارية — محجوبة من المعاينات)"
                        : "Motif interne (optionnel — masqué dans l'aperçu et le journal)"}
                    </label>
                    <input
                      id="composer-reason-input"
                      type="text"
                      maxLength={500}
                      value={reasonNote}
                      onChange={(e) => setReasonNote(e.target.value)}
                      placeholder={
                        ar
                          ? "سبب إداري سري (يتم احتسابه في البصمة دون عرضه)..."
                          : "Justification interne confidentielle (incluse dans le hachage, jamais affichée)..."
                      }
                      className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0B172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2559D6]"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <p className="text-xs text-slate-500">
                {ar
                  ? "صلاحية المقترح: 10 دقائق قبل انتهاء الصلاحية التلقائي."
                  : "Durée de validité de la proposition : 10 minutes avant expiration automatique."}
              </p>
              <button
                type="submit"
                data-testid="composer-propose-button"
                disabled={
                  submittingComposer ||
                  (toolName === "assign_teacher" ? !teacherId || !courseId : !assignmentId)
                }
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#2559D6] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1E4BB8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2559D6] focus-visible:ring-offset-2 disabled:opacity-50"
              >
                {submittingComposer
                  ? ar
                    ? "جاري الإنشاء..."
                    : "Création en cours..."
                  : ar
                    ? "إنشاء مقترح للمراجعة"
                    : "Soumettre pour approbation"}
              </button>
            </div>
          </form>
        )}
      </AdminSectionCard>

      {/* Queue + Review Split */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        {/* Left: Scoped Queue */}
        <AdminSectionCard
          title={ar ? "قائمة المقترحات المرتبطة بالمؤسسة" : "File d’approbation scopée"}
          subtitle={
            ar
              ? "مقتصرة على حسابك والمؤسسة الحالية."
              : "Limitée à votre compte et organisation."
          }
          headerActions={
            <select
              aria-label={ar ? "تصفية حسب الحالة" : "Filtrer par statut"}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#0B172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2559D6]"
            >
              <option value="ALL">{ar ? "الكل" : "Tous"} ({proposals.length})</option>
              <option value="PROPOSED">{ar ? "بانتظار الموافقة" : "En attente"}</option>
              <option value="AUDIT_PENDING">{ar ? "السجل معلق" : "Audit en attente"}</option>
              <option value="EXECUTED">{ar ? "مُنفذ" : "Exécutés"}</option>
              <option value="REJECTED">{ar ? "مرفوض" : "Rejetés"}</option>
              <option value="EXPIRED">{ar ? "منتهي الصلاحية" : "Expirés"}</option>
              <option value="FAILED">{ar ? "فاشل" : "Échecs"}</option>
            </select>
          }
        >
          {loading ? (
            <p className="py-6 text-center text-sm text-slate-500">
              {ar ? "جاري تحميل المقترحات..." : "Chargement des propositions..."}
            </p>
          ) : filteredProposals.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500" data-testid="proposals-empty-state">
              {ar ? "لا توجد مقترحات مطابقة لهذا الفلتر." : "Aucune proposition pour ce filtre."}
            </p>
          ) : (
            <ul className="space-y-3" data-testid="proposals-list">
              {filteredProposals.map((item) => {
                const isSelected = item.id === selectedProposalId;
                const label =
                  (ar ? item.actionSummary?.targetLabelAr : item.actionSummary?.targetLabelFr) ||
                  item.toolName;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      data-testid={`proposal-row-${item.id}`}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedProposalId(item.id)}
                      className={`w-full min-w-0 rounded-xl border p-4 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2559D6] ${
                        isSelected
                          ? "border-[#2559D6] bg-[#2559D6]/[0.04]"
                          : "border-slate-200 bg-white hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-mono font-semibold text-slate-700">
                          {item.toolName}
                        </span>
                        {renderStatusBadge(item)}
                      </div>
                      <p className="mt-2 text-sm font-semibold text-[#0B172A] break-words">{label}</p>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <span>
                          {ar ? "المؤسسة:" : "Org :"} {item.actionSummary?.organizationName ?? "—"}
                        </span>
                        <span>
                          {ar ? "تنتهي:" : "Expire :"} {formatDateTime(item.expiresAt)}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </AdminSectionCard>

        {/* Right: Review & Explicit Confirmation Panel */}
        <AdminSectionCard
          title={ar ? "مراجعة المقترح والقرار" : "Révision & Décision"}
          subtitle={
            ar
              ? "يُلغى التأكيد إذا انتهت المهلة، تغيرت الصلاحية، أو تغيرت البصمة."
              : "La confirmation échoue si le délai expire, les permissions changent ou l'empreinte diffère."
          }
        >
          {!activeDetail ? (
            <p className="py-8 text-center text-sm text-slate-500">
              {ar
                ? "اختر مقترحًا من القائمة لمعاينة التفاصيل واتخاذ القرار."
                : "Sélectionnez une proposition dans la file pour l'inspecter."}
            </p>
          ) : (
            <div className="space-y-4 min-w-0" data-testid="proposal-review-panel">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div className="min-w-0">
                  <span className="text-xs font-mono text-slate-500 block break-all">
                    {activeDetail.id}
                  </span>
                  <h3 className="mt-1 text-base font-bold text-[#0B172A] break-words">
                    {(ar
                      ? activeDetail.actionSummary?.targetLabelAr
                      : activeDetail.actionSummary?.targetLabelFr) || activeDetail.toolName}
                  </h3>
                </div>
                {renderStatusBadge(activeDetail)}
              </div>

              {reviewLoading && (
                <p className="text-xs text-slate-500">
                  {ar ? "جاري التحقق من أحدث حالة للمقترح..." : "Vérification de l'état serveur..."}
                </p>
              )}

              <dl className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-[#F6F8FB] p-4 text-xs sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="font-semibold text-slate-500">{ar ? "الأداة" : "Outil"}</dt>
                  <dd className="mt-0.5 font-mono text-[#0B172A] break-all">{activeDetail.toolName}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-semibold text-slate-500">{ar ? "المؤسسة" : "Organisation"}</dt>
                  <dd className="mt-0.5 text-[#0B172A] break-words">
                    {activeDetail.actionSummary?.organizationName ?? activeDetail.organizationId ?? "—"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-semibold text-slate-500">{ar ? "تاريخ الطلب" : "Demandé le"}</dt>
                  <dd className="mt-0.5 text-[#0B172A]">{formatDateTime(activeDetail.requestedAt)}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-semibold text-slate-500">{ar ? "انتهاء الصلاحية" : "Expiration"}</dt>
                  <dd className="mt-0.5 text-[#0B172A]">{formatDateTime(activeDetail.expiresAt)}</dd>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <dt className="font-semibold text-slate-500">
                    {ar ? "بصمة الحمولة (SHA-256)" : "Empreinte de charge utile (SHA-256)"}
                  </dt>
                  <dd
                    data-testid="proposal-input-hash"
                    className="mt-0.5 font-mono text-[11px] text-slate-700 break-all"
                  >
                    {activeDetail.inputHash}
                  </dd>
                </div>
              </dl>

              {activeDetail.actionSummary?.hasRedactedNotes && (
                <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-600">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#2559D6]" />
                  <span>
                    {ar
                      ? "تم التحقق من وجود ملاحظة نصية سرية ومرتبطة بالبصمة دون كشف نصها الخام في الواجهة."
                      : "Une note textuelle confidentielle est incluse dans l'empreinte mais masquée dans cette prévisualisation."}
                  </span>
                </div>
              )}

              {activeDetail.errorMessage && (
                <div
                  role="alert"
                  className="rounded-lg border border-[#B91C1C]/30 bg-[#B91C1C]/10 px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
                >
                  {activeDetail.errorMessage}
                </div>
              )}

              {/* Action zone strictly driven by state */}
              {isCommittedAuditPending(activeDetail) ? (
                <div
                  data-testid="committed-audit-pending-banner"
                  className="space-y-3 rounded-xl border border-[#B45309]/40 bg-[#B45309]/10 p-4"
                >
                  <p className="text-xs font-semibold text-[#B45309]">
                    {ar
                      ? "تنبيه حوكمة: تم تنفيذ الإجراء الفعلي وحفظه مسبقًا، لكن سجل التدقيق لم يكتمل. لا يُسمح بإعادة التنفيذ لتجنب التكرار."
                      : "Action déjà engagée en base : la mutation métier a réussi mais l'écriture du journal d'audit a échoué. Toute ré-exécution est bloquée pour éviter un doublon."}
                  </p>
                  <button
                    type="button"
                    data-testid="reconcile-proposal-button"
                    disabled={actingProposalId === activeDetail.id}
                    onClick={() => void handleReconcile(activeDetail)}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#B45309] px-4 py-2 text-sm font-semibold text-white hover:bg-[#92400E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309] disabled:opacity-50"
                  >
                    {actingProposalId === activeDetail.id
                      ? ar
                        ? "جاري المطابقة..."
                        : "Réconciliation..."
                      : ar
                        ? "مطابقة السجل وإغلاق التنفيذ"
                        : "Réconcilier le journal"}
                  </button>
                </div>
              ) : activeDetail.status === "PROPOSED" ? (
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    data-testid="confirm-proposal-button"
                    disabled={actingProposalId === activeDetail.id}
                    onClick={() => void handleConfirm(activeDetail)}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#14765A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0F5C46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#14765A] focus-visible:ring-offset-2 disabled:opacity-50"
                  >
                    {actingProposalId === activeDetail.id
                      ? ar
                        ? "جاري التنفيذ..."
                        : "Exécution..."
                      : ar
                        ? "موافقة وتنفيذ"
                        : "Approuver et exécuter"}
                  </button>
                  <button
                    type="button"
                    data-testid="reject-proposal-button"
                    disabled={actingProposalId === activeDetail.id}
                    onClick={() => void handleReject(activeDetail)}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#B91C1C]/40 bg-white px-5 py-2.5 text-sm font-semibold text-[#B91C1C] hover:bg-[#B91C1C]/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C] focus-visible:ring-offset-2 disabled:opacity-50"
                  >
                    {ar ? "رفض المقترح" : "Rejeter"}
                  </button>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                  {activeDetail.status === "EXECUTED" &&
                    (ar
                      ? `اكتمل التنفيذ في ${formatDateTime(activeDetail.executedAt)}.`
                      : `Exécuté le ${formatDateTime(activeDetail.executedAt)} — aucune autre exécution possible.`)}
                  {activeDetail.status === "REJECTED" &&
                    (ar
                      ? `تم الرفض في ${formatDateTime(activeDetail.rejectedAt)}.`
                      : `Rejeté le ${formatDateTime(activeDetail.rejectedAt)} — aucune mutation effectuée.`)}
                  {activeDetail.status === "EXPIRED" &&
                    (ar
                      ? `انتهت الصلاحية في ${formatDateTime(activeDetail.expiredAt ?? activeDetail.expiresAt)}.`
                      : `Expiré le ${formatDateTime(activeDetail.expiredAt ?? activeDetail.expiresAt)}.`)}
                  {activeDetail.status === "FAILED" &&
                    (ar
                      ? "فشل الإجراء قبل تطبيق أي تغيير في البيانات."
                      : "Échec avant toute mutation métier.")}
                </div>
              )}
            </div>
          )}
        </AdminSectionCard>
      </div>
    </div>
  );
}
