"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Globe,
  Lock,
  Plus,
  QrCode,
  Sparkles,
  X,
} from "lucide-react";
import type { Locale } from "@/types";
import { formatDate } from "@/lib/i18n";
import { buildQrVectorData } from "@/lib/qr-core";
import { QrCodeSvg } from "@/components/ui/QrCodeSvg";
import { PublicCvDocument } from "@/components/public-cv/PublicCvDocument";
import { PageHeader } from "@/components/shell/PageHeader";
import {
  buildPublicCvProjection,
  type PublicCvProjection,
} from "@/modules/public-cv/domain/projection";
import {
  PUBLIC_CV_ABOUT_MAX,
  PUBLIC_CV_HEADLINE_MAX,
  PUBLIC_CV_SKILL_MAX,
  PUBLIC_CV_SKILLS_MAX,
  suggestSlugFromInput,
  validatePublicCvSlug,
} from "@/modules/public-cv/domain/validation";
import type { PublicCvOwnerSettings } from "@/server/public-cv/service";
import type { PublicCvPersonaHint } from "@/components/public-cv/PublicCvSettingsView";

const CV_PLACEHOLDERS: Record<
  PublicCvPersonaHint,
  { headlineFr: string; headlineAr: string; aboutFr: string; aboutAr: string }
> = {
  STUDENT: {
    headlineFr: "Spécialiste ou praticien en éducation inclusive",
    headlineAr: "مختص أو ممارس في التربية الدامجة",
    aboutFr: "Décrivez votre parcours d’apprentissage, votre approche inclusive et vos domaines d’intérêt.",
    aboutAr: "عرّف بمسارك التكويني ونهجك في التربية الدامجة ومجالات اهتمامك.",
  },
  AVS: {
    headlineFr: "Accompagnante de vie scolaire (AVS)",
    headlineAr: "مرافقة حياة مدرسية مختصة في الدمج",
    aboutFr: "Présentez votre expérience d’accompagnement en milieu scolaire, vos adaptations et votre approche.",
    aboutAr: "عرّف بخبرتك في المرافقة المدرسية والتكييفات التربوية ومنهج عملك مع التلاميذ.",
  },
  SPECIALIST: {
    headlineFr: "Orthophoniste / Psychologue clinicien — éducation inclusive",
    headlineAr: "أخصائي تقويم نطق / نفساني مختص في التربية الدامجة",
    aboutFr: "Présentez votre spécialité clinique, vos bilans, votre approche thérapeutique et les publics accompagnés.",
    aboutAr: "قدّم اختصاصك العيادي وتقييماتك ومنهجك العلاجي والفئات التي تواكبها.",
  },
};

type SlugCheckState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "available" }
  | { status: "invalid"; reason: string }
  | { status: "taken" };

function slugReasonMessage(reason: string, ar: boolean): string {
  switch (reason) {
    case "EMPTY":
      return ar ? "أدخل معرف رابط صالحاً." : "Saisissez un identifiant d’URL.";
    case "TOO_SHORT":
      return ar ? "يجب أن يتكون الرابط من 3 أحرف على الأقل." : "Minimum 3 caractères requis.";
    case "TOO_LONG":
      return ar ? "الحد الأقصى للرابط 40 حرفاً." : "Maximum 40 caractères autorisés.";
    case "RESERVED":
      return ar ? "هذا الرابط محجوز للنظام، اختر رابطاً آخر." : "Ce mot est réservé par la plateforme.";
    case "INVALID_CHARS":
      return ar
        ? "استخدم أحرفاً إنجليزية صغيرة وأرقاماً وشرطة (-) فقط."
        : "Utilisez uniquement des lettres minuscules (a-z), chiffres et tirets (-).";
    default:
      return ar ? "معرف الرابط غير صالح." : "Identifiant invalide.";
  }
}

export function PublicCvSettingsClient({
  locale,
  initialSettings,
  appUrl,
  readOnly,
  persona = "STUDENT",
}: {
  locale: Locale;
  initialSettings: PublicCvOwnerSettings;
  appUrl: string;
  readOnly: boolean;
  persona?: PublicCvPersonaHint;
}) {
  const ar = locale === "ar";
  const placeholders = CV_PLACEHOLDERS[persona];
  const [enabled, setEnabled] = useState(initialSettings.cv.enabled);
  const [indexingEnabled, setIndexingEnabled] = useState(initialSettings.cv.indexingEnabled);
  const [slug, setSlug] = useState(initialSettings.cv.slug);
  const [savedSlug, setSavedSlug] = useState(initialSettings.cv.slug);
  const [savedEnabled, setSavedEnabled] = useState(initialSettings.cv.enabled);
  const [headlineFr, setHeadlineFr] = useState(initialSettings.cv.headlineFr);
  const [headlineAr, setHeadlineAr] = useState(initialSettings.cv.headlineAr);
  const [aboutFr, setAboutFr] = useState(initialSettings.cv.aboutFr);
  const [aboutAr, setAboutAr] = useState(initialSettings.cv.aboutAr);
  const [skills, setSkills] = useState<string[]>(initialSettings.cv.skills);
  const [skillDraft, setSkillDraft] = useState("");
  const [showCertificates, setShowCertificates] = useState(initialSettings.cv.showCertificates);
  const [showTracks, setShowTracks] = useState(initialSettings.cv.showTracks);
  const [showLevel, setShowLevel] = useState(initialSettings.cv.showLevel);
  const [selectedCertificateIds, setSelectedCertificateIds] = useState<string[]>(
    initialSettings.cv.selectedCertificateIds,
  );
  const [previewLocale, setPreviewLocale] = useState<Locale>(locale);
  const [remoteSlugCheck, setRemoteSlugCheck] = useState<{ slug: string; state: SlugCheckState } | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const normalizedSlug = slug.trim().toLowerCase();
  const slugHasUnsavedChange = normalizedSlug !== savedSlug;
  const publicUrl = normalizedSlug ? `${appUrl}/${locale}/cv/${normalizedSlug}` : "";

  const localSlugValidation = useMemo(() => {
    if (!normalizedSlug) return null;
    return validatePublicCvSlug(normalizedSlug);
  }, [normalizedSlug]);

  const slugCheck: SlugCheckState = useMemo(() => {
    if (!normalizedSlug || !localSlugValidation) return { status: "idle" };
    if (!localSlugValidation.ok) return { status: "invalid", reason: localSlugValidation.reason };
    if (savedSlug && normalizedSlug === savedSlug) return { status: "available" };
    if (remoteSlugCheck && remoteSlugCheck.slug === normalizedSlug) return remoteSlugCheck.state;
    return { status: "checking" };
  }, [normalizedSlug, localSlugValidation, savedSlug, remoteSlugCheck]);

  useEffect(() => {
    if (!normalizedSlug || !localSlugValidation?.ok || (savedSlug && normalizedSlug === savedSlug)) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/account/public-cv/slug-check?slug=${encodeURIComponent(normalizedSlug)}`,
          { method: "GET" },
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          valid: boolean;
          available: boolean;
          reason?: string;
        };
        if (cancelled) return;
        if (!data.valid) {
          setRemoteSlugCheck({
            slug: normalizedSlug,
            state: { status: "invalid", reason: data.reason ?? "INVALID_CHARS" },
          });
        } else if (!data.available) {
          setRemoteSlugCheck({ slug: normalizedSlug, state: { status: "taken" } });
        } else {
          setRemoteSlugCheck({ slug: normalizedSlug, state: { status: "available" } });
        }
      } catch {
        if (!cancelled) setRemoteSlugCheck({ slug: normalizedSlug, state: { status: "idle" } });
      }
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [normalizedSlug, localSlugValidation, savedSlug]);

  const previewProjection: PublicCvProjection = useMemo(() => {
    const built = buildPublicCvProjection({
      cv: {
        slug: normalizedSlug || "mon-profil",
        enabled: true,
        indexingEnabled,
        headlineFr,
        headlineAr,
        aboutFr,
        aboutAr,
        skills,
        showCertificates,
        showTracks,
        showLevel,
        selectedCertificateIds,
        updatedAt: new Date(),
      },
      holder: {
        name: initialSettings.displayName,
        photoUrl: initialSettings.photoUrl,
      },
      ownedCertificates: initialSettings.availableCertificates.map((c) => ({
        ...c,
        revokedAt: null,
      })),
      completedTracks: initialSettings.completedTracks,
      practitionerStatus: initialSettings.practitionerStatus,
    });
    return (
      built ?? {
        slug: "mon-profil",
        indexingEnabled,
        displayName: initialSettings.displayName,
        photoUrl: initialSettings.photoUrl,
        headlineFr,
        headlineAr,
        aboutFr,
        aboutAr,
        skills,
        showCertificates,
        showTracks,
        showLevel,
        certificates: [],
        completedTracks: [],
        practitionerBadge: null,
        updatedAt: new Date(),
      }
    );
  }, [
    aboutAr,
    aboutFr,
    headlineAr,
    headlineFr,
    indexingEnabled,
    initialSettings,
    normalizedSlug,
    selectedCertificateIds,
    showCertificates,
    showLevel,
    showTracks,
    skills,
  ]);

  const qrVector = useMemo(() => {
    if (!publicUrl) return null;
    try {
      return buildQrVectorData(publicUrl, 4);
    } catch {
      return null;
    }
  }, [publicUrl]);

  function addSkill() {
    if (readOnly) return;
    const cleaned = skillDraft.trim();
    if (!cleaned) return;
    if (cleaned.length > PUBLIC_CV_SKILL_MAX) {
      setFeedback({
        type: "error",
        message: ar
          ? `يجب ألا تتجاوز المهارة ${PUBLIC_CV_SKILL_MAX} حرفاً.`
          : `Une compétence ne peut pas dépasser ${PUBLIC_CV_SKILL_MAX} caractères.`,
      });
      return;
    }
    if (skills.length >= PUBLIC_CV_SKILLS_MAX) {
      setFeedback({
        type: "error",
        message: ar
          ? `الحد الأقصى هو ${PUBLIC_CV_SKILLS_MAX} مهارة.`
          : `Maximum ${PUBLIC_CV_SKILLS_MAX} compétences autorisées.`,
      });
      return;
    }
    if (skills.some((s) => s.toLowerCase() === cleaned.toLowerCase())) {
      setSkillDraft("");
      return;
    }
    setSkills((prev) => [...prev, cleaned]);
    setSkillDraft("");
    setFeedback(null);
  }

  function removeSkill(target: string) {
    if (readOnly) return;
    setSkills((prev) => prev.filter((item) => item !== target));
  }

  function toggleCertificate(certId: string) {
    if (readOnly) return;
    setSelectedCertificateIds((prev) =>
      prev.includes(certId) ? prev.filter((id) => id !== certId) : [...prev, certId],
    );
  }

  async function handleCopyLink() {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setFeedback({
        type: "error",
        message: ar ? "تعذر نسخ الرابط تلقائياً." : "Impossible de copier le lien automatiquement.",
      });
    }
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (readOnly || saving) return;
    setFeedback(null);

    if (enabled && !normalizedSlug) {
      setFeedback({
        type: "error",
        message: ar
          ? "يرجى اختيار رابط صفحتك قبل تفعيل السيرة العامة."
          : "Choisissez l’adresse de votre page avant d’activer votre CV public.",
      });
      return;
    }

    if (normalizedSlug) {
      const check = validatePublicCvSlug(normalizedSlug);
      if (!check.ok) {
        setFeedback({ type: "error", message: slugReasonMessage(check.reason, ar) });
        return;
      }
    }

    setSaving(true);
    try {
      const res = await fetch("/api/account/public-cv", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          indexingEnabled,
          slug: normalizedSlug || null,
          headlineFr,
          headlineAr,
          aboutFr,
          aboutAr,
          skills,
          showCertificates,
          showTracks,
          showLevel,
          selectedCertificateIds,
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        slug?: string | null;
        enabled?: boolean;
      };

      if (!res.ok) {
        if (body.error === "SLUG_TAKEN") {
          setRemoteSlugCheck({ slug: normalizedSlug, state: { status: "taken" } });
          setFeedback({
            type: "error",
            message: ar
              ? "هذا الرابط مستخدم بالفعل، يرجى اختيار رابط آخر."
              : "Cet identifiant d’URL est déjà utilisé. Choisissez-en un autre.",
          });
        } else if (body.error === "PREVIEW_READ_ONLY") {
          setFeedback({
            type: "error",
            message: ar
              ? "وضع المعاينة للقراءة فقط — لا يمكن حفظ التعديلات."
              : "Mode prévisualisation (lecture seule) — modification bloquée.",
          });
        } else {
          setFeedback({
            type: "error",
            message: ar
              ? "تعذر حفظ الإعدادات. تحقق من الحقول المدخلة."
              : "Impossible d’enregistrer les paramètres. Vérifiez vos champs.",
          });
        }
        return;
      }

      setSavedSlug(body.slug ?? normalizedSlug);
      setSavedEnabled(Boolean(body.enabled ?? enabled));
      setFeedback({
        type: "success",
        message: ar ? "تم حفظ إعدادات سيرتك العامة بنجاح." : "Votre CV public a été enregistré.",
      });
    } catch {
      setFeedback({
        type: "error",
        message: ar ? "حدث خطأ في الاتصال بالخادم." : "Erreur réseau lors de l’enregistrement.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
      <PageHeader
        eyebrow={ar ? "الهوية المهنية والشهادات" : "Visibilité & Crédibilité"}
        title={ar ? "سيرتي العامة" : "Mon CV public"}
        description={
          ar
            ? "شارك شهاداتك المعتمدة ومساراتك ومهاراتك عبر رابط مهني خاص تتحكم فيه بالكامل."
            : "Partagez vos certificats vérifiables, parcours et compétences sur une page publique que vous contrôlez."
        }
        badge={
          <span
            className={
              savedEnabled
                ? "inline-flex items-center gap-1.5 rounded-full border border-[#14765A]/30 bg-[#EAF6F1] px-3 py-1 text-xs font-semibold text-[#14765A]"
                : "inline-flex items-center gap-1.5 rounded-full border border-[#C9D2DF] bg-[#F1F4F8] px-3 py-1 text-xs font-semibold text-[#2D3A4F]"
            }
          >
            {savedEnabled ? <Globe size={14} aria-hidden="true" /> : <Lock size={14} aria-hidden="true" />}
            <span>
              {savedEnabled
                ? ar ? "منشورة للعموم" : "En ligne"
                : ar ? "صفحة غير منشورة" : "Page non publique"}
            </span>
          </span>
        }
      />

      {readOnly ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p>
            {ar
              ? "أنت تتصفح حساب معاينة للقراءة فقط. التعديل والحفظ معطلان."
              : "Vous consultez un compte de prévisualisation en lecture seule. Les modifications sont désactivées."}
          </p>
        </div>
      ) : null}

      {feedback ? (
        <div
          role="status"
          aria-live="polite"
          className={
            feedback.type === "success"
              ? "flex items-center gap-2.5 rounded-xl border border-[#14765A]/30 bg-[#EAF6F1] px-4 py-3 text-sm font-semibold text-[#14765A]"
              : "flex items-center gap-2.5 rounded-xl border border-[#B91C1C]/30 bg-red-50 px-4 py-3 text-sm font-semibold text-[#B91C1C]"
          }
        >
          {feedback.type === "success" ? (
            <Check size={18} aria-hidden="true" />
          ) : (
            <AlertCircle size={18} aria-hidden="true" />
          )}
          <span>{feedback.message}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 xl:items-start">
        {/* Form Column */}
        <form onSubmit={handleSave} className="space-y-6 xl:col-span-7">
          {/* 1. Visibility & Indexing */}
          <section className="rounded-xl border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-5">
            <h2 className="text-base font-bold text-[#0B172A]">
              {ar ? "النشر والفهرسة" : "Activation & Référencement"}
            </h2>

            <label className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] p-4">
              <div className="space-y-1">
                <span className="block text-sm font-semibold text-[#0B172A]">
                  {ar ? "تفعيل سيرتي العامة" : "Activer mon CV public"}
                </span>
                <span className="block text-xs leading-relaxed text-[#68758A]">
                  {ar
                    ? "عند التعطيل، لا تكون صفحتك متاحة للعموم ولا تظهر في نتائج البحث."
                    : "Lorsque cette option est désactivée, votre page n’est pas accessible au public."}
                </span>
              </div>
              <input
                type="checkbox"
                checked={enabled}
                disabled={readOnly}
                onChange={(e) => setEnabled(e.target.checked)}
                className="mt-1 h-5 w-5 shrink-0 rounded border-[#C9D2DF] accent-[var(--brand-primary)]"
              />
            </label>

            <label className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-[#DFE5EE] bg-white p-4">
              <div className="space-y-1">
                <span className="block text-sm font-semibold text-[#0B172A]">
                  {ar ? "السماح لمحركات البحث بفهرسة الصفحة" : "Autoriser l’indexation Google / moteurs de recherche"}
                </span>
                <span className="block text-xs leading-relaxed text-[#68758A]">
                  {ar
                    ? "افتراضياً لا تظهر صفحتك في نتائج البحث إلا عند تفعيل هذا الخيار."
                    : "Par défaut, votre page n’apparaît pas dans les résultats de recherche tant que cette option est désactivée."}
                </span>
              </div>
              <input
                type="checkbox"
                checked={indexingEnabled}
                disabled={readOnly}
                onChange={(e) => setIndexingEnabled(e.target.checked)}
                className="mt-1 h-5 w-5 shrink-0 rounded border-[#C9D2DF] accent-[var(--brand-primary)]"
              />
            </label>
          </section>

          {/* 2. Page address */}
          <section className="rounded-xl border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#0B172A]">
                  {ar ? "عنوان صفحتك" : "Adresse de votre page"}
                </h2>
                <p className="mt-0.5 text-xs text-[#68758A]">
                  {ar
                    ? "من 3 إلى 40 حرفاً: أحرف لاتينية صغيرة وأرقام وشرطة (-)."
                    : "3 à 40 caractères : lettres minuscules, chiffres et tirets (-)."}
                </p>
              </div>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => setSlug(suggestSlugFromInput(initialSettings.displayName))}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#C9D2DF] bg-[#F6F8FB] px-3 text-xs font-semibold text-[#0B172A] hover:bg-[#F1F4F8] disabled:opacity-50"
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>{ar ? "اقتراح تلقائي" : "Suggérer"}</span>
              </button>
            </div>

            <div>
              <label htmlFor="public-cv-slug" className="block text-xs font-semibold text-[#2D3A4F]">
                {ar ? "رابط صفحتك" : "Identifiant d’URL"}
              </label>
              <div
                dir="ltr"
                className="mt-1.5 flex min-h-[44px] items-center overflow-hidden rounded-lg border border-[#C9D2DF] bg-white focus-within:border-[var(--brand-primary)] focus-within:ring-2 focus-within:ring-[var(--brand-primary)]/20"
              >
                <span className="shrink-0 border-e border-[#DFE5EE] bg-[#F6F8FB] px-3 py-2.5 text-xs font-mono text-[#68758A]">
                  /{locale}/cv/
                </span>
                <input
                  id="public-cv-slug"
                  type="text"
                  value={slug}
                  disabled={readOnly}
                  maxLength={40}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="amira-ben-ali"
                  onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
                  className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm font-mono text-[#0B172A] focus:outline-none disabled:opacity-60"
                />
              </div>

              <div className="mt-2 min-h-[20px] text-xs" aria-live="polite">
                {slugCheck.status === "checking" ? (
                  <span className="text-[#68758A]">
                    {ar ? "جاري التحقق من التوفر..." : "Vérification de disponibilité…"}
                  </span>
                ) : slugCheck.status === "available" ? (
                  <span className="font-semibold text-[#14765A]">
                    {ar ? "هذا الرابط متاح." : "Identifiant disponible."}
                  </span>
                ) : slugCheck.status === "taken" ? (
                  <span className="font-semibold text-[#B91C1C]">
                    {ar ? "هذا الرابط مستخدم بالفعل." : "Cet identifiant est déjà pris."}
                  </span>
                ) : slugCheck.status === "invalid" ? (
                  <span className="font-semibold text-[#B91C1C]">
                    {slugReasonMessage(slugCheck.reason, ar)}
                  </span>
                ) : null}
              </div>

              {savedSlug && slugHasUnsavedChange && normalizedSlug ? (
                <p className="mt-1 text-xs text-[#68758A]">
                  {ar
                    ? `سيبقى الرابط السابق (/${locale}/cv/${savedSlug}) محوّلاً تلقائياً لمدة 30 يوماً.`
                    : `L’ancienne adresse (/${locale}/cv/${savedSlug}) restera redirigée pendant 30 jours.`}
                </p>
              ) : null}
            </div>
          </section>

          {/* 3. Bilingual Text */}
          <section className="rounded-xl border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-5">
            <h2 className="text-base font-bold text-[#0B172A]">
              {ar ? "المحتوى التعريفي (بالفرنسية والعربية)" : "Présentation bilingue (FR / AR)"}
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="cv-headline-fr" className="block text-xs font-semibold text-[#2D3A4F]">
                  {ar ? "العنوان المهني (بالفرنسية)" : "Titre professionnel (FR)"}
                </label>
                <input
                  id="cv-headline-fr"
                  type="text"
                  dir="ltr"
                  disabled={readOnly}
                  maxLength={PUBLIC_CV_HEADLINE_MAX}
                  value={headlineFr}
                  onChange={(e) => setHeadlineFr(e.target.value)}
                  placeholder={placeholders.headlineFr}
                  className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#C9D2DF] px-3 py-2 text-sm text-[#0B172A] focus:border-[var(--brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/20 disabled:bg-[#F1F4F8]"
                />
              </div>

              <div>
                <label htmlFor="cv-headline-ar" className="block text-xs font-semibold text-[#2D3A4F]">
                  {ar ? "العنوان المهني (بالعربية)" : "Titre professionnel (AR)"}
                </label>
                <input
                  id="cv-headline-ar"
                  type="text"
                  dir="rtl"
                  disabled={readOnly}
                  maxLength={PUBLIC_CV_HEADLINE_MAX}
                  value={headlineAr}
                  onChange={(e) => setHeadlineAr(e.target.value)}
                  placeholder={placeholders.headlineAr}
                  className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#C9D2DF] px-3 py-2 text-sm text-[#0B172A] focus:border-[var(--brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/20 disabled:bg-[#F1F4F8]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="cv-about-fr" className="font-semibold text-[#2D3A4F]">
                  {ar ? "نبذة مهنية (بالفرنسية)" : "À propos (FR)"}
                </label>
                <span className="tabular-nums text-[#68758A]">
                  {aboutFr.length} / {PUBLIC_CV_ABOUT_MAX}
                </span>
              </div>
              <textarea
                id="cv-about-fr"
                dir="ltr"
                rows={4}
                disabled={readOnly}
                maxLength={PUBLIC_CV_ABOUT_MAX}
                value={aboutFr}
                onChange={(e) => setAboutFr(e.target.value)}
                placeholder={placeholders.aboutFr}
                className="mt-1.5 w-full rounded-lg border border-[#C9D2DF] px-3 py-2.5 text-sm leading-relaxed text-[#0B172A] focus:border-[var(--brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/20 disabled:bg-[#F1F4F8]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="cv-about-ar" className="font-semibold text-[#2D3A4F]">
                  {ar ? "نبذة مهنية (بالعربية)" : "À propos (AR)"}
                </label>
                <span className="tabular-nums text-[#68758A]">
                  {aboutAr.length} / {PUBLIC_CV_ABOUT_MAX}
                </span>
              </div>
              <textarea
                id="cv-about-ar"
                dir="rtl"
                rows={4}
                disabled={readOnly}
                maxLength={PUBLIC_CV_ABOUT_MAX}
                value={aboutAr}
                onChange={(e) => setAboutAr(e.target.value)}
                placeholder={placeholders.aboutAr}
                className="mt-1.5 w-full rounded-lg border border-[#C9D2DF] px-3 py-2.5 text-sm leading-relaxed text-[#0B172A] focus:border-[var(--brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/20 disabled:bg-[#F1F4F8]"
              />
            </div>
          </section>

          {/* 4. Skills */}
          <section className="rounded-xl border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0B172A]">
                {ar ? "المهارات" : "Compétences"}
              </h2>
              <span className="text-xs font-semibold tabular-nums text-[#68758A]">
                {skills.length} / {PUBLIC_CV_SKILLS_MAX}
              </span>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <label htmlFor="cv-skill-input" className="sr-only">
                {ar ? "أضف مهارة" : "Ajouter une compétence"}
              </label>
              <input
                id="cv-skill-input"
                type="text"
                disabled={readOnly || skills.length >= PUBLIC_CV_SKILLS_MAX}
                maxLength={PUBLIC_CV_SKILL_MAX}
                value={skillDraft}
                onChange={(e) => setSkillDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addSkill();
                  }
                }}
                placeholder={ar ? "مثال: مرافقة اضطراب طيف التوحد" : "Ex. Accompagnement TSA"}
                className="min-h-[44px] flex-1 rounded-lg border border-[#C9D2DF] px-3 py-2 text-sm text-[#0B172A] focus:border-[var(--brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/20 disabled:bg-[#F1F4F8]"
              />
              <button
                type="button"
                disabled={readOnly || !skillDraft.trim() || skills.length >= PUBLIC_CV_SKILLS_MAX}
                onClick={addSkill}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#C9D2DF] bg-[#F6F8FB] px-4 text-sm font-semibold text-[#0B172A] hover:bg-[#F1F4F8] disabled:opacity-50"
              >
                <Plus size={16} aria-hidden="true" />
                <span>{ar ? "إضافة" : "Ajouter"}</span>
              </button>
            </div>

            {skills.length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {skills.map((skill) => (
                  <li
                    key={skill}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] ps-3 pe-1.5 py-1 text-sm font-medium text-[#0B172A]"
                  >
                    <span>{skill}</span>
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => removeSkill(skill)}
                      aria-label={ar ? `إزالة ${skill}` : `Retirer ${skill}`}
                      className="grid h-8 w-8 place-items-center rounded-md text-[#68758A] hover:bg-white hover:text-[#B91C1C] disabled:opacity-40"
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-[#68758A]">
                {ar ? "لم تتم إضافة مهارات بعد." : "Aucune compétence ajoutée pour le moment."}
              </p>
            )}
          </section>

          {/* 5. Sections & Certificates selection */}
          <section className="rounded-xl border border-[#DFE5EE] bg-white p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-[#0B172A]">
              {ar ? "الأقسام والشهادات المعروضة" : "Sections et certificats affichés"}
            </h2>

            <div className="space-y-3">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#DFE5EE] p-3.5">
                <span className="text-sm font-medium text-[#0B172A]">
                  {ar ? "عرض شهادات ANEI المختارة" : "Afficher mes certificats ANEI"}
                </span>
                <input
                  type="checkbox"
                  checked={showCertificates}
                  disabled={readOnly}
                  onChange={(e) => setShowCertificates(e.target.checked)}
                  className="h-5 w-5 rounded border-[#C9D2DF] accent-[var(--brand-primary)]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#DFE5EE] p-3.5">
                <span className="text-sm font-medium text-[#0B172A]">
                  {ar ? "عرض المسارات التكوينية المكتملة" : "Afficher mes parcours complétés"}
                </span>
                <input
                  type="checkbox"
                  checked={showTracks}
                  disabled={readOnly}
                  onChange={(e) => setShowTracks(e.target.checked)}
                  className="h-5 w-5 rounded border-[#C9D2DF] accent-[var(--brand-primary)]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#DFE5EE] p-3.5">
                <span className="text-sm font-medium text-[#0B172A]">
                  {ar ? "عرض مستوى الاعتماد وحالة الممارس" : "Afficher mon niveau et statut d’accréditation"}
                </span>
                <input
                  type="checkbox"
                  checked={showLevel}
                  disabled={readOnly}
                  onChange={(e) => setShowLevel(e.target.checked)}
                  className="h-5 w-5 rounded border-[#C9D2DF] accent-[var(--brand-primary)]"
                />
              </label>
            </div>

            {showCertificates ? (
              <div className="border-t border-[#DFE5EE] pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#68758A]">
                    {ar ? "اختر الشهادات المراد إظهارها" : "Certificats à afficher"}
                  </span>
                  {initialSettings.availableCertificates.length > 0 ? (
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => {
                        const allIds = initialSettings.availableCertificates.map((c) => c.id);
                        setSelectedCertificateIds(
                          selectedCertificateIds.length === allIds.length ? [] : allIds,
                        );
                      }}
                      className="text-xs font-semibold text-[var(--brand-primary)] hover:underline disabled:opacity-50"
                    >
                      {selectedCertificateIds.length === initialSettings.availableCertificates.length
                        ? ar ? "إلغاء تحديد الكل" : "Tout désélectionner"
                        : ar ? "تحديد الكل" : "Tout sélectionner"}
                    </button>
                  ) : null}
                </div>

                {initialSettings.availableCertificates.length > 0 ? (
                  <ul className="space-y-2">
                    {initialSettings.availableCertificates.map((cert) => {
                      const checked = selectedCertificateIds.includes(cert.id);
                      return (
                        <li key={cert.id}>
                          <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] p-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={readOnly}
                              onChange={() => toggleCertificate(cert.id)}
                              className="h-5 w-5 shrink-0 rounded border-[#C9D2DF] accent-[var(--brand-primary)]"
                            />
                            <div className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold text-[#0B172A]">
                                {ar ? cert.courseTitleAr : cert.courseTitleFr}
                              </span>
                              <span className="block text-xs text-[#68758A]">
                                {formatDate(cert.issuedAt, locale)}
                              </span>
                            </div>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-xs text-[#68758A]">
                    {ar
                      ? "لم تحصل على شهادات دورات بعد. ستظهر هنا فور إتمام الدورات."
                      : "Vous n’avez pas encore de certificat de cours. Ils apparaîtront ici dès obtention."}
                  </p>
                )}
              </div>
            ) : null}
          </section>

          <div className="flex items-center justify-end gap-3">
            <button
              type="submit"
              disabled={readOnly || saving}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[var(--brand-primary)] px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--brand-primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving
                ? ar ? "جاري الحفظ..." : "Enregistrement…"
                : ar ? "حفظ التغييرات" : "Enregistrer"}
            </button>
          </div>
        </form>

        {/* Share, QR & Live Preview Column */}
        <aside className="space-y-6 xl:col-span-5">
          {/* Share & QR Card */}
          <section className="rounded-xl border border-[#DFE5EE] bg-white p-5 space-y-4">
            <div className="flex items-center gap-2">
              <QrCode size={18} className="text-[var(--brand-primary)]" aria-hidden="true" />
              <h2 className="text-base font-bold text-[#0B172A]">
                {ar ? "المشاركة ورمز QR" : "Lien public & QR Code"}
              </h2>
            </div>

            {publicUrl ? (
              <>
                <div
                  dir="ltr"
                  className="rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3 py-2.5 font-mono text-xs text-[#2D3A4F] break-all"
                >
                  {publicUrl}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg border border-[#C9D2DF] bg-white px-3 py-2 text-xs font-semibold text-[#0B172A] hover:bg-[#F1F4F8]"
                  >
                    {copied ? <Check size={15} className="text-[#14765A]" aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                    <span>
                      {copied
                        ? ar ? "تم النسخ" : "Copié !"
                        : ar ? "نسخ الرابط" : "Copier le lien"}
                    </span>
                  </button>

                  {savedEnabled && savedSlug && !slugHasUnsavedChange ? (
                    <Link
                      href={`/${locale}/cv/${savedSlug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-[#0C1D39] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0B172A]"
                    >
                      <span>{ar ? "معاينة الصفحة العامة" : "Ouvrir le CV"}</span>
                      <ExternalLink size={14} aria-hidden="true" />
                    </Link>
                  ) : null}
                </div>

                {qrVector ? (
                  <div className="flex flex-col items-center gap-3 rounded-xl border border-[#DFE5EE] bg-[#F6F8FB] p-4">
                    <QrCodeSvg
                      vector={qrVector}
                      size={156}
                      label={ar ? "رمز QR للسيرة العامة" : "QR Code du CV public"}
                      className="rounded-lg border border-[#DFE5EE] bg-white"
                    />
                    {savedSlug && !slugHasUnsavedChange ? (
                      <a
                        href={`/api/account/public-cv/qr?locale=${locale}`}
                        download={`anei-cv-${savedSlug}.svg`}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#C9D2DF] bg-white px-4 py-2 text-xs font-semibold text-[#0B172A] hover:bg-[#F1F4F8]"
                      >
                        <Download size={15} aria-hidden="true" />
                        <span>{ar ? "تحميل رمز QR (SVG)" : "Télécharger le QR (SVG)"}</span>
                      </a>
                    ) : (
                      <p className="text-center text-xs text-[#68758A]">
                        {ar
                          ? "احفظ التغييرات لتفعيل تحميل رمز QR الخاص بهذا الرابط."
                          : "Enregistrez pour télécharger le QR Code officiel de ce lien."}
                      </p>
                    )}
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-xs leading-relaxed text-[#68758A]">
                {ar
                  ? "اختر عنوان صفحتك أعلاه للحصول على الرابط القابل للمشاركة ورمز QR."
                  : "Choisissez l’adresse de votre page ci-dessus pour obtenir votre lien partageable et votre QR Code."}
              </p>
            )}
          </section>

          {/* Live Preview Card */}
          <section className="rounded-xl border border-[#DFE5EE] bg-white p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye size={17} className="text-[var(--brand-primary)]" aria-hidden="true" />
                <h2 className="text-sm font-bold text-[#0B172A]">
                  {ar ? "معاينة مباشرة" : "Aperçu en direct"}
                </h2>
              </div>
              <div className="inline-flex rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setPreviewLocale("fr")}
                  className={
                    previewLocale === "fr"
                      ? "inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md bg-white px-3 text-[#0B172A] shadow-2xs"
                      : "inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-3 text-[#68758A]"
                  }
                >
                  FR
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewLocale("ar")}
                  className={
                    previewLocale === "ar"
                      ? "inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md bg-white px-3 text-[#0B172A] shadow-2xs"
                      : "inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-3 text-[#68758A]"
                  }
                >
                  AR
                </button>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-[#DFE5EE] bg-[#F6F8FB] p-3">
              <PublicCvDocument locale={previewLocale} cv={previewProjection} isPreview />
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
