"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { Search, MapPin, UserCheck, ShieldCheck, AlertCircle, Clock, CheckCircle2, XCircle, MessageSquare, X } from "lucide-react";
import type { Locale } from "@/types";
import type { SpecialistDirectoryItem } from "@/server/queries/care-relationships";
import { TUNISIA_LOCATIONS } from "@/lib/tunisia/locations";
import { PageHeader } from "@/components/shell/PageHeader";
import { SegmentedFilter } from "@/components/spaces/SegmentedFilter";
import { EmptyState } from "@/components/ui/EmptyState";

type LinkedChild = {
  id: string;
  name: string;
};

type ParentRequestItem = {
  id: string;
  status: string;
  requestMessage: string | null;
  declineReason: string | null;
  endReason: string | null;
  startDate: Date | null;
  endDate: Date | null;
  createdAt: Date;
  conversationId: string | null;
  child: { id: string; firstName: string };
  specialist: { id: string; name: string; specialty: string | null; avatarUrl: string | null };
};

export function ParentSpecialistDirectory({
  locale,
  initialSpecialists,
  linkedChildren,
  existingRequests,
}: {
  locale: Locale;
  initialSpecialists: SpecialistDirectoryItem[];
  linkedChildren: LinkedChild[];
  existingRequests: ParentRequestItem[];
}) {
  const ar = locale === "ar";
  const router = useRouter();

  // Filter state
  const [selectedSpecialty, setSelectedSpecialty] = useState<string>("ALL");
  const [selectedGovernorate, setSelectedGovernorate] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [activeTab, setActiveTab] = useState<"directory" | "requests">("directory");

  // Modal state
  const [selectedSpecialist, setSelectedSpecialist] = useState<SpecialistDirectoryItem | null>(null);
  const [selectedChildId, setSelectedChildId] = useState<string>(linkedChildren[0]?.id ?? "");
  const [requestMessage, setRequestMessage] = useState<string>("");
  const [consentAccepted, setConsentAccepted] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // End relationship modal
  const [endTargetId, setEndTargetId] = useState<string | null>(null);
  const [endReason, setEndReason] = useState<string>("");
  const [ending, setEnding] = useState<boolean>(false);

  // Filter specialists client-side for smooth interaction
  const filteredSpecialists = initialSpecialists.filter((s) => {
    if (selectedSpecialty !== "ALL" && s.specialty !== selectedSpecialty) return false;
    if (selectedGovernorate !== "ALL" && s.governorate !== selectedGovernorate) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchName = s.name.toLowerCase().includes(q);
      const matchCity = s.city ? s.city.toLowerCase().includes(q) : false;
      const matchSpec = s.specialty ? s.specialty.toLowerCase().includes(q) : false;
      if (!matchName && !matchCity && !matchSpec) return false;
    }
    return true;
  });

  const availableSpecialties = Array.from(
    new Set(initialSpecialists.map((s) => s.specialty).filter((s): s is string => Boolean(s))),
  );

  async function handleSendRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSpecialist || !selectedChildId) return;
    if (!consentAccepted) {
      setErrorMessage(
        ar
          ? "الموافقة على مشاركة المعلومات إلزامية للمتابعة."
          : "Le consentement au partage des informations est obligatoire.",
      );
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/care/relationships/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          specialistUserId: selectedSpecialist.userId,
          studentUserId: selectedChildId,
          requestMessage: requestMessage.trim() || null,
          consentAccepted: true,
          consentVersion: "v1.0",
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (data.error === "ALREADY_EXISTS") {
          setErrorMessage(
            ar
              ? "يوجد بالفعل طلب معلق أو متابعة نشطة لهذا الطفل مع هذا الأخصائي."
              : "Une demande en attente ou un suivi actif existe déjà pour cet enfant avec ce spécialiste.",
          );
        } else if (data.error === "FORBIDDEN_STUDENT") {
          setErrorMessage(
            ar
              ? "لا يمكنك تقديم طلب إلا لأبنائك المرتبطين بحسابك."
              : "Vous ne pouvez faire une demande que pour un enfant lié à votre compte.",
          );
        } else if (data.error === "VERIFIED_FAMILY_LINK_REQUIRED") {
          setErrorMessage(
            ar
              ? "مطلوب ربط عائلي موثق لبدء متابعة مختص جديدة لهذا الطفل."
              : "Un lien familial vérifié est requis pour ouvrir un nouveau suivi spécialisé pour cet enfant.",
          );
        } else {
          setErrorMessage(
            ar
              ? "تعذر إرسال الطلب. يرجى المحاولة مرة أخرى."
              : "Impossible d'envoyer la demande. Veuillez réessayer.",
          );
        }
        return;
      }

      setSuccessMessage(
        ar
          ? "تم إرسال طلب المتابعة بنجاح للأخصائي."
          : "Votre demande de suivi a été envoyée avec succès au spécialiste.",
      );
      setTimeout(() => {
        setSelectedSpecialist(null);
        setRequestMessage("");
        setConsentAccepted(false);
        setSuccessMessage(null);
        setActiveTab("requests");
        router.refresh();
      }, 1200);
    } catch {
      setErrorMessage(
        ar ? "Erreur réseau. يرجى المحاولة لاحقاً." : "Erreur de connexion. Veuillez réessayer.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEndRelationship(e: React.FormEvent) {
    e.preventDefault();
    if (!endTargetId) return;

    setEnding(true);
    try {
      const res = await fetch(`/api/care/relationships/${endTargetId}/end`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endReason: endReason.trim() || null }),
      });

      if (res.ok) {
        setEndTargetId(null);
        setEndReason("");
        router.refresh();
      }
    } finally {
      setEnding(false);
    }
  }

  return (
    <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
      <PageHeader
        eyebrow={ar ? "فريق الرعاية والمتابعة" : "Équipe d'accompagnement"}
        title={ar ? "المختصون والمهنيون" : "Spécialistes & Professionnels"}
        description={
          ar
            ? "ابحث عن أخصائي معتمد وقدم طلب متابعة لطفلك في إطار آمن وموثوق."
            : "Trouvez un spécialiste vérifié et initiez une prise en charge pour votre enfant en toute sécurité."
        }
      />

      <SegmentedFilter
        items={[
          {
            key: "directory",
            label: ar ? "دليل المختصين" : "Annuaire",
            count: filteredSpecialists.length,
          },
          {
            key: "requests",
            label: ar ? "طلبات المتابعة" : "Mes demandes",
            count: existingRequests.length,
          },
        ]}
        activeKey={activeTab}
        onSelect={(key) => setActiveTab(key === "requests" ? "requests" : "directory")}
        ariaLabel={ar ? "التنقل في المختصين" : "Navigation spécialistes"}
        mobileMode="scroll"
      />

      {activeTab === "directory" ? (
        <>
          {/* Filters Bar */}
          <div className="rounded-[12px] border border-[#DFE5EE] bg-white p-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 start-3.5 flex items-center text-[#68758A]">
                  <Search size={16} aria-hidden="true" />
                </span>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label={ar ? "البحث بالاسم أو المدينة" : "Recherche par nom ou ville"}
                  placeholder={ar ? "البحث بالاسم أو المدينة..." : "Recherche par nom, ville..."}
                  className="w-full min-h-[44px] rounded-[8px] border border-[#DFE5EE] bg-[#F6F8FB] py-2 ps-10 pe-3 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2559D6]/15"
                />
              </div>

              <div>
                <select
                  value={selectedSpecialty}
                  onChange={(e) => setSelectedSpecialty(e.target.value)}
                  aria-label={ar ? "التخصص" : "Spécialité"}
                  className="w-full min-h-[44px] rounded-[8px] border border-[#DFE5EE] bg-[#F6F8FB] px-3 py-2 text-sm text-[#0B172A] focus:border-[#2559D6] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2559D6]/15"
                >
                  <option value="ALL">{ar ? "كل التخصصات" : "Toutes les spécialités"}</option>
                  {availableSpecialties.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <select
                  value={selectedGovernorate}
                  onChange={(e) => setSelectedGovernorate(e.target.value)}
                  aria-label={ar ? "الولاية" : "Gouvernorat"}
                  className="w-full min-h-[44px] rounded-[8px] border border-[#DFE5EE] bg-[#F6F8FB] px-3 py-2 text-sm text-[#0B172A] focus:border-[#2559D6] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2559D6]/15"
                >
                  <option value="ALL">{ar ? "كل الولايات" : "Tous les gouvernorats"}</option>
                  {TUNISIA_LOCATIONS.map((g) => (
                    <option key={g.code} value={g.nameFr}>
                      {ar ? g.nameAr : g.nameFr}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Specialists Grid */}
          {filteredSpecialists.length === 0 ? (
            <EmptyState
              locale={locale}
              icon={UserCheck}
              title={ar ? "لا يوجد أخصائي يطابق معايير البحث" : "Aucun spécialiste ne correspond à vos critères"}
              description={ar ? "جرب تعديل خيارات التصفية." : "Essayez de modifier vos filtres de recherche."}
              action={{
                label: ar ? "إعادة ضبط الفلاتر" : "Réinitialiser les filtres",
                onClick: () => {
                  setSearchQuery("");
                  setSelectedSpecialty("ALL");
                  setSelectedGovernorate("ALL");
                },
              }}
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {filteredSpecialists.map((s) => (
                <div
                  key={s.userId}
                  className="flex flex-col justify-between rounded-[12px] border border-[#DFE5EE] bg-white p-5 transition-colors hover:border-[#2559D6]/40"
                >
                  <div>
                    <div className="flex items-start gap-4">
                      {s.image ? (
                        <Image
                          src={s.image}
                          alt={s.name}
                          width={56}
                          height={56}
                          className="h-14 w-14 rounded-full object-cover border border-[#DFE5EE]"
                        />
                      ) : (
                        <div className="flex h-14 w-14 flex-none items-center justify-center rounded-full bg-[#EEF4FF] text-lg font-bold text-[#2559D6]">
                          {s.name.charAt(0).toUpperCase()}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h3 className="truncate font-semibold text-[#0B172A]">{s.name}</h3>
                          <span
                            title={ar ? "حساب معتمد" : "Profil vérifié"}
                            className="text-[#2559D6]"
                          >
                            <ShieldCheck size={16} aria-hidden="true" />
                          </span>
                        </div>
                        {s.specialty && (
                          <span className="inline-block mt-1 rounded-full bg-[#EEF4FF] px-2.5 py-0.5 text-xs font-semibold text-[#2559D6]">
                            {s.specialty}
                          </span>
                        )}
                        {(s.governorate || s.city) && (
                          <p className="mt-1.5 flex items-center gap-1 text-xs text-[#68758A]">
                            <MapPin size={13} className="flex-none" aria-hidden="true" />
                            <span>
                              {s.city ? `${s.city}, ` : ""}
                              {s.governorate}
                            </span>
                          </p>
                        )}
                      </div>
                    </div>

                    {s.qualification && (
                      <p className="mt-3 text-xs text-[#68758A] line-clamp-1">
                        <strong className="font-semibold text-[#0B172A]">
                          {ar ? "المؤهل:" : "Qualification :"}
                        </strong>{" "}
                        {s.qualification}
                      </p>
                    )}

                    {(s.bioFr || s.bioAr) && (
                      <p className="mt-2 text-xs text-[#68758A] line-clamp-3 leading-relaxed">
                        {ar && s.bioAr ? s.bioAr : s.bioFr || s.bioAr}
                      </p>
                    )}

                    {s.consultationModes && s.consultationModes.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {s.consultationModes.map((m) => (
                          <span
                            key={m}
                            className="rounded-md bg-[#F6F8FB] px-2 py-0.5 text-[11px] font-medium text-[#475569]"
                          >
                            {m === "IN_PERSON"
                              ? ar
                                ? "حضوري"
                                : "En cabinet"
                              : ar
                              ? "عن بعد"
                              : "En ligne"}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-5 pt-3 border-t border-[#DFE5EE]">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSpecialist(s);
                        setErrorMessage(null);
                      }}
                      className="min-h-[44px] w-full rounded-[8px] bg-[#2559D6] px-4 py-2.5 text-center text-sm font-semibold text-white transition-all duration-150 hover:bg-[#1745B8] active:scale-[0.97]"
                    >
                      {ar ? "طلب متابعة" : "Demander un suivi"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        /* Requests Tab */
        <div className="space-y-4">
          {existingRequests.length === 0 ? (
            <EmptyState
              locale={locale}
              icon={Clock}
              title={ar ? "لا توجد طلبات متابعة حتى الآن" : "Aucune demande de suivi pour le moment"}
              description={
                ar
                  ? "اختر أخصائياً من الدليل لطلب المتابعة."
                  : "Consultez l'annuaire pour faire une première demande de prise en charge."
              }
              action={{
                label: ar ? "عرض دليل المختصين" : "Consulter l'annuaire",
                onClick: () => setActiveTab("directory"),
              }}
            />
          ) : (
            <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white shadow-xs overflow-hidden">
              {existingRequests.map((req) => {
                const statusBadge =
                  req.status === "ACTIVE" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 size={13} />
                      {ar ? "نشط" : "Actif"}
                    </span>
                  ) : req.status === "PENDING" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
                      <Clock size={13} />
                      {ar ? "قيد الانتظار" : "En attente"}
                    </span>
                  ) : req.status === "DECLINED" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
                      <XCircle size={13} />
                      {ar ? "مرفوض" : "Décliné"}
                    </span>
                  ) : req.status === "CANCELLED" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-semibold text-zinc-600">
                      {ar ? "ملغى" : "Annulé"}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-semibold text-zinc-600">
                      {ar ? "منتهي" : "Terminé"}
                    </span>
                  );

                return (
                  <div key={req.id} className="p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <strong className="text-sm font-semibold text-[#0F172A]">
                          {req.specialist.name}
                        </strong>
                        {req.specialist.specialty && (
                          <span className="text-xs text-[var(--brand-primary)]">({req.specialist.specialty})</span>
                        )}
                        {statusBadge}
                      </div>

                      <p className="mt-1 text-xs text-[#64748B]">
                        {ar ? "الطفل:" : "Enfant:"} <strong className="text-[#0F172A]">{req.child.firstName}</strong> •{" "}
                        {ar ? "أُرسل في:" : "Demandé le:"}{" "}
                        {new Date(req.createdAt).toLocaleDateString(ar ? "ar-TN" : "fr-TN", {
                          dateStyle: "medium",
                        })}
                      </p>

                      {req.requestMessage && (
                        <p className="mt-2 text-xs italic text-[#64748B] bg-[#F8FAFC] p-2.5 rounded-lg border border-[#E2E8F0]">
                          &ldquo;{req.requestMessage}&rdquo;
                        </p>
                      )}

                      {req.status === "DECLINED" && req.declineReason && (
                        <p className="mt-2 text-xs text-rose-700 bg-rose-50 p-2.5 rounded-lg">
                          <strong className="font-semibold">{ar ? "سبب الاعتذار:" : "Motif:"}</strong>{" "}
                          {req.declineReason}
                        </p>
                      )}

                      {req.status === "ENDED" && req.endReason && (
                        <p className="mt-2 text-xs text-zinc-600 bg-zinc-50 p-2.5 rounded-lg">
                          <strong className="font-semibold">{ar ? "سبب الإنهاء:" : "Motif de fin:"}</strong>{" "}
                          {req.endReason}
                        </p>
                      )}
                    </div>

                    {req.status === "ACTIVE" && (
                      <div className="flex-none flex items-center gap-2 pt-2 sm:pt-0">
                        <Link
                          href={`/${locale}/parent/messages${req.conversationId ? `/${req.conversationId}` : ""}`}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--brand-primary)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--brand-primary-hover)] transition shadow-xs"
                        >
                          <MessageSquare size={13} />
                          <span>{ar ? "الرسائل" : "Messagerie"}</span>
                        </Link>
                        <button
                          type="button"
                          onClick={() => setEndTargetId(req.id)}
                          className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          {ar ? "إنهاء المتابعة" : "Clôturer le suivi"}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Request Modal */}
      {selectedSpecialist && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <h3 className="text-lg font-semibold text-[#0F172A]">
                  {ar ? "طلب متابعة جديد" : "Demande de suivi"}
                </h3>
                <p className="text-xs text-[#64748B]">
                  {ar ? "الأخصائي:" : "Spécialiste:"} <strong>{selectedSpecialist.name}</strong>
                  {selectedSpecialist.specialty ? ` (${selectedSpecialist.specialty})` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSpecialist(null)}
                className="text-[#64748B] hover:text-[#0F172A] p-1 rounded-md transition-colors flex items-center justify-center"
                aria-label={ar ? "إغلاق" : "Fermer"}
              >
                <X size={18} />
              </button>
            </div>

            {errorMessage && (
              <div className="rounded-xl bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2">
                <AlertCircle size={16} className="flex-none mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            {successMessage && (
              <div className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800 flex items-start gap-2">
                <CheckCircle2 size={16} className="flex-none mt-0.5" />
                <span>{successMessage}</span>
              </div>
            )}

            <form onSubmit={handleSendRequest} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  {ar ? "الطفل المعني بالطلب *" : "Enfant concerné *"}
                </label>
                {linkedChildren.length === 0 ? (
                  <p className="text-xs text-rose-600">
                    {ar
                      ? "ليس لديك أطفال مسجلون في حسابك. يرجى إضافة طفلك أولاً."
                      : "Aucun enfant n'est lié à votre compte. Veuillez d'abord ajouter votre enfant."}
                  </p>
                ) : (
                  <select
                    value={selectedChildId}
                    onChange={(e) => setSelectedChildId(e.target.value)}
                    required
                    className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm text-[#0F172A] focus:border-[var(--brand-primary)] focus:bg-white focus:outline-hidden"
                  >
                    {linkedChildren.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-[#0F172A]">
                    {ar ? "رسالة للأخصائي (اختياري)" : "Message au spécialiste (optionnel)"}
                  </label>
                  <span className="text-[11px] text-[#94A3B8]">{requestMessage.length}/1000</span>
                </div>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={requestMessage}
                  onChange={(e) => setRequestMessage(e.target.value)}
                  placeholder={
                    ar
                      ? "وضح باختصار سبب الطلب وتطلعاتكم دون تفاصيل طبية دقيقة..."
                      : "Expliquez brièvement le contexte et vos attentes (sans détails cliniques confidentiels)..."
                  }
                  className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[var(--brand-primary)] focus:bg-white focus:outline-hidden"
                />
              </div>

              {/* Mandatory Consent Box */}
              <div className="rounded-lg border border-[#BFDBFE] bg-[#F0F6FF]/60 p-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={consentAccepted}
                    onChange={(e) => setConsentAccepted(e.target.checked)}
                    required
                    className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] text-[var(--brand-primary)] focus:ring-[var(--brand-primary)]"
                  />
                  <span className="text-xs leading-relaxed text-[#1E3A8A]">
                    {ar
                      ? "أصرح للأخصائي المحدد بالاطلاع على المعلومات المتعلقة بالمتابعة التربوية والتعليمية لطفلي على منصة عني، في إطار المتابعة ووفقاً لسياسة الخصوصية وحماية البيانات."
                      : "J'autorise le spécialiste sélectionné à accéder aux informations relatives au suivi pédagogique de mon enfant sur la plateforme ANEI, conformément à la politique de confidentialité."}
                  </span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setSelectedSpecialist(null)}
                  disabled={submitting}
                  className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-semibold text-[#64748B] hover:bg-[#F8FAFC]"
                >
                  {ar ? "إلغاء" : "Annuler"}
                </button>
                <button
                  type="submit"
                  disabled={submitting || linkedChildren.length === 0 || !consentAccepted}
                  className="rounded-lg bg-[var(--brand-primary)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--brand-primary-hover)] shadow-xs disabled:opacity-50"
                >
                  {submitting
                    ? ar
                      ? "جارٍ الإرسال..."
                      : "Envoi..."
                    : ar
                    ? "تأكيد الطلب"
                    : "Confirmer la demande"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* End Relationship Modal */}
      {endTargetId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-lg font-semibold text-[#0F172A]">
              {ar ? "إنهاء المتابعة مع الأخصائي" : "Clôturer le suivi"}
            </h3>
            <p className="text-xs text-[#64748B]">
              {ar
                ? "هل أنت متأكد من رغبتك في إنهاء هذه المتابعة؟ سيتم تجميد المحادثة وجعلها للقراءة فقط."
                : "Êtes-vous sûr de vouloir mettre fin à ce suivi ? La messagerie associée sera conservée en lecture seule."}
            </p>

            <form onSubmit={handleEndRelationship} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  {ar ? "سبب الإنهاء (اختياري)" : "Motif de fin (optionnel)"}
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={endReason}
                  onChange={(e) => setEndReason(e.target.value)}
                  placeholder={ar ? "سبب إنهاء المتابعة..." : "Précisez la raison de la clôture..."}
                  className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm text-[#0F172A] focus:border-[var(--brand-primary)] focus:bg-white focus:outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setEndTargetId(null)}
                  disabled={ending}
                  className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-semibold text-[#64748B] hover:bg-[#F8FAFC]"
                >
                  {ar ? "إلغاء" : "Annuler"}
                </button>
                <button
                  type="submit"
                  disabled={ending}
                  className="rounded-lg bg-rose-700 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                >
                  {ending ? (ar ? "جارٍ الإنهاء..." : "Clôture...") : ar ? "تأكيد الإنهاء" : "Confirmer la fin"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
