"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronDown,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  ShieldCheck,
} from "lucide-react";
import type { Locale } from "@/types";
import { authClient } from "@/lib/auth-client";
import { safeAppRedirect } from "@/lib/security/safe-redirect";
import { normalizeTunisiaPhone } from "@/lib/tunisia/phone";
import { validateAndNormalizeTunisianPhone } from "@/lib/auth/canonical-identity";
import { getDelegationsForGovernorate } from "@/lib/tunisia/locations";
import { AuthWizardProgress } from "@/components/auth/AuthWizardProgress";
import { RegisterRoleSelectionStep } from "@/components/auth/RegisterRoleSelectionStep";
import {
  PROFILE_DEFINITIONS,
  TUNISIA_GOVERNORATES_BILINGUAL,
  type ProfileTypeChoice,
} from "@/components/auth/RegisterWizard";
import { ERROR_MESSAGES, type Persona } from "@/components/auth/onboarding/constants";

function splitCommaList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function localizedPhoneError(ar: boolean, code: string | null): string {
  switch (code) {
    case "PHONE_TAKEN":
      return ar
        ? "رقم الهاتف مسجل بالفعل في الأكاديمية."
        : "Ce numéro de téléphone est déjà associé à un compte ANEI.";
    case "INVALID_PREFIX":
      return ar
        ? "رقم الهاتف يجب أن يبدأ برقم مشغل تونسي صالح (2، 4، 5، 7 أو 9)."
        : "Le numéro doit débuter par un préfixe tunisien valide (2, 4, 5, 7 ou 9).";
    case "DUMMY_SEQUENCE":
      return ar
        ? "رقم الهاتف غير صالح (تسلسل أرقام وهمي أو متكرر)."
        : "Numéro de téléphone invalide (séquence fictive ou répétitive).";
    default:
      return ar
        ? "رقم الهاتف التونسي يجب أن يحتوي على 8 أرقام بعد +216."
        : "Le numéro tunisien doit comporter exactement 8 chiffres après +216.";
  }
}

export function CompleteProfileForm({
  locale,
  email,
  name,
  initialPersona,
  suggestedPersona,
  nextPath,
}: {
  locale: Locale;
  email: string;
  name: string;
  initialPersona: Persona | null;
  suggestedPersona?: Persona | null;
  nextPath?: string | null;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const ar = locale === "ar";

  const [first = "", ...rest] = name.trim().split(/\s+/);
  const startPersona = initialPersona ?? suggestedPersona ?? "STUDENT";
  const hasPreselectedPersona = Boolean(initialPersona || suggestedPersona);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(hasPreselectedPersona ? 2 : 1);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const prevStepRef = useRef<number>(step);

  useEffect(() => {
    if (prevStepRef.current !== step) {
      prevStepRef.current = step;
      stepHeading.current?.focus();
    }
  }, [step]);

  // Step 1: Persona selection
  const [profileType, setProfileType] = useState<ProfileTypeChoice>(startPersona);

  // Step 2: Coordinates
  const [firstName, setFirstName] = useState(first);
  const [lastName, setLastName] = useState(rest.join(" "));
  const [phoneDigits, setPhoneDigits] = useState("");
  const [governorate, setGovernorate] = useState("Tunis");
  const [city, setCity] = useState("Tunis");
  const [preferredLocale, setPreferredLocale] = useState<"fr" | "ar">(locale === "ar" ? "ar" : "fr");
  const [acquisitionSource, setAcquisitionSource] = useState("GOOGLE_OAUTH");
  const [ageGroup, setAgeGroup] = useState("26-35");

  // Phone availability state
  const [phoneChecking, setPhoneChecking] = useState(false);
  const [phoneStatus, setPhoneStatus] = useState<"idle" | "valid" | "error">("idle");
  const [phoneErrorMsg, setPhoneErrorMsg] = useState<string | null>(null);

  // Step 3: Persona details
  const [educationLevel, setEducationLevel] = useState("");
  const [institutionName, setInstitutionName] = useState("");
  const [discipline, setDiscipline] = useState("");
  const [levelsTaught, setLevelsTaught] = useState("");
  const [professionalInstitution, setProfessionalInstitution] = useState("");
  const [qualification, setQualification] = useState("");
  const [experienceYears, setExperienceYears] = useState("");
  const [schoolsCovered, setSchoolsCovered] = useState("");
  const [interventionDomains, setInterventionDomains] = useState("");
  const [pedagogicalMethods, setPedagogicalMethods] = useState("");
  const [availability, setAvailability] = useState("Disponible (Sur rendez-vous)");
  const [hourlyRateTnd, setHourlyRateTnd] = useState(25);
  const [onlineRateTnd, setOnlineRateTnd] = useState(35);
  const [specialty, setSpecialty] = useState("Orthophonie");
  const [practiceStructure, setPracticeStructure] = useState("");
  const [workplaceAddress, setWorkplaceAddress] = useState("");
  const [licenseOrOrderNumber, setLicenseOrOrderNumber] = useState("");
  const [inPersonRateTnd, setInPersonRateTnd] = useState(40);
  const [bio, setBio] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [organizationType, setOrganizationType] = useState("");
  const [representativeRole, setRepresentativeRole] = useState("");

  // Step 4: Consent & Submit
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const selectedProfile = useMemo(
    () => PROFILE_DEFINITIONS.find((p) => p.id === profileType) ?? PROFILE_DEFINITIONS[0],
    [profileType],
  );

  const delegations = useMemo(() => getDelegationsForGovernorate(governorate), [governorate]);
  const ArrowNext = ar ? ArrowLeft : ArrowRight;
  const ArrowPrev = ar ? ArrowRight : ArrowLeft;

  const rawNext = nextPath ?? search.get("next");
  const safeNext = rawNext ? safeAppRedirect(rawNext, locale, "") : "";

  function handleGovernorateChange(gov: string) {
    setGovernorate(gov);
    const list = getDelegationsForGovernorate(gov);
    setCity(list[0]?.nameFr || gov);
  }

  async function validatePhoneAvailability(): Promise<boolean> {
    const localCheck = validateAndNormalizeTunisianPhone(`+216${phoneDigits}`);
    if (!localCheck.success) {
      setPhoneStatus("error");
      setPhoneErrorMsg(localizedPhoneError(ar, localCheck.error));
      return false;
    }

    setPhoneChecking(true);
    try {
      const res = await fetch("/api/auth/check-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: localCheck.canonicalPhone }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.phoneAvailable === false) {
        setPhoneStatus("error");
        setPhoneErrorMsg(localizedPhoneError(ar, data.phoneErrorCode || "PHONE_TAKEN"));
        return false;
      }
      setPhoneStatus("valid");
      setPhoneErrorMsg(null);
      return true;
    } catch {
      // Allow server complete route to make final authoritative decision if network check is transient
      setPhoneStatus("valid");
      setPhoneErrorMsg(null);
      return true;
    } finally {
      setPhoneChecking(false);
    }
  }

  async function handleNextFromStep2() {
    setError(null);
    if (!firstName.trim() || !lastName.trim()) {
      setError(ar ? "يرجى إدخال الاسم واللقب." : "Veuillez saisir votre prénom et votre nom.");
      return;
    }
    const phoneOk = await validatePhoneAvailability();
    if (!phoneOk) return;
    if (!governorate || !city) {
      setError(ar ? "يرجى اختيار الولاية والمعتمدية." : "Veuillez sélectionner votre gouvernorat et délégation.");
      return;
    }
    setStep(profileType === "PARENT" ? 4 : 3);
  }

  function handleNextFromStep3() {
    setError(null);
    if (profileType === "STUDENT") {
      if (!institutionName.trim() || !educationLevel.trim()) {
        setError(
          ar
            ? "يرجى إدخال المؤسسة والمستوى الدراسي."
            : "Merci d’indiquer votre établissement et votre niveau d’étude.",
        );
        return;
      }
    } else if (profileType === "ORGANIZATION") {
      if (!organizationName.trim()) {
        setError(ar ? ERROR_MESSAGES.institution_required.ar : ERROR_MESSAGES.institution_required.fr);
        return;
      }
    } else if (experienceYears.trim()) {
      const parsed = Number(experienceYears);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 80) {
        setError(
          ar
            ? "يجب أن تكون سنوات الخبرة عددًا صحيحًا بين 0 و 80."
            : "Les années d’expérience doivent être comprises entre 0 et 80.",
        );
        return;
      }
    }
    setStep(4);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (step === 2) {
      await handleNextFromStep2();
      return;
    }
    if (step === 3) {
      handleNextFromStep3();
      return;
    }

    if (!termsAccepted || !privacyAccepted) {
      setError(
        ar
          ? "يرجى الموافقة على الشروط وسياسة الخصوصية للمتابعة."
          : "Veuillez accepter les conditions d’utilisation et la politique de confidentialité.",
      );
      return;
    }

    setLoading(true);
    setError(null);

    const normalizedPhone = normalizeTunisiaPhone(`+216${phoneDigits}`) ?? "";
    const payload: Record<string, unknown> = {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      phoneNumber: normalizedPhone,
      country: "Tunisie",
      governorate,
      city: city.trim(),
      preferredLocale,
      acquisitionSource,
      ageGroup,
      requestedPersona: profileType,
      termsAccepted: true,
      privacyAccepted: true,
    };

    if (profileType === "STUDENT") {
      payload.institutionName = institutionName.trim();
      payload.educationLevel = educationLevel.trim();
    } else if (profileType === "ORGANIZATION") {
      payload.organizationName = organizationName.trim();
      if (organizationType.trim()) payload.organizationType = organizationType.trim();
      if (representativeRole.trim()) payload.representativeRole = representativeRole.trim();
    } else if (profileType === "TEACHER") {
      if (discipline.trim()) payload.discipline = discipline.trim();
      if (qualification.trim()) payload.qualification = qualification.trim();
      if (experienceYears.trim()) payload.experienceYears = Number(experienceYears);
      const levels = splitCommaList(levelsTaught);
      if (levels.length) payload.levelsTaught = levels;
      if (professionalInstitution.trim()) payload.professionalInstitution = professionalInstitution.trim();
    } else if (profileType === "AVS") {
      if (qualification.trim()) payload.qualification = qualification.trim();
      if (experienceYears.trim()) payload.experienceYears = Number(experienceYears);
      const domains = splitCommaList(interventionDomains);
      if (domains.length) payload.interventionDomains = domains;
      if (schoolsCovered.trim()) payload.schoolsCovered = schoolsCovered.trim();
      const methods = splitCommaList(pedagogicalMethods);
      if (methods.length) payload.pedagogicalMethods = methods;
      payload.hourlyRateMillimes = Math.round(hourlyRateTnd * 1000);
      payload.onlineVisioPriceMillimes = Math.round(onlineRateTnd * 1000);
      if (availability.trim()) payload.availability = availability.trim();
      if (bio.trim()) payload.bio = bio.trim();
    } else if (profileType === "SPECIALIST") {
      if (specialty.trim()) payload.specialty = specialty.trim();
      if (qualification.trim()) payload.qualification = qualification.trim();
      if (experienceYears.trim()) payload.experienceYears = Number(experienceYears);
      if (practiceStructure.trim()) {
        payload.practiceStructure = practiceStructure.trim();
        payload.workplaceName = practiceStructure.trim();
      }
      if (workplaceAddress.trim()) payload.workplaceAddress = workplaceAddress.trim();
      if (licenseOrOrderNumber.trim()) payload.licenseOrOrderNumber = licenseOrOrderNumber.trim();
      const domains = splitCommaList(interventionDomains);
      if (domains.length) payload.interventionDomains = domains;
      payload.inPersonPriceMillimes = Math.round(inPersonRateTnd * 1000);
      payload.onlineVisioPriceMillimes = Math.round(onlineRateTnd * 1000);
      if (bio.trim()) payload.bio = bio.trim();
    }

    try {
      const response = await fetch("/api/auth/profile/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const responseData = await response.json().catch(() => ({}));

      if (!response.ok) {
        if (responseData?.error === "PHONE_ALREADY_EXISTS") {
          setPhoneStatus("error");
          setPhoneErrorMsg(localizedPhoneError(ar, "PHONE_TAKEN"));
          setStep(2);
          setLoading(false);
          return;
        }
        const details = responseData?.details?.fieldErrors as Record<string, string[]> | undefined;
        if (details && Object.keys(details).length) {
          const firstKey = Object.keys(details)[0];
          const code = details[firstKey]?.[0];
          const known = code ? ERROR_MESSAGES[code] : undefined;
          setError(known ? (ar ? known.ar : known.fr) : ar ? "يرجى التحقق من البيانات المدخلة." : "Veuillez vérifier les champs saisis.");
          if (["firstName", "lastName", "phoneNumber", "governorate", "city"].includes(firstKey)) {
            setStep(2);
          } else if (firstKey !== "termsAccepted" && firstKey !== "privacyAccepted") {
            setStep(3);
          }
        } else {
          setError(
            ar ? "تعذر حفظ الملف الشخصي. يرجى المحاولة مجددًا." : "Impossible d’enregistrer le profil. Veuillez réessayer.",
          );
        }
        setLoading(false);
        return;
      }

      const nextQuery = safeNext ? `?next=${encodeURIComponent(safeNext)}` : "";
      router.push(`/${locale}/verification-channel${nextQuery}`);
      router.refresh();
    } catch {
      setError(ar ? "حدث خطأ في الاتصال. حاول مجددًا." : "Erreur réseau lors de l’enregistrement.");
      setLoading(false);
    }
  }

  async function handleSwitchAccount() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await authClient.signOut();
    } catch {
      // Ignore transient network errors on sign-out
    }
    router.replace(`/${locale}/connexion`);
    router.refresh();
  }

  const stepMeta = useMemo(() => {
    switch (step) {
      case 1:
        return {
          title: ar ? "اختر صفتك المهنية" : "Choisissez votre profil",
          subtitle: ar
            ? "سيُحدد اختيارك نوع المساحة والخدمات المتاحة لك بعد ربط حساب Google."
            : "Votre profil principal détermine l’espace ANEI qui vous sera ouvert.",
        };
      case 2:
        return {
          title: ar ? "معلومات التواصل الخاصة بك" : "Vos coordonnées",
          subtitle: ar
            ? "حساب Google الخاص بك مؤكّد. أكمل بياناتك لإعداد مساحتك وشهاداتك."
            : "Votre adresse e-mail Google est vérifiée. Complétez vos coordonnées pour personnaliser votre espace.",
        };
      case 3:
        return {
          title: ar ? "التفاصيل المهنية والأكاديمية" : "Précisons votre profil",
          subtitle: ar
            ? "تساعد هذه المعلومات فريق الأكاديمية على تفعيل المساحة المناسبة لك."
            : "Ces informations permettent à l’équipe ANEI de configurer votre espace dédié.",
        };
      case 4:
        return {
          title: ar ? "مراجعة وتأكيد التسجيل" : "Vérifiez et confirmez",
          subtitle: ar
            ? "راجع ملخص ملفك الشخصي ووافق على الشروط لإتمام التسجيل."
            : "Relisez vos informations avant de finaliser votre compte ANEI.",
        };
    }
  }, [step, ar]);

  return (
    <div className="anei-auth-registration" aria-busy={loading || signingOut}>
      <div className={step === 1 ? "w-full" : "anei-auth-stage-header"}>
        <AuthWizardProgress
          currentStep={step}
          totalSteps={4}
          labels={ar ? ["الصفة", "التواصل", "التفاصيل", "التأكيد"] : ["Profil", "Coordonnées", "Détails", "Confirmation"]}
          headingRef={stepHeading}
          stepTitle={stepMeta.title}
          stepSubtitle={stepMeta.subtitle}
          locale={locale}
        />

        {error ? (
          <div role="alert" className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="flex-1 font-medium">{error}</div>
          </div>
        ) : null}
      </div>

      {step === 1 ? (
        <div className="space-y-4">
          <RegisterRoleSelectionStep
            locale={locale}
            selectedRole={profileType}
            onSelectRole={setProfileType}
            onContinue={() => setStep(2)}
            profiles={PROFILE_DEFINITIONS}
            googleConfigured={false}
            onGoogleSignIn={() => {}}
            loading={loading}
          />
          <div className="pt-2 flex justify-start">
            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={signingOut}
              className="text-xs font-semibold text-slate-500 hover:text-[#0A192F] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{ar ? "تسجيل الدخول بحساب آخر" : "Utiliser un autre compte Google"}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="anei-auth-stage-layout">
          <aside className="anei-auth-profile-summary" data-role={selectedProfile.id}>
            <div className="anei-auth-summary-media">
              <Image src={selectedProfile.image} alt="" fill sizes="270px" />
            </div>
            <div className="anei-auth-summary-body">
              <span className="anei-auth-role-icon">
                <selectedProfile.icon size={18} aria-hidden="true" />
              </span>
              <div>
                <span>{ar ? "الصفة المختارة" : "Votre profil"}</span>
                <strong>{ar ? selectedProfile.titleAr : selectedProfile.titleFr}</strong>
              </div>
            </div>
            <button type="button" className="anei-auth-change-profile" onClick={() => setStep(1)}>
              {ar ? "تغيير الصفة" : "Changer de profil"}
            </button>
          </aside>

          <form onSubmit={handleSubmit} noValidate className="anei-auth-stage-form">
            {step === 2 && (
              <div className="space-y-5 mb-8">
                {/* Verified Google email indicator */}
                <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Mail className="w-4 h-4 text-[#2053ad] shrink-0" />
                    <span className="text-xs font-mono text-slate-700 truncate" dir="ltr">
                      {email}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full shrink-0">
                    <ShieldCheck className="w-3 h-3" />
                    <span>{ar ? "مؤكّد عبر Google" : "Vérifié via Google"}</span>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="complete-first-name" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                      {profileType === "ORGANIZATION"
                        ? ar
                          ? "اسم ممثل المؤسسة"
                          : "Prénom du représentant"
                        : ar
                        ? "الاسم الأول"
                        : "Prénom"}{" "}
                      <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="complete-first-name"
                      type="text"
                      required
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder={ar ? "محمد" : "Ex. Sarah"}
                      className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden transition-colors"
                    />
                  </div>
                  <div>
                    <label htmlFor="complete-last-name" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                      {ar ? "اللقب" : "Nom"} <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="complete-last-name"
                      type="text"
                      required
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      placeholder={ar ? "الطرابلسي" : "Ex. Ben Salem"}
                      className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="complete-phone" className="block text-xs font-semibold uppercase tracking-wider text-slate-600">
                      {ar ? "رقم الهاتف الرسمي (تونس)" : "Numéro de téléphone (+216)"} <span className="text-red-500">*</span>
                    </label>
                    <span className="text-[11px] font-mono text-slate-500">
                      {phoneChecking ? (
                        <span className="inline-flex items-center gap-1">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>{ar ? "جارٍ التحقق..." : "Vérification..."}</span>
                        </span>
                      ) : phoneStatus === "valid" ? (
                        <span className="text-emerald-600 font-semibold inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{ar ? "8 أرقام (متاح)" : "8 chiffres (Disponible)"}</span>
                        </span>
                      ) : (
                        <span>{phoneDigits.length}/8</span>
                      )}
                    </span>
                  </div>
                  <div
                    className={`flex rounded-xl border bg-white overflow-hidden transition-colors shadow-2xs ${
                      phoneStatus === "error"
                        ? "border-red-500 ring-1 ring-red-500 bg-red-50/20"
                        : phoneStatus === "valid"
                        ? "border-emerald-500 ring-1 ring-emerald-500/20"
                        : "border-slate-300 focus-within:border-[#0A192F] focus-within:ring-1 focus-within:ring-[#0A192F]"
                    }`}
                  >
                    <div className="inline-flex items-center px-3.5 bg-slate-50 border-e border-slate-200 text-xs font-mono font-bold text-slate-800 select-none shrink-0" dir="ltr">
                      +216
                    </div>
                    <input
                      id="complete-phone"
                      type="tel"
                      inputMode="numeric"
                      pattern="[0-9]{8}"
                      maxLength={8}
                      required
                      dir="ltr"
                      value={phoneDigits}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                        setPhoneDigits(digits);
                        if (phoneStatus !== "idle") {
                          setPhoneStatus("idle");
                          setPhoneErrorMsg(null);
                        }
                      }}
                      placeholder="98 123 456"
                      className="w-full h-12 px-3.5 text-sm font-medium text-slate-800 placeholder:text-slate-400 bg-transparent outline-none dir-ltr text-left"
                    />
                  </div>
                  {phoneStatus === "error" && phoneErrorMsg && (
                    <div role="alert" className="text-xs text-red-700 mt-1.5 flex items-start gap-1.5 font-medium">
                      <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                      <span>{phoneErrorMsg}</span>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="complete-governorate" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                      {ar ? "الولاية (تونس)" : "Gouvernorat"} <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 start-0 flex items-center ps-3.5 pointer-events-none text-slate-400">
                        <MapPin className="w-4 h-4" />
                      </span>
                      <select
                        id="complete-governorate"
                        value={governorate}
                        onChange={(e) => handleGovernorateChange(e.target.value)}
                        className="w-full h-12 auth-input-with-icon !ps-11 pe-9 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden transition-colors appearance-none cursor-pointer text-slate-800 font-medium"
                      >
                        {TUNISIA_GOVERNORATES_BILINGUAL.map((g) => (
                          <option key={g.fr} value={g.fr}>
                            {ar ? `${g.ar} (${g.fr})` : `${g.fr} — ${g.ar}`}
                          </option>
                        ))}
                      </select>
                      <span className="absolute inset-y-0 end-0 flex items-center pe-3 pointer-events-none text-slate-400">
                        <ChevronDown className="w-4 h-4" />
                      </span>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="complete-city" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                      {ar ? "المدينة / المعتمدية" : "Ville / Délégation"} <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 start-0 flex items-center ps-3.5 pointer-events-none text-slate-400">
                        <Building2 className="w-4 h-4" />
                      </span>
                      <select
                        id="complete-city"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        className="w-full h-12 auth-input-with-icon !ps-11 pe-9 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden transition-colors appearance-none cursor-pointer text-slate-800 font-medium"
                      >
                        {delegations.map((d) => (
                          <option key={d.nameFr} value={d.nameFr}>
                            {ar ? `${d.nameAr} (${d.nameFr})` : d.nameFr}
                          </option>
                        ))}
                      </select>
                      <span className="absolute inset-y-0 end-0 flex items-center pe-3 pointer-events-none text-slate-400">
                        <ChevronDown className="w-4 h-4" />
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="complete-preferred-locale" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                      {ar ? "اللغة المفضلة" : "Langue préférée"}
                    </label>
                    <select
                      id="complete-preferred-locale"
                      value={preferredLocale}
                      onChange={(e) => setPreferredLocale(e.target.value === "ar" ? "ar" : "fr")}
                      className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden text-slate-800 font-medium"
                    >
                      <option value="fr">Français</option>
                      <option value="ar">العربية</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="complete-age-group" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                      {ar ? "الفئة العمرية" : "Tranche d’âge"}
                    </label>
                    <select
                      id="complete-age-group"
                      value={ageGroup}
                      onChange={(e) => setAgeGroup(e.target.value)}
                      className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden text-slate-800 font-medium"
                    >
                      <option value="18-25">{ar ? "18 - 25 سنة" : "18 - 25 ans"}</option>
                      <option value="26-35">{ar ? "26 - 35 سنة" : "26 - 35 ans"}</option>
                      <option value="36-50">{ar ? "36 - 50 سنة" : "36 - 50 ans"}</option>
                      <option value="50+">{ar ? "+50 سنة" : "+50 ans"}</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="complete-source" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                    {ar ? "كيف تعرفت على المنصة؟" : "Canal d’acquisition"}
                  </label>
                  <select
                    id="complete-source"
                    value={acquisitionSource}
                    onChange={(e) => setAcquisitionSource(e.target.value)}
                    className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden text-slate-800 font-medium"
                  >
                    <option value="GOOGLE_OAUTH">{ar ? "بحث / حساب Google" : "Recherche / Connexion Google"}</option>
                    <option value="FACEBOOK_INSTAGRAM">{ar ? "إعلان فيسبوك / إنستغرام" : "Publicité Facebook / Instagram"}</option>
                    <option value="WHATSAPP">WhatsApp</option>
                    <option value="RECOMMENDATION">{ar ? "توصية طبية أو مدرسية" : "Recommandation médicale ou scolaire"}</option>
                    <option value="WEBINAR">{ar ? "ندوة / ورشة" : "Événement / Webinaire"}</option>
                  </select>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-5 mb-8">
                {profileType === "STUDENT" && (
                  <>
                    <div>
                      <label htmlFor="complete-institution" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                        {ar ? "المؤسسة / الجامعة / المدرسة" : "Établissement / École"} <span className="text-red-500">*</span>
                      </label>
                      <input
                        id="complete-institution"
                        type="text"
                        required
                        value={institutionName}
                        onChange={(e) => setInstitutionName(e.target.value)}
                        placeholder={ar ? "مثال: المعهد العالي للتربية المختصة" : "Ex. ISET / Université de Tunis"}
                        className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                      />
                    </div>
                    <div>
                      <label htmlFor="complete-education-level" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                        {ar ? "المستوى الدراسي" : "Niveau d’étude"} <span className="text-red-500">*</span>
                      </label>
                      <input
                        id="complete-education-level"
                        type="text"
                        required
                        value={educationLevel}
                        onChange={(e) => setEducationLevel(e.target.value)}
                        placeholder={ar ? "مثال: إجازة / ماستر" : "Ex. Licence / Master / Formation continue"}
                        className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                      />
                    </div>
                  </>
                )}

                {profileType === "ORGANIZATION" && (
                  <>
                    <div>
                      <label htmlFor="complete-org-name" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                        {ar ? "اسم المؤسسة" : "Nom de l’organisation"} <span className="text-red-500">*</span>
                      </label>
                      <input
                        id="complete-org-name"
                        type="text"
                        required
                        value={organizationName}
                        onChange={(e) => setOrganizationName(e.target.value)}
                        placeholder={ar ? "مثال: المدرسة النموذجية" : "Ex. École Inclusive Les Oliviers"}
                        className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="complete-org-type" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "نوع المؤسسة" : "Type d’organisation"}
                        </label>
                        <input
                          id="complete-org-type"
                          type="text"
                          value={organizationType}
                          onChange={(e) => setOrganizationType(e.target.value)}
                          placeholder={ar ? "مدرسة خاصة / جمعية" : "Ex. École privée / Association"}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-org-role" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "صفة الممثل" : "Rôle du représentant"}
                        </label>
                        <input
                          id="complete-org-role"
                          type="text"
                          value={representativeRole}
                          onChange={(e) => setRepresentativeRole(e.target.value)}
                          placeholder={ar ? "مدير / منسق" : "Ex. Directeur / Coordinateur"}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                    </div>
                  </>
                )}

                {profileType === "TEACHER" && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="complete-discipline" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "التخصص" : "Discipline"}
                        </label>
                        <input
                          id="complete-discipline"
                          type="text"
                          value={discipline}
                          onChange={(e) => setDiscipline(e.target.value)}
                          placeholder={ar ? "التربية الدامجة" : "Ex. Pédagogie inclusive"}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-teacher-institution" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "المؤسسة التعليمية" : "Établissement / Employeur"}
                        </label>
                        <input
                          id="complete-teacher-institution"
                          type="text"
                          value={professionalInstitution}
                          onChange={(e) => setProfessionalInstitution(e.target.value)}
                          placeholder={ar ? "مدرسة / معهد" : "Ex. École / Lycée"}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="complete-qualification" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "المؤهل" : "Qualification"}
                        </label>
                        <input
                          id="complete-qualification"
                          type="text"
                          value={qualification}
                          onChange={(e) => setQualification(e.target.value)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-exp" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "سنوات الخبرة" : "Années d’expérience"}
                        </label>
                        <input
                          id="complete-exp"
                          type="number"
                          min={0}
                          max={80}
                          value={experienceYears}
                          onChange={(e) => setExperienceYears(e.target.value)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="complete-levels" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                        {ar ? "المستويات المُدرَّسة (مفصولة بفواصل)" : "Niveaux enseignés (séparés par des virgules)"}
                      </label>
                      <input
                        id="complete-levels"
                        type="text"
                        value={levelsTaught}
                        onChange={(e) => setLevelsTaught(e.target.value)}
                        placeholder={ar ? "ابتدائي، إعدادي" : "Primaire, Collège"}
                        className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                      />
                    </div>
                  </>
                )}

                {profileType === "AVS" && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="complete-avs-qual" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "المؤهل والشهادة" : "Qualification / Diplôme"}
                        </label>
                        <input
                          id="complete-avs-qual"
                          type="text"
                          value={qualification}
                          onChange={(e) => setQualification(e.target.value)}
                          placeholder={ar ? "شهادة مرافق حياة مدرسية" : "Certificat AVS / Sciences de l’éducation"}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-avs-exp" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "سنوات الخبرة" : "Années d’expérience"}
                        </label>
                        <input
                          id="complete-avs-exp"
                          type="number"
                          min={0}
                          max={80}
                          value={experienceYears}
                          onChange={(e) => setExperienceYears(e.target.value)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="complete-avs-schools" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                        {ar ? "المؤسسات التي تغطيها" : "Écoles / zones couvertes"}
                      </label>
                      <input
                        id="complete-avs-schools"
                        type="text"
                        value={schoolsCovered}
                        onChange={(e) => setSchoolsCovered(e.target.value)}
                        placeholder={ar ? "مثال: مدارس تونس الكبرى" : "Ex. Écoles primaires Grand Tunis"}
                        className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="complete-avs-domains" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "مجالات التدخل (بفواصل)" : "Domaines d’intervention"}
                        </label>
                        <input
                          id="complete-avs-domains"
                          type="text"
                          value={interventionDomains}
                          onChange={(e) => setInterventionDomains(e.target.value)}
                          placeholder="TSA, TDAH, DYS"
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-avs-methods" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "المناهج المعتمدة (بفواصل)" : "Approches pédagogiques"}
                        </label>
                        <input
                          id="complete-avs-methods"
                          type="text"
                          value={pedagogicalMethods}
                          onChange={(e) => setPedagogicalMethods(e.target.value)}
                          placeholder="TEACCH, Montessori adapté"
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label htmlFor="complete-avs-avail" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "التوفر" : "Disponibilité"}
                        </label>
                        <input
                          id="complete-avs-avail"
                          type="text"
                          value={availability}
                          onChange={(e) => setAvailability(e.target.value)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-avs-rate" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "التعريفة/ساعة (د.ت)" : "Tarif présentiel (TND/h)"}
                        </label>
                        <input
                          id="complete-avs-rate"
                          type="number"
                          min={0}
                          max={500}
                          value={hourlyRateTnd}
                          onChange={(e) => setHourlyRateTnd(Number(e.target.value) || 0)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-avs-visio" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "تعريفة عن بعد (د.ت)" : "Tarif visio (TND)"}
                        </label>
                        <input
                          id="complete-avs-visio"
                          type="number"
                          min={0}
                          max={500}
                          value={onlineRateTnd}
                          onChange={(e) => setOnlineRateTnd(Number(e.target.value) || 0)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="complete-avs-bio" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                        {ar ? "نبذة مهنية" : "Présentation courte"}
                      </label>
                      <textarea
                        id="complete-avs-bio"
                        rows={3}
                        maxLength={2000}
                        value={bio}
                        onChange={(e) => setBio(e.target.value)}
                        className="w-full p-3.5 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                      />
                    </div>
                  </>
                )}

                {profileType === "SPECIALIST" && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="complete-spec-specialty" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "التخصص الدقيق" : "Spécialité"}
                        </label>
                        <input
                          id="complete-spec-specialty"
                          type="text"
                          value={specialty}
                          onChange={(e) => setSpecialty(e.target.value)}
                          placeholder={ar ? "أرطوفونيا / علم نفس" : "Orthophonie, Ergothérapie, Psychologie"}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-spec-qual" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "المؤهل العلمي" : "Qualification / Diplôme"}
                        </label>
                        <input
                          id="complete-spec-qual"
                          type="text"
                          value={qualification}
                          onChange={(e) => setQualification(e.target.value)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="complete-spec-structure" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "اسم العيادة / المركز" : "Cabinet / Structure d’exercice"}
                        </label>
                        <input
                          id="complete-spec-structure"
                          type="text"
                          value={practiceStructure}
                          onChange={(e) => setPracticeStructure(e.target.value)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-spec-license" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "رقم التسجيل المهني" : "N° d’ordre / agrément"}
                        </label>
                        <input
                          id="complete-spec-license"
                          type="text"
                          value={licenseOrOrderNumber}
                          onChange={(e) => setLicenseOrOrderNumber(e.target.value)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="complete-spec-address" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "عنوان العيادة" : "Adresse du cabinet"}
                        </label>
                        <input
                          id="complete-spec-address"
                          type="text"
                          value={workplaceAddress}
                          onChange={(e) => setWorkplaceAddress(e.target.value)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-spec-exp" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "سنوات الخبرة" : "Années d’expérience"}
                        </label>
                        <input
                          id="complete-spec-exp"
                          type="number"
                          min={0}
                          max={80}
                          value={experienceYears}
                          onChange={(e) => setExperienceYears(e.target.value)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label htmlFor="complete-spec-domains" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "مجالات التدخل" : "Domaines (virgules)"}
                        </label>
                        <input
                          id="complete-spec-domains"
                          type="text"
                          value={interventionDomains}
                          onChange={(e) => setInterventionDomains(e.target.value)}
                          placeholder="Langage, TSA, DYS"
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-spec-rate" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "استشارة حضورية (د.ت)" : "Tarif cabinet (TND)"}
                        </label>
                        <input
                          id="complete-spec-rate"
                          type="number"
                          min={0}
                          max={500}
                          value={inPersonRateTnd}
                          onChange={(e) => setInPersonRateTnd(Number(e.target.value) || 0)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                      <div>
                        <label htmlFor="complete-spec-visio" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                          {ar ? "استشارة عن بعد (د.ت)" : "Tarif visio (TND)"}
                        </label>
                        <input
                          id="complete-spec-visio"
                          type="number"
                          min={0}
                          max={500}
                          value={onlineRateTnd}
                          onChange={(e) => setOnlineRateTnd(Number(e.target.value) || 0)}
                          className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="complete-spec-bio" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                        {ar ? "نبذة مهنية" : "Présentation courte"}
                      </label>
                      <textarea
                        id="complete-spec-bio"
                        rows={3}
                        maxLength={2000}
                        value={bio}
                        onChange={(e) => setBio(e.target.value)}
                        className="w-full p-3.5 rounded-xl border border-slate-300 bg-white text-sm focus:border-[#0A192F] focus:ring-1 focus:ring-[#0A192F] outline-hidden"
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            {step === 4 && (
              <div className="space-y-6 mb-8">
                <dl className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-slate-50/50 px-4">
                  <div className="py-3 flex justify-between gap-4 text-sm">
                    <dt className="text-slate-500 font-medium">{ar ? "الصفة" : "Profil"}</dt>
                    <dd className="font-semibold text-[#102348]">{ar ? selectedProfile.titleAr : selectedProfile.titleFr}</dd>
                  </div>
                  <div className="py-3 flex justify-between gap-4 text-sm">
                    <dt className="text-slate-500 font-medium">{ar ? "الاسم الكامل" : "Nom complet"}</dt>
                    <dd className="font-semibold text-[#102348]">{`${firstName} ${lastName}`.trim()}</dd>
                  </div>
                  <div className="py-3 flex justify-between gap-4 text-sm">
                    <dt className="text-slate-500 font-medium">{ar ? "البريد الإلكتروني" : "E-mail"}</dt>
                    <dd className="font-mono text-xs text-[#102348]" dir="ltr">{email}</dd>
                  </div>
                  <div className="py-3 flex justify-between gap-4 text-sm">
                    <dt className="text-slate-500 font-medium">{ar ? "الهاتف" : "Téléphone"}</dt>
                    <dd className="font-mono text-xs text-[#102348]" dir="ltr">{normalizeTunisiaPhone(`+216${phoneDigits}`) || "—"}</dd>
                  </div>
                  <div className="py-3 flex justify-between gap-4 text-sm">
                    <dt className="text-slate-500 font-medium">{ar ? "الموقع" : "Localisation"}</dt>
                    <dd className="font-semibold text-[#102348]">{`${city}, ${governorate}`}</dd>
                  </div>
                </dl>

                <div className="space-y-3">
                  <label className="flex items-start gap-3 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={termsAccepted}
                      onChange={(e) => setTermsAccepted(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-[#0A192F]"
                    />
                    <span>
                      {ar
                        ? "أوافق على الشروط العامة لاستخدام منصة الأكاديمية الوطنية للتربية الدامجة."
                        : "J’accepte les conditions générales d’utilisation d’ANEI."}
                    </span>
                  </label>

                  <label className="flex items-start gap-3 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={privacyAccepted}
                      onChange={(e) => setPrivacyAccepted(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-[#0A192F]"
                    />
                    <span>
                      {ar
                        ? "أوافق على سياسة الخصوصية ومعالجة بياناتي وفق الإطار القانوني."
                        : "J’accepte la politique de confidentialité et le traitement de mes données."}
                    </span>
                  </label>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-4 pt-5 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  if (step === 4 && profileType === "PARENT") {
                    setStep(2);
                  } else if (step > 1) {
                    setStep((s) => (s - 1) as 1 | 2 | 3 | 4);
                  }
                }}
                disabled={loading || phoneChecking}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#102348] min-h-11 px-2 cursor-pointer"
              >
                <ArrowPrev className="w-4 h-4" />
                <span>{ar ? "السابق" : "Retour"}</span>
              </button>

              <button
                type="submit"
                disabled={loading || phoneChecking}
                className="anei-auth-primary"
              >
                {loading || phoneChecking ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{ar ? "جارٍ الحفظ..." : "Enregistrement..."}</span>
                  </>
                ) : step === 4 ? (
                  <>
                    <span>{ar ? "تأكيد وإنهاء التسجيل" : "Valider et continuer"}</span>
                    <ArrowNext className="w-4 h-4" />
                  </>
                ) : (
                  <>
                    <span>{ar ? "متابعة" : "Continuer"}</span>
                    <ArrowNext className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
