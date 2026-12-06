"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Users,
  Clock,
  CheckCircle2,
  XCircle,
  ShieldAlert,
  UserMinus,
  Loader2,
  AlertCircle,
  ShieldCheck,
} from "lucide-react";
import type { Locale } from "@/types";
import type {
  StudentActiveGuardianItem,
  StudentPendingInvitationItem,
} from "@/server/queries/relationships";

function getRelationshipLabel(type: string, ar: boolean): string {
  switch (type) {
    case "MOTHER":
      return ar ? "الأم" : "Mère";
    case "FATHER":
      return ar ? "الأب" : "Père";
    case "GUARDIAN":
      return ar ? "الولي الشرعي" : "Tuteur légal";
    default:
      return ar ? "صلة أخرى" : "Autre lien";
  }
}

function getVerificationLabel(status: string, ar: boolean): string {
  switch (status) {
    case "VERIFIED_BY_STUDENT":
      return ar ? "مُفعّل بموافقتك" : "Validé par vous";
    case "VERIFIED_NEW_CHILD":
      return ar ? "ملف عائلي مُنشأ" : "Profil créé par le parent";
    case "VERIFIED_BY_ADMIN":
      return ar ? "مُفعّل عبر الإدارة" : "Validé par l'administration";
    case "LEGACY_UNREVIEWED":
      return ar ? "ربط عائلي قائم" : "Lien historique actif";
    default:
      return ar ? "وصول نشط" : "Accès actif";
  }
}

export function LearnerFamilyLinksPanel({
  locale,
  initialPending,
  initialGuardians,
}: {
  locale: Locale;
  initialPending: StudentPendingInvitationItem[];
  initialGuardians: StudentActiveGuardianItem[];
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const searchParams = useSearchParams();
  const tokenFromUrl = searchParams.get("familyToken")?.trim() || undefined;

  const [dismissedInviteIds, setDismissedInviteIds] = useState<string[]>([]);
  const [revokedLinkIds, setRevokedLinkIds] = useState<string[]>([]);

  const pendingInvitations = initialPending.filter(
    (inv) => !dismissedInviteIds.includes(inv.invitationId),
  );
  const activeGuardians = initialGuardians.filter(
    (g) => !revokedLinkIds.includes(g.linkId),
  );

  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] =
    useState<StudentActiveGuardianItem | null>(null);

  const cancelRevokeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!confirmRevoke) return;
    cancelRevokeRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busyId) {
        setConfirmRevoke(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [confirmRevoke, busyId]);

  async function handleInvitationDecision(
    invitationId: string,
    decision: "APPROVE" | "DECLINE",
  ) {
    setBusyId(invitationId);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const res = await fetch(
        `/api/account/parent-links/invitations/${invitationId}/respond`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            decision,
            ...(tokenFromUrl ? { token: tokenFromUrl } : {}),
          }),
        },
      );

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.error === "INVALID_TOKEN") {
          setErrorMessage(
            ar
              ? "رمز التحقق غير مطابق لهذه الدعوة. يرجى استخدام الطلب مباشرة من هذه القائمة."
              : "Le jeton de vérification fourni ne correspond pas à cette demande.",
          );
        } else if (data.error === "INVITATION_EXPIRED") {
          setErrorMessage(
            ar
              ? "انتهت صلاحية هذا الطلب. يجب على الولي إرسال طلب جديد."
              : "Cette invitation a expiré. Le parent devra envoyer une nouvelle demande.",
          );
          setDismissedInviteIds((prev) =>
            prev.includes(invitationId) ? prev : [...prev, invitationId],
          );
        } else if (
          data.error === "INVITATION_ALREADY_RESOLVED" ||
          data.error === "LINK_REVOKED"
        ) {
          setErrorMessage(
            ar
              ? "تمت معالجة هذا الطلب مسبقاً."
              : "Cette invitation a déjà été traitée ou révoquée.",
          );
        } else {
          setErrorMessage(
            ar
              ? "تعذر تسجيل قرارك. يرجى المحاولة مجدداً."
              : "Impossible d'enregistrer votre réponse.",
          );
        }
        return;
      }

      setDismissedInviteIds((prev) =>
        prev.includes(invitationId) ? prev : [...prev, invitationId],
      );
      setStatusMessage(
        decision === "APPROVE"
          ? ar
            ? "تمت الموافقة على ارتباط الولي بنجاح."
            : "L'association familiale a été approuvée."
          : ar
            ? "تم رفض طلب الربط."
            : "La demande d'association a été refusée.",
      );
      router.refresh();
    } catch {
      setErrorMessage(ar ? "خطأ في الاتصال بالخادم." : "Erreur réseau.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmRevoke() {
    if (!confirmRevoke) return;
    const target = confirmRevoke;
    setBusyId(target.linkId);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const res = await fetch(`/api/account/parent-links/${target.linkId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setErrorMessage(
          ar
            ? "تعذر سحب صلاحية الوصول حالياً."
            : "Impossible de révoquer cet accès pour le moment.",
        );
        return;
      }

      setRevokedLinkIds((prev) =>
        prev.includes(target.linkId) ? prev : [...prev, target.linkId],
      );
      setConfirmRevoke(null);
      setStatusMessage(
        ar
          ? `تم سحب وصول (${target.parentName}) فوراً.`
          : `L'accès de ${target.parentName} a été immédiatement révoqué.`,
      );
      router.refresh();
    } catch {
      setErrorMessage(ar ? "خطأ في الاتصال بالخادم." : "Erreur réseau.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section
      aria-labelledby="learner-family-access-title"
      className="rounded-xl border border-[#DFE5EE] bg-white p-6 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[#2559D6]">
            <Users size={16} aria-hidden="true" />
            <span className="text-xs font-semibold uppercase tracking-wider">
              {ar ? "الروابط العائلية والصلاحيات" : "Accès familial & tuteurs"}
            </span>
          </div>
          <h2
            id="learner-family-access-title"
            className="mt-1 text-base font-bold text-[#0B172A]"
          >
            {ar
              ? "طلبات الارتباط العائلي وأولياء الأمور المرتبطون"
              : "Demandes d'association & parents liés"}
          </h2>
          <p className="mt-1 text-xs text-[#68758A] leading-relaxed">
            {ar
              ? "تحكّم في الحسابات العائلية المخولة بمتابعة تقدمك التعليمي وملفك التربوي، مع إمكانية سحب الوصول في أي وقت."
              : "Contrôlez les comptes parents autorisés à suivre votre progression et votre accompagnement. Vous pouvez révoquer un accès à tout moment."}
          </p>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-[#B91C1C]"
        >
          <AlertCircle size={15} className="flex-none" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-[#14765A]"
        >
          <CheckCircle2 size={15} className="flex-none" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Pending requests */}
      {pendingInvitations.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#2559D6]">
            {ar
              ? `طلبات بانتظار موافقتك (${pendingInvitations.length})`
              : `Demandes en attente de votre validation (${pendingInvitations.length})`}
          </h3>
          <ul className="space-y-3">
            {pendingInvitations.map((inv) => {
              const isBusy = busyId === inv.invitationId;
              return (
                <li
                  key={inv.invitationId}
                  className="rounded-xl border border-blue-200 bg-[#F6F8FB] p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#2559D6]">
                          <Clock size={12} aria-hidden="true" />
                          <span>{ar ? "طلب جديد" : "En attente"}</span>
                        </span>
                        <span className="rounded-full border border-[#DFE5EE] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#2D3A4F]">
                          {getRelationshipLabel(inv.relationshipType, ar)}
                        </span>
                        {tokenFromUrl ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-[#14765A]">
                            <ShieldCheck size={12} aria-hidden="true" />
                            <span>{ar ? "رابط الدعوة مفتوح" : "Lien vérifié"}</span>
                          </span>
                        ) : null}
                      </div>
                      <p className="text-sm font-semibold text-[#0B172A]">
                        {inv.parentName}
                      </p>
                      <p className="text-xs text-[#2D3A4F] leading-relaxed pt-1">
                        {ar
                          ? "تمنح الموافقة لهذا الحساب صلاحية الاطلاع على ملفك التربوي، نتائجك، ومراسلة فريق الرعاية."
                          : "En approuvant, ce parent pourra consulter votre progression, votre suivi PPS et échanger avec l'équipe soignante."}
                      </p>
                      <p className="text-[11px] text-[#68758A]">
                        {ar ? "تنتهي الصلاحية:" : "Expire le :"}{" "}
                        {new Date(inv.expiresAt).toLocaleString(
                          ar ? "ar-TN" : "fr-TN",
                          { dateStyle: "medium", timeStyle: "short" },
                        )}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 self-end sm:self-center">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleInvitationDecision(inv.invitationId, "DECLINE")
                        }
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#DFE5EE] bg-white px-3.5 py-2 text-xs font-semibold text-[#0B172A] hover:bg-red-50 hover:border-red-200 hover:text-[#B91C1C] active:scale-[0.98] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle size={14} />
                        <span>{ar ? "رفض" : "Refuser"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleInvitationDecision(inv.invitationId, "APPROVE")
                        }
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#2559D6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1745B8] active:scale-[0.98] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                      >
                        {isBusy ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <CheckCircle2 size={14} />
                        )}
                        <span>{ar ? "موافقة" : "Approuver"}</span>
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Active guardians */}
      <div className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#68758A]">
          {ar
            ? `الأولياء المفعلون (${activeGuardians.length})`
            : `Parents ou tuteurs autorisés (${activeGuardians.length})`}
        </h3>

        {activeGuardians.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#DFE5EE] bg-[#F6F8FB]/70 px-4 py-3 text-xs text-[#68758A]">
            {ar
              ? "لا يوجد أي ولي أمر أو وصي مرتبط بحسابك حالياً."
              : "Aucun compte parent ou tuteur n'est actuellement lié à votre profil."}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {activeGuardians.map((guardian) => (
              <li
                key={guardian.linkId}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-[#DFE5EE] bg-white p-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#0B172A]">
                      {guardian.parentName}
                    </span>
                    <span className="rounded-full bg-[#F6F8FB] border border-[#DFE5EE] px-2.5 py-0.5 text-[11px] font-medium text-[#2D3A4F]">
                      {getRelationshipLabel(guardian.relationshipType, ar)}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-[#14765A]">
                      <ShieldCheck size={12} aria-hidden="true" />
                      <span>{getVerificationLabel(guardian.verificationStatus, ar)}</span>
                    </span>
                  </div>
                  <p className="text-xs text-[#68758A]">
                    {ar ? "مرتبط منذ" : "Lié depuis le"}{" "}
                    {new Date(guardian.verifiedAt ?? guardian.createdAt).toLocaleDateString(
                      ar ? "ar-TN" : "fr-TN",
                      { dateStyle: "medium" },
                    )}
                  </p>
                </div>

                <div className="flex-none self-end sm:self-center">
                  <button
                    type="button"
                    disabled={busyId === guardian.linkId}
                    onClick={() => setConfirmRevoke(guardian)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#B91C1C] hover:bg-red-50 active:scale-[0.98] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                  >
                    <UserMinus size={14} />
                    <span>{ar ? "سحب الوصول" : "Révoquer l'accès"}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Confirmation dialog */}
      {confirmRevoke && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="learner-revoke-dialog-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#DFE5EE] bg-white p-6 shadow-xl">
            <div className="flex items-center gap-2 text-[#B91C1C]">
              <ShieldAlert size={18} aria-hidden="true" />
              <h3
                id="learner-revoke-dialog-title"
                className="text-base font-bold text-[#0B172A]"
              >
                {ar ? "تأكيد سحب صلاحية الوصول" : "Confirmer la révocation d'accès"}
              </h3>
            </div>
            <p className="mt-2.5 text-xs text-[#2D3A4F] leading-relaxed">
              {ar
                ? `سيفقد (${confirmRevoke.parentName}) فوراً إمكانية الاطلاع على ملفك، الملاحظات الإكلينيكية، الوثائق، والمراسلات. ستبقى السجلات محفوظة للأخصائيين وبقية الأولياء المفعلين.`
                : `${confirmRevoke.parentName} perdra immédiatement l'accès à votre dossier PPS, vos observations, vos documents et vos conversations. L'historique reste préservé pour l'équipe soignante et les autres tuteurs actifs.`}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                ref={cancelRevokeRef}
                type="button"
                disabled={busyId === confirmRevoke.linkId}
                onClick={() => setConfirmRevoke(null)}
                className="min-h-[44px] rounded-lg border border-[#DFE5EE] bg-white px-4 py-2 text-xs font-semibold text-[#0B172A] hover:bg-[#F6F8FB] transition-colors duration-150 cursor-pointer"
              >
                {ar ? "إلغاء" : "Annuler"}
              </button>
              <button
                type="button"
                disabled={busyId === confirmRevoke.linkId}
                onClick={handleConfirmRevoke}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 active:scale-[0.98] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
              >
                {busyId === confirmRevoke.linkId ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <UserMinus size={14} />
                )}
                <span>{ar ? "نعم، سحب الوصول" : "Confirmer la révocation"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
