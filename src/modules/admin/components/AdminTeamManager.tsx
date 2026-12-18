"use client";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Search, Shield, Trash2, UserPlus, Users } from "lucide-react";
import { AdminSudoModal } from "@/components/admin/AdminSudoModal";
import { AdminSectionCard } from "@/modules/admin/components/AdminSectionCard";
import {
  ADMIN_STAFF_ROLE_LABELS,
  ADMIN_STAFF_ROLE_PERMISSIONS,
  adminStaffRoles,
  type AdminStaffRole,
} from "@/modules/admin/domain/permissions";
import type { AdminTeamCandidate, AdminTeamMember } from "@/modules/admin/queries/admin-team";
import type { Locale } from "@/types";

type SerializedTeamMember = Omit<AdminTeamMember, "createdAt" | "lastGrantedAt"> & {
  createdAt: string;
  lastGrantedAt: string | null;
};

type PendingAction =
  | { type: "invite"; email: string; userId?: string; roles: AdminStaffRole[] }
  | { type: "update"; userId: string; roles: AdminStaffRole[] }
  | { type: "remove"; userId: string };

const COPY = {
  fr: {
    inviteTitle: "Inviter un membre d’équipe",
    inviteSubtitle: "Sélectionnez un compte utilisateur existant et attribuez-lui un ou plusieurs rôles.",
    searchLabel: "Rechercher un utilisateur existant (nom ou e-mail)",
    searchPlaceholder: "ex. nour@anei.local",
    emailLabel: "Ou saisir l’adresse e-mail exacte du compte",
    emailPlaceholder: "collaborateur@anei.local",
    rolesLabel: "Rôles attribués",
    inviteCta: "Ajouter à l’équipe",
    inviting: "Ajout en cours…",
    selectAtLeastOne: "Sélectionnez au moins un rôle.",
    enterEmailOrUser: "Sélectionnez un utilisateur ou saisissez une adresse e-mail valide.",
    candidatesHeading: "Comptes correspondants",
    noCandidates: "Aucun compte utilisateur standard trouvé pour cette recherche.",
    selectedCandidate: "Compte sélectionné",
    clearSelection: "Effacer",
    membersTitle: "Membres de l’équipe d’administration",
    membersSubtitle: "Super administrateurs et membres du staff avec leurs rôles actifs.",
    memberCol: "Membre",
    statusCol: "Statut",
    rolesCol: "Rôles d’équipe",
    actionsCol: "Actions",
    superAdminBadge: "Super Admin (tous droits)",
    staffBadge: "Staff Admin",
    youBadge: "Vous",
    superAdminNote: "Accès complet. Aucun rôle staff requis.",
    saveRoles: "Enregistrer",
    saving: "Enregistrement…",
    remove: "Retirer",
    confirmRemove: "Confirmer le retrait",
    cancel: "Annuler",
    selfProtected: "Votre propre compte Super Admin est protégé.",
    lastSuperAdminProtected: "Dernier Super Admin protégé.",
    referenceTitle: "Matrice des rôles & permissions",
    referenceSubtitle: "Chaque rôle staff donne uniquement accès aux sections et actions de son périmètre.",
    permissionsCount: "permissions",
    totalMembers: "Membres totaux",
    superAdmins: "Super Admins",
    staffCount: "Staff actif",
    sudoTitle: "Confirmation de sécurité (Mode Sudo)",
    sudoDescription:
      "La modification de l’équipe d’administration ou des rôles d’accès exige la confirmation de votre mot de passe.",
    successInvited: "Membre ajouté à l’équipe d’administration.",
    successUpdated: "Rôles mis à jour avec succès.",
    successRemoved: "Membre retiré de l’équipe (rétabli en utilisateur standard).",
    errors: {
      USER_NOT_FOUND: "Aucun compte trouvé avec cet identifiant ou e-mail.",
      CANNOT_DEMOTE_SELF: "Vous ne pouvez pas rétrograder votre propre compte Super Admin.",
      LAST_SUPER_ADMIN: "Impossible de rétrograder ou retirer le dernier Super Admin.",
      PREVIEW_ACCOUNT_FORBIDDEN: "Un compte démo de prévisualisation ne peut pas devenir staff.",
      SUPER_ADMIN_IMMUTABLE: "Les privilèges Super Admin ne peuvent pas être réduits ici.",
      INVALID_INPUT: "Vérifiez les champs saisis et sélectionnez au moins un rôle.",
      RATE_LIMITED: "Trop de requêtes. Veuillez patienter un instant.",
      NETWORK: "Erreur réseau lors de la communication avec le serveur.",
      DEFAULT: "L’opération a échoué.",
    },
  },
  ar: {
    inviteTitle: "دعوة عضو جديد إلى فريق الإدارة",
    inviteSubtitle: "اختر حساب مستخدم مسجلاً وامنحه دوراً واحداً أو أكثر.",
    searchLabel: "ابحث عن مستخدم مسجل (الاسم أو البريد الإلكتروني)",
    searchPlaceholder: "مثال: nour@anei.local",
    emailLabel: "أو أدخل البريد الإلكتروني الدقيق للحساب",
    emailPlaceholder: "collaborateur@anei.local",
    rolesLabel: "الأدوار المسندة",
    inviteCta: "إضافة إلى الفريق",
    inviting: "جارٍ الإضافة…",
    selectAtLeastOne: "يرجى اختيار دور واحد على الأقل.",
    enterEmailOrUser: "يرجى اختيار حساب مستخدم أو إدخال بريد إلكتروني صحيح.",
    candidatesHeading: "الحسابات المطابقة",
    noCandidates: "لم يتم العثور على حساب مستخدم عادي مطابق للبحث.",
    selectedCandidate: "الحساب المختار",
    clearSelection: "مسح",
    membersTitle: "أعضاء فريق الإدارة",
    membersSubtitle: "المديرون العامون وأعضاء الفريق الإداري مع أدوارهم النشطة.",
    memberCol: "العضو",
    statusCol: "الصفة",
    rolesCol: "أدوار الفريق",
    actionsCol: "الإجراءات",
    superAdminBadge: "مدير عام (كامل الصلاحيات)",
    staffBadge: "عضو فريق إداري",
    youBadge: "أنت",
    superAdminNote: "صلاحيات كاملة. لا يحتاج إلى أدوار فرعية.",
    saveRoles: "حفظ",
    saving: "جارٍ الحفظ…",
    remove: "إزالة",
    confirmRemove: "تأكيد الإزالة",
    cancel: "إلغاء",
    selfProtected: "حسابك كمدير عام محمي من التخفيض.",
    lastSuperAdminProtected: "آخر مدير عام محمي.",
    referenceTitle: "جدول الأدوار والصلاحيات",
    referenceSubtitle: "كل دور يمنح صلاحية الوصول فقط للأقسام والإجراءات الخاصة بمجاله.",
    permissionsCount: "صلاحية",
    totalMembers: "إجمالي الأعضاء",
    superAdmins: "المديرون العامون",
    staffCount: "فريق العمل",
    sudoTitle: "تأكيد أمني (وضع Sudo)",
    sudoDescription: "تعديل أعضاء فريق الإدارة أو أدوارهم يتطلب تأكيد كلمة مرور المدير العام.",
    successInvited: "تمت إضافة العضو إلى فريق الإدارة.",
    successUpdated: "تم تحديث الأدوار بنجاح.",
    successRemoved: "تمت إزالة العضو من فريق الإدارة وإعادته إلى حساب مستخدم.",
    errors: {
      USER_NOT_FOUND: "لم يتم العثور على حساب بهذا المعرف أو البريد الإلكتروني.",
      CANNOT_DEMOTE_SELF: "لا يمكنك تخفيض رتبة حسابك كمدير عام.",
      LAST_SUPER_ADMIN: "لا يمكن تخفيض أو إزالة آخر مدير عام.",
      PREVIEW_ACCOUNT_FORBIDDEN: "لا يمكن ترقية حساب معاينة تجريبي إلى فريق الإدارة.",
      SUPER_ADMIN_IMMUTABLE: "لا يمكن تقليص صلاحيات المدير العام من هنا.",
      INVALID_INPUT: "يرجى التحقق من البيانات واختيار دور واحد على الأقل.",
      RATE_LIMITED: "تم تجاوز الحد المسموح من الطلبات. يرجى الانتظار قليلاً.",
      NETWORK: "حدث خطأ في الاتصال بالخادم.",
      DEFAULT: "تعذّر إتمام العملية.",
    },
  },
  en: {
    inviteTitle: "Invite a team member",
    inviteSubtitle: "Select an existing user account and assign one or more staff roles.",
    searchLabel: "Search existing users (name or email)",
    searchPlaceholder: "e.g. nour@anei.local",
    emailLabel: "Or enter the exact account email address",
    emailPlaceholder: "staff@anei.local",
    rolesLabel: "Assigned roles",
    inviteCta: "Add to team",
    inviting: "Adding…",
    selectAtLeastOne: "Select at least one role.",
    enterEmailOrUser: "Select a user account or enter a valid email address.",
    candidatesHeading: "Matching user accounts",
    noCandidates: "No standard user accounts matched your search.",
    selectedCandidate: "Selected account",
    clearSelection: "Clear",
    membersTitle: "Administration team members",
    membersSubtitle: "Super administrators and staff members with their active roles.",
    memberCol: "Member",
    statusCol: "Status",
    rolesCol: "Staff roles",
    actionsCol: "Actions",
    superAdminBadge: "Super Admin (full access)",
    staffBadge: "Admin Staff",
    youBadge: "You",
    superAdminNote: "Full platform access. No staff roles required.",
    saveRoles: "Save",
    saving: "Saving…",
    remove: "Remove",
    confirmRemove: "Confirm removal",
    cancel: "Cancel",
    selfProtected: "Your own Super Admin account is protected.",
    lastSuperAdminProtected: "Last Super Admin is protected.",
    referenceTitle: "Role & permission matrix",
    referenceSubtitle: "Each staff role grants access strictly to its operational perimeter.",
    permissionsCount: "permissions",
    totalMembers: "Total members",
    superAdmins: "Super Admins",
    staffCount: "Active staff",
    sudoTitle: "Security confirmation (Sudo Mode)",
    sudoDescription: "Changing admin team membership or access roles requires confirming your password.",
    successInvited: "Member added to the admin team.",
    successUpdated: "Staff roles updated.",
    successRemoved: "Member removed from the admin team (restored to standard user).",
    errors: {
      USER_NOT_FOUND: "No account was found for that user or email.",
      CANNOT_DEMOTE_SELF: "You cannot demote your own Super Admin account.",
      LAST_SUPER_ADMIN: "Cannot demote or remove the last Super Admin.",
      PREVIEW_ACCOUNT_FORBIDDEN: "Preview demo accounts cannot be assigned admin staff roles.",
      SUPER_ADMIN_IMMUTABLE: "Super Admin privileges cannot be reduced here.",
      INVALID_INPUT: "Check your input and select at least one role.",
      RATE_LIMITED: "Too many requests. Please wait a moment.",
      NETWORK: "Network error while contacting the server.",
      DEFAULT: "Operation failed.",
    },
  },
} as const;

export function AdminTeamManager({
  locale,
  currentUserId,
  initialMembers,
}: {
  locale: Locale;
  currentUserId: string;
  initialMembers: SerializedTeamMember[];
}) {
  const router = useRouter();
  const t = COPY[locale] ?? COPY.fr;
  const ar = locale === "ar";
  const searchInputId = useId();
  const emailInputId = useId();

  const [members, setMembers] = useState<SerializedTeamMember[]>(initialMembers);
  const [roleDrafts, setRoleDrafts] = useState<Record<string, AdminStaffRole[]>>(() => {
    const initial: Record<string, AdminStaffRole[]> = {};
    for (const m of initialMembers) initial[m.id] = [...m.staffRoles];
    return initial;
  });

  const [searchQuery, setSearchQuery] = useState("");
  const [candidates, setCandidates] = useState<AdminTeamCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedCandidate, setSelectedCandidate] = useState<AdminTeamCandidate | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRoles, setInviteRoles] = useState<AdminStaffRole[]>(["SUPPORT"]);
  const [submittingInvite, setSubmittingInvite] = useState(false);

  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [sudoOpen, setSudoOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  const superAdminCount = members.filter((m) => m.role === "SUPER_ADMIN").length;
  const staffCount = members.filter((m) => m.role === "ADMIN").length;

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/admin/team?q=${encodeURIComponent(q)}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json().catch(() => null)) as { candidates?: AdminTeamCandidate[] } | null;
        if (data?.candidates) setCandidates(data.candidates);
      } catch {
        // Ignore aborted or transient search errors
      } finally {
        setSearching(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  function mapErrorCode(code: string | undefined): string {
    if (!code) return t.errors.DEFAULT;
    return (t.errors as Record<string, string>)[code] ?? t.errors.DEFAULT;
  }

  async function refreshMembers() {
    const res = await fetch("/api/admin/team");
    if (!res.ok) return;
    const data = (await res.json().catch(() => null)) as { members?: SerializedTeamMember[] } | null;
    if (!data?.members) return;
    setMembers(data.members);
    const nextDrafts: Record<string, AdminStaffRole[]> = {};
    for (const m of data.members) nextDrafts[m.id] = [...m.staffRoles];
    setRoleDrafts(nextDrafts);
  }

  function toggleInviteRole(role: AdminStaffRole) {
    setInviteRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
    );
  }

  function toggleDraftRole(userId: string, role: AdminStaffRole) {
    setRoleDrafts((prev) => {
      const current = prev[userId] ?? [];
      const next = current.includes(role)
        ? current.filter((r) => r !== role)
        : [...current, role];
      return { ...prev, [userId]: next };
    });
  }

  async function executeInvite(action: Extract<PendingAction, { type: "invite" }>) {
    setSubmittingInvite(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const payload = action.userId
        ? { userId: action.userId, roles: action.roles }
        : { email: action.email, roles: action.roles };
      const res = await fetch("/api/admin/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };

      if (res.status === 403 && data.error === "SUDO_REQUIRED") {
        setPendingAction(action);
        setSudoOpen(true);
        return;
      }
      if (!res.ok) {
        setErrorMessage(mapErrorCode(data.error));
        return;
      }

      setSelectedCandidate(null);
      setInviteEmail("");
      setSearchQuery("");
      setCandidates([]);
      setStatusMessage(t.successInvited);
      await refreshMembers();
      router.refresh();
    } catch {
      setErrorMessage(t.errors.NETWORK);
    } finally {
      setSubmittingInvite(false);
    }
  }

  async function executeUpdate(action: Extract<PendingAction, { type: "update" }>) {
    setBusyUserId(action.userId);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/admin/team/${encodeURIComponent(action.userId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roles: action.roles }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };

      if (res.status === 403 && data.error === "SUDO_REQUIRED") {
        setPendingAction(action);
        setSudoOpen(true);
        return;
      }
      if (!res.ok) {
        setErrorMessage(mapErrorCode(data.error));
        return;
      }

      setStatusMessage(t.successUpdated);
      await refreshMembers();
      router.refresh();
    } catch {
      setErrorMessage(t.errors.NETWORK);
    } finally {
      setBusyUserId(null);
    }
  }

  async function executeRemove(action: Extract<PendingAction, { type: "remove" }>) {
    setBusyUserId(action.userId);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/admin/team/${encodeURIComponent(action.userId)}`, {
        method: "DELETE",
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };

      if (res.status === 403 && data.error === "SUDO_REQUIRED") {
        setPendingAction(action);
        setSudoOpen(true);
        return;
      }
      if (!res.ok) {
        setErrorMessage(mapErrorCode(data.error));
        return;
      }

      setConfirmRemoveId(null);
      setStatusMessage(t.successRemoved);
      await refreshMembers();
      router.refresh();
    } catch {
      setErrorMessage(t.errors.NETWORK);
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleInviteSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    if (inviteRoles.length === 0) {
      setErrorMessage(t.selectAtLeastOne);
      return;
    }

    const email = inviteEmail.trim();
    if (!selectedCandidate && !email) {
      setErrorMessage(t.enterEmailOrUser);
      return;
    }

    await executeInvite({
      type: "invite",
      userId: selectedCandidate?.id,
      email: selectedCandidate ? selectedCandidate.email : email,
      roles: [...inviteRoles],
    });
  }

  function hasRoleDraftChanges(member: SerializedTeamMember): boolean {
    const draft = [...(roleDrafts[member.id] ?? [])].sort();
    const saved = [...member.staffRoles].sort();
    if (draft.length !== saved.length) return true;
    return draft.some((role, idx) => role !== saved[idx]);
  }

  return (
    <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>{t.totalMembers}</span>
            <Users className="h-4 w-4 text-[#0A192F]" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-[#0A192F]">{members.length}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>{t.superAdmins}</span>
            <Shield className="h-4 w-4 text-[var(--admin-primary)]" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-[var(--admin-primary)]">{superAdminCount}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>{t.staffCount}</span>
            <UserPlus className="h-4 w-4 text-[#14765A]" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-[#14765A]">{staffCount}</div>
        </div>
      </div>

      {statusMessage ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] font-medium text-emerald-900"
        >
          {statusMessage}
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-medium text-red-900"
        >
          {errorMessage}
        </div>
      ) : null}

      {/* Invite Form */}
      <AdminSectionCard title={t.inviteTitle} subtitle={t.inviteSubtitle}>
        <form onSubmit={handleInviteSubmit} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor={searchInputId} className="block text-xs font-semibold text-[#0A192F]">
                {t.searchLabel}
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 -translate-y-1/2 start-3 h-4 w-4 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id={searchInputId}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSearchQuery(next);
                    if (next.trim().length < 2) {
                      setCandidates([]);
                    }
                  }}
                  placeholder={t.searchPlaceholder}
                  className="min-h-11 w-full rounded-lg border border-slate-300 bg-white ps-9 pe-3 text-[13px] text-[#0A192F] focus:border-[var(--admin-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--admin-primary)]"
                />
              </div>

              {selectedCandidate ? (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[var(--admin-primary)]/30 bg-blue-50/70 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-semibold text-[var(--admin-primary)] block">{t.selectedCandidate}</span>
                    <span className="font-medium text-[#0A192F] truncate block">
                      {selectedCandidate.name} · <bdi dir="ltr">{selectedCandidate.email}</bdi>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedCandidate(null)}
                    className="min-h-9 shrink-0 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    {t.clearSelection}
                  </button>
                </div>
              ) : null}

              {!selectedCandidate && searchQuery.trim().length >= 2 ? (
                <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50/80 p-2 space-y-1">
                  <div className="px-2 py-1 text-[11px] font-semibold text-slate-500">
                    {t.candidatesHeading} {searching ? "…" : ""}
                  </div>
                  {candidates.length === 0 && !searching ? (
                    <p className="px-2 py-1.5 text-xs text-slate-500">{t.noCandidates}</p>
                  ) : (
                    <ul className="space-y-1 max-h-48 overflow-y-auto">
                      {candidates.map((candidate) => (
                        <li key={candidate.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCandidate(candidate);
                              setInviteEmail(candidate.email);
                            }}
                            className="flex w-full min-h-11 items-center justify-between gap-2 rounded-md border border-transparent bg-white px-3 py-2 text-start text-xs hover:border-[var(--admin-primary)] hover:bg-blue-50/50 focus-visible:outline-2 focus-visible:outline-[var(--admin-primary)] cursor-pointer"
                          >
                            <span className="min-w-0">
                              <strong className="block text-[#0A192F] truncate">{candidate.name}</strong>
                              <span className="text-slate-500 truncate block">
                                <bdi dir="ltr">{candidate.email}</bdi>
                              </span>
                            </span>
                            <Check className="h-4 w-4 text-[var(--admin-primary)] shrink-0" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label htmlFor={emailInputId} className="block text-xs font-semibold text-[#0A192F]">
                {t.emailLabel}
              </label>
              <input
                id={emailInputId}
                type="email"
                dir="ltr"
                value={inviteEmail}
                onChange={(e) => {
                  setInviteEmail(e.target.value);
                  if (selectedCandidate && e.target.value !== selectedCandidate.email) {
                    setSelectedCandidate(null);
                  }
                }}
                placeholder={t.emailPlaceholder}
                className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-[13px] text-[#0A192F] focus:border-[var(--admin-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--admin-primary)]"
              />
            </div>
          </div>

          <fieldset className="space-y-2.5">
            <legend className="text-xs font-semibold text-[#0A192F]">{t.rolesLabel}</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {adminStaffRoles.map((role) => {
                const checked = inviteRoles.includes(role);
                const meta = ADMIN_STAFF_ROLE_LABELS[role];
                const label = locale === "ar" ? meta.ar : locale === "en" ? meta.en : meta.fr;
                const desc =
                  locale === "ar"
                    ? meta.descriptionAr
                    : locale === "en"
                      ? meta.descriptionEn
                      : meta.descriptionFr;

                return (
                  <label
                    key={role}
                    className={`flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors ${
                      checked
                        ? "border-[var(--admin-primary)] bg-blue-50/50"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleInviteRole(role)}
                      data-testid={`invite-role-${role}`}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[var(--admin-primary)] focus:ring-[var(--admin-primary)]"
                    />
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-[#0A192F]">{label}</span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-slate-600">{desc}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submittingInvite}
              data-testid="invite-staff-submit"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--admin-primary)] px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--brand-primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-primary)] disabled:opacity-60 cursor-pointer"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span>{submittingInvite ? t.inviting : t.inviteCta}</span>
            </button>
          </div>
        </form>
      </AdminSectionCard>

      {/* Team Members List */}
      <AdminSectionCard
        title={t.membersTitle}
        subtitle={t.membersSubtitle}
        bodyClassName="!p-0"
      >
        <div className="divide-y divide-slate-200">
          {members.map((member) => {
            const isSelf = member.id === currentUserId;
            const isSuperAdmin = member.role === "SUPER_ADMIN";
            const isLastSuperAdmin = isSuperAdmin && superAdminCount <= 1;
            const protectedReason = isSelf
              ? t.selfProtected
              : isLastSuperAdmin
                ? t.lastSuperAdminProtected
                : null;
            const draftRoles = roleDrafts[member.id] ?? member.staffRoles;
            const dirty = !isSuperAdmin && hasRoleDraftChanges(member);
            const busy = busyUserId === member.id;
            const confirmingRemove = confirmRemoveId === member.id;

            return (
              <div
                key={member.id}
                data-testid={`team-member-${member.id}`}
                className="p-4 sm:px-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between"
              >
                {/* Identity */}
                <div className="min-w-0 lg:w-72 shrink-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-[14px] font-semibold text-[#0A192F] truncate">
                      {member.name}
                    </strong>
                    {isSelf ? (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                        {t.youBadge}
                      </span>
                    ) : null}
                    <span
                      className={`rounded px-2 py-0.5 text-[11px] font-semibold border ${
                        isSuperAdmin
                          ? "border-blue-200 bg-blue-50 text-[var(--admin-primary)]"
                          : "border-emerald-200 bg-emerald-50 text-[#14765A]"
                      }`}
                    >
                      {isSuperAdmin ? t.superAdminBadge : t.staffBadge}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500 truncate">
                    <bdi dir="ltr">{member.email}</bdi>
                  </div>
                </div>

                {/* Staff Roles Checkboxes */}
                <div className="flex-1 min-w-0">
                  {isSuperAdmin ? (
                    <p className="text-xs text-slate-600">{t.superAdminNote}</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {adminStaffRoles.map((role) => {
                        const checked = draftRoles.includes(role);
                        const meta = ADMIN_STAFF_ROLE_LABELS[role];
                        const label = locale === "ar" ? meta.ar : locale === "en" ? meta.en : meta.fr;
                        return (
                          <label
                            key={role}
                            className={`inline-flex min-h-11 sm:min-h-9 cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                              checked
                                ? "border-[var(--admin-primary)] bg-blue-50/70 text-[#0A192F]"
                                : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={busy}
                              onChange={() => toggleDraftRole(member.id, role)}
                              data-testid={`member-${member.id}-role-${role}`}
                              className="h-4 w-4 rounded border-slate-300 text-[var(--admin-primary)] focus:ring-[var(--admin-primary)]"
                            />
                            <span>{label}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!isSuperAdmin ? (
                    <button
                      type="button"
                      disabled={!dirty || draftRoles.length === 0 || busy}
                      data-testid={`save-roles-${member.id}`}
                      onClick={() =>
                        void executeUpdate({
                          type: "update",
                          userId: member.id,
                          roles: draftRoles,
                        })
                      }
                      className="inline-flex min-h-11 sm:min-h-9 items-center gap-1.5 rounded-md bg-[#0A192F] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#172D4F] disabled:opacity-40 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{busy ? t.saving : t.saveRoles}</span>
                    </button>
                  ) : null}

                  {protectedReason ? (
                    <span className="text-[11px] font-medium text-slate-500">{protectedReason}</span>
                  ) : confirmingRemove ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        data-testid={`confirm-remove-${member.id}`}
                        onClick={() =>
                          void executeRemove({
                            type: "remove",
                            userId: member.id,
                          })
                        }
                        className="inline-flex min-h-11 sm:min-h-9 items-center gap-1 rounded-md bg-[#B91C1C] px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                      >
                        {t.confirmRemove}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmRemoveId(null)}
                        className="inline-flex min-h-11 sm:min-h-9 items-center rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        {t.cancel}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      data-testid={`remove-member-${member.id}`}
                      onClick={() => setConfirmRemoveId(member.id)}
                      className="inline-flex min-h-11 sm:min-h-9 items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#B91C1C] transition-colors hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.remove}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </AdminSectionCard>

      {/* Role -> Permission Reference Matrix */}
      <AdminSectionCard title={t.referenceTitle} subtitle={t.referenceSubtitle}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {adminStaffRoles.map((role) => {
            const meta = ADMIN_STAFF_ROLE_LABELS[role];
            const perms = ADMIN_STAFF_ROLE_PERMISSIONS[role];
            const title = locale === "ar" ? meta.ar : locale === "en" ? meta.en : meta.fr;
            const desc =
              locale === "ar"
                ? meta.descriptionAr
                : locale === "en"
                  ? meta.descriptionEn
                  : meta.descriptionFr;

            return (
              <div key={role} className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-bold text-[#0A192F]">{title}</h3>
                  <span className="rounded bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">
                    {perms.length} {t.permissionsCount}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{desc}</p>
                <div className="flex flex-wrap gap-1.5 pt-1" dir="ltr">
                  {perms.map((perm) => (
                    <code
                      key={perm}
                      className="rounded bg-white border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-700"
                    >
                      {perm}
                    </code>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </AdminSectionCard>

      <AdminSudoModal
        isOpen={sudoOpen}
        locale={locale}
        actionTitle={t.sudoTitle}
        actionDescription={t.sudoDescription}
        onSuccess={() => {
          setSudoOpen(false);
          const action = pendingAction;
          setPendingAction(null);
          if (!action) return;
          if (action.type === "invite") void executeInvite(action);
          else if (action.type === "update") void executeUpdate(action);
          else if (action.type === "remove") void executeRemove(action);
        }}
        onCancel={() => {
          setSudoOpen(false);
          setPendingAction(null);
        }}
      />
    </div>
  );
}
