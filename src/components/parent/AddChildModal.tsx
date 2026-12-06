"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  X,
  UserPlus,
  Link as LinkIcon,
  CheckCircle2,
  AlertCircle,
  Loader2,
  HeartHandshake,
  ShieldCheck,
} from "lucide-react";
import type { Locale } from "@/types";

export type AddChildModalProps = {
  locale: Locale;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
};

export function AddChildModal({
  locale,
  isOpen,
  onClose,
  onSuccess,
}: AddChildModalProps) {
  const ar = locale === "ar";
  const router = useRouter();
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const [mode, setMode] = useState<"new" | "existing">("new");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [relationshipType, setRelationshipType] = useState<
    "MOTHER" | "FATHER" | "GUARDIAN" | "OTHER"
  >("FATHER");
  const [birthDate, setBirthDate] = useState("");
  const [schoolName, setSchoolName] = useState("");
  const [educationLevel, setEducationLevel] = useState("");
  const [specialNeeds, setSpecialNeeds] = useState("");
  const [notes, setNotes] = useState("");
  const [existingStudentEmail, setExistingStudentEmail] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    closeButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isSubmitting) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMessage("");
    setSuccessMessage("");

    try {
      const payload =
        mode === "new"
          ? {
              mode: "new",
              firstName: firstName.trim(),
              lastName: lastName.trim(),
              relationshipType,
              birthDate: birthDate || undefined,
              schoolName: schoolName.trim() || undefined,
              educationLevel: educationLevel.trim() || undefined,
              specialNeeds: specialNeeds.trim() || undefined,
              notes: notes.trim() || undefined,
            }
          : {
              mode: "existing",
              relationshipType,
              existingStudentEmail: existingStudentEmail.trim().toLowerCase(),
            };

      const res = await fetch("/api/parent/children", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (data.error === "CANNOT_LINK_SELF") {
          setErrorMessage(
            ar
              ? "لا يمكن ربط حسابك الشخصي كحساب تلميذ."
              : "Vous ne pouvez pas associer votre propre compte en tant qu'élève.",
          );
        } else if (data.error === "LINK_ALREADY_EXISTS") {
          setErrorMessage(
            ar
              ? "هذا الحساب مرتبط بالفعل بحسابك."
              : "Cet enfant est déjà associé à votre compte.",
          );
        } else if (data.error === "LINK_REVOKED") {
          setErrorMessage(
            ar
              ? "تم سحب هذا الارتباط مسبقاً. لا يمكن إعادة تفعيله عبر طلب جديد؛ يرجى التواصل مع الإدارة عند الاقتضاء."
              : "Cette association a été révoquée précédemment et ne peut pas être restaurée via une nouvelle demande.",
          );
        } else if (data.error === "INVALID_INPUT" || data.error === "NAME_REQUIRED") {
          setErrorMessage(
            ar
              ? "يرجى التحقق من الحقول المطلوبة وإدخال بيانات صحيحة."
              : "Veuillez vérifier les champs obligatoires saisis.",
          );
        } else {
          setErrorMessage(
            data.message ||
              (ar
                ? "حدث خطأ أثناء حفظ الطلب. يرجى المحاولة مرة أخرى."
                : "Une erreur est survenue lors de l'enregistrement."),
          );
        }
        setIsSubmitting(false);
        return;
      }

      if (mode === "existing" || res.status === 202 || data.status === "PENDING_VERIFICATION") {
        setSuccessMessage(
          ar
            ? "تم تسجيل طلب الربط. سيُفعّل الوصول فقط بعد موافقة حساب التلميذ (صالح لمدة 72 ساعة)."
            : "Demande enregistrée. Si ce compte existe, une invitation valable 72h a été transmise ; l'accès s'activera uniquement après son approbation.",
        );
      } else {
        setSuccessMessage(
          ar
            ? "تمت إضافة ملف الطفل بنجاح وتفعيل مسار المتابعة!"
            : "Le profil de l'enfant a été ajouté avec succès !",
        );
      }

      setTimeout(() => {
        router.refresh();
        onSuccess?.();
        onClose();
      }, 1400);
    } catch {
      setErrorMessage(
        ar
          ? "تعذر الاتصال بالخادم. يرجى التحقق من اتصالك."
          : "Impossible de contacter le serveur. Vérifiez votre connexion.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-4 backdrop-blur-xs transition-opacity duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-child-title"
    >
      <div className="relative w-full max-w-xl rounded-2xl border border-[#DFE5EE] bg-white shadow-2xl overflow-hidden my-8">
        {/* Header */}
        <div className="relative border-b border-[#DFE5EE] bg-white px-6 py-5 sm:px-8">
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="absolute top-4 right-4 rtl:right-auto rtl:left-4 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#68758A] hover:bg-[#F6F8FB] hover:text-[#0B172A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6] transition-colors duration-150 cursor-pointer"
            aria-label={ar ? "إغلاق النافذة" : "Fermer la fenêtre"}
          >
            <X size={18} />
          </button>
          <div className="flex items-center gap-2 text-[#2559D6]">
            <HeartHandshake size={18} strokeWidth={2} />
            <span className="text-xs font-semibold uppercase tracking-wider">
              {ar ? "مساحة الوالدين" : "Espace Famille"}
            </span>
          </div>
          <h2
            id="add-child-title"
            className="mt-1 text-xl font-bold tracking-tight text-[#0B172A]"
          >
            {ar ? "إضافة أو ربط طفل" : "Ajouter ou associer un enfant"}
          </h2>
          <p className="mt-1 text-xs text-[#68758A] leading-relaxed">
            {ar
              ? "أنشئ ملفاً مُداراً لطفلك أو أرسل طلب ربط آمن لحساب تلميذ قائم بعد موافقته."
              : "Créez un profil enfant géré ou envoyez une demande d'association vérifiée à un compte élève existant."}
          </p>

          {/* Mode Switch Tabs */}
          <div
            role="tablist"
            aria-label={ar ? "طريقة إضافة الطفل" : "Mode d'ajout d'enfant"}
            className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-[#DFE5EE] bg-[#F6F8FB] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "new"}
              onClick={() => {
                setMode("new");
                setErrorMessage("");
                setSuccessMessage("");
              }}
              className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-3 py-2 text-center text-xs font-semibold leading-tight transition-colors duration-150 cursor-pointer ${
                mode === "new"
                  ? "bg-[#2559D6] text-white shadow-xs"
                  : "text-[#68758A] hover:text-[#0B172A]"
              }`}
            >
              <UserPlus size={15} className="flex-none" />
              <span>{ar ? "ملف جديد للطفل" : "Nouveau profil enfant"}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "existing"}
              onClick={() => {
                setMode("existing");
                setErrorMessage("");
                setSuccessMessage("");
              }}
              className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-3 py-2 text-center text-xs font-semibold leading-tight transition-colors duration-150 cursor-pointer ${
                mode === "existing"
                  ? "bg-[#2559D6] text-white shadow-xs"
                  : "text-[#68758A] hover:text-[#0B172A]"
              }`}
            >
              <LinkIcon size={15} className="flex-none" />
              <span>{ar ? "ربط حساب تلميذ موجود" : "Associer un compte existant"}</span>
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="px-6 py-6 sm:px-8 space-y-4">
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-[#B91C1C]"
            >
              <AlertCircle size={16} className="mt-0.5 flex-none" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-[#14765A]"
            >
              <CheckCircle2 size={16} className="mt-0.5 flex-none text-[#14765A]" />
              <span>{successMessage}</span>
            </div>
          )}

          {mode === "new" ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="child-first-name" className="block text-xs font-semibold text-[#0B172A] mb-1">
                    {ar ? "الاسم الشخصي *" : "Prénom *"}
                  </label>
                  <input
                    id="child-first-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={50}
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder={ar ? "مثال: يوسف" : "Ex: Adam"}
                    className="min-h-[44px] w-full rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3.5 py-2 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:bg-white focus:outline-hidden transition-colors duration-150"
                  />
                </div>
                <div>
                  <label htmlFor="child-last-name" className="block text-xs font-semibold text-[#0B172A] mb-1">
                    {ar ? "اللقب (اسم العائلة) *" : "Nom de famille *"}
                  </label>
                  <input
                    id="child-last-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={50}
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder={ar ? "مثال: الشارني" : "Ex: Ben Salem"}
                    className="min-h-[44px] w-full rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3.5 py-2 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:bg-white focus:outline-hidden transition-colors duration-150"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-relationship-type" className="block text-xs font-semibold text-[#0B172A] mb-1">
                    {ar ? "صلة القرابة *" : "Lien de parenté *"}
                  </label>
                  <select
                    id="new-relationship-type"
                    value={relationshipType}
                    onChange={(e) =>
                      setRelationshipType(
                        e.target.value as "MOTHER" | "FATHER" | "GUARDIAN" | "OTHER",
                      )
                    }
                    className="min-h-[44px] w-full rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3.5 py-2 text-sm text-[#0B172A] focus:border-[#2559D6] focus:bg-white focus:outline-hidden transition-colors duration-150"
                  >
                    <option value="FATHER">{ar ? "الأب" : "Père"}</option>
                    <option value="MOTHER">{ar ? "الأم" : "Mère"}</option>
                    <option value="GUARDIAN">
                      {ar ? "الولي الشرعي / الوصي" : "Tuteur légal"}
                    </option>
                    <option value="OTHER">{ar ? "صلة قرابة أخرى" : "Autre lien"}</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="child-birth-date" className="block text-xs font-semibold text-[#0B172A] mb-1">
                    {ar ? "تاريخ الولادة" : "Date de naissance"}
                  </label>
                  <input
                    id="child-birth-date"
                    type="date"
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                    className="min-h-[44px] w-full rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3.5 py-2 text-sm text-[#0B172A] focus:border-[#2559D6] focus:bg-white focus:outline-hidden transition-colors duration-150"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="child-school-name" className="block text-xs font-semibold text-[#0B172A] mb-1">
                    {ar ? "المؤسسة التربوية" : "Établissement scolaire"}
                  </label>
                  <input
                    id="child-school-name"
                    type="text"
                    value={schoolName}
                    onChange={(e) => setSchoolName(e.target.value)}
                    placeholder={ar ? "مثال: مدرسة حنبعل، تونس" : "Ex: École Pasteur, Tunis"}
                    className="min-h-[44px] w-full rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3.5 py-2 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:bg-white focus:outline-hidden transition-colors duration-150"
                  />
                </div>
                <div>
                  <label htmlFor="child-education-level" className="block text-xs font-semibold text-[#0B172A] mb-1">
                    {ar ? "المستوى الدراسي" : "Niveau scolaire"}
                  </label>
                  <input
                    id="child-education-level"
                    type="text"
                    value={educationLevel}
                    onChange={(e) => setEducationLevel(e.target.value)}
                    placeholder={ar ? "مثال: السنة الثالثة ابتدائي" : "Ex: CE2 / 3ème primaire"}
                    className="min-h-[44px] w-full rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3.5 py-2 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:bg-white focus:outline-hidden transition-colors duration-150"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="child-special-needs" className="block text-xs font-semibold text-[#0B172A] mb-1">
                  {ar ? "الاحتياجات التربوية أو التشخيص (اختياري)" : "Besoins spécifiques ou diagnostic (optionnel)"}
                </label>
                <textarea
                  id="child-special-needs"
                  rows={2}
                  value={specialNeeds}
                  onChange={(e) => setSpecialNeeds(e.target.value)}
                  placeholder={
                    ar
                      ? "مثال: صعوبات تعلم (عسر قراءة/كتابة)، طيف توحد، تشتت انتباه، اضطراب لغوي..."
                      : "Ex: Troubles des apprentissages (Dyslexie/Dysorthographie), TDAH, TSA, retard de langage..."
                  }
                  className="w-full rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3.5 py-2 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:bg-white focus:outline-hidden transition-colors duration-150"
                />
              </div>

              <div>
                <label htmlFor="child-notes" className="block text-xs font-semibold text-[#0B172A] mb-1">
                  {ar ? "ملاحظات أو توصيات إضافية" : "Remarques complémentaires"}
                </label>
                <textarea
                  id="child-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={
                    ar
                      ? "أي معلومات تفيد الأخصائي أو المرافق المدرسي..."
                      : "Informations utiles pour l'AVS ou les spécialistes..."
                  }
                  className="w-full rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3.5 py-2 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:bg-white focus:outline-hidden transition-colors duration-150"
                />
              </div>
            </>
          ) : (
            <>
              <div className="flex items-start gap-2.5 rounded-xl border border-[#DFE5EE] bg-[#F6F8FB] p-3 text-xs text-[#2D3A4F]">
                <ShieldCheck size={16} className="mt-0.5 flex-none text-[#2559D6]" />
                <p className="leading-relaxed">
                  {ar
                    ? "لأسباب تتعلق بالسرية، يتطلب ربط حساب قائم موافقة صريحة من صاحب الحساب (صالحة 72 ساعة). لن تظهر أي بيانات أو ملفات قبل التأكيد."
                    : "Par confidentialité, l'association d'un compte existant requiert l'approbation explicite de son titulaire (invitation valable 72h). Aucune donnée n'est visible avant validation."}
                </p>
              </div>

              <div>
                <label htmlFor="existing-student-email" className="block text-xs font-semibold text-[#0B172A] mb-1">
                  {ar ? "البريد الإلكتروني لحساب التلميذ *" : "Adresse email du compte élève *"}
                </label>
                <input
                  id="existing-student-email"
                  type="email"
                  required
                  dir="ltr"
                  value={existingStudentEmail}
                  onChange={(e) => setExistingStudentEmail(e.target.value)}
                  placeholder="eleve@domaine.com"
                  className="min-h-[44px] w-full rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3.5 py-2 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:bg-white focus:outline-hidden transition-colors duration-150"
                />
              </div>

              <div>
                <label htmlFor="existing-relationship-type" className="block text-xs font-semibold text-[#0B172A] mb-1">
                  {ar ? "صلة القرابة *" : "Lien de parenté *"}
                </label>
                <select
                  id="existing-relationship-type"
                  value={relationshipType}
                  onChange={(e) =>
                    setRelationshipType(
                      e.target.value as "MOTHER" | "FATHER" | "GUARDIAN" | "OTHER",
                    )
                  }
                  className="min-h-[44px] w-full rounded-lg border border-[#DFE5EE] bg-[#F6F8FB] px-3.5 py-2 text-sm text-[#0B172A] focus:border-[#2559D6] focus:bg-white focus:outline-hidden transition-colors duration-150"
                >
                  <option value="FATHER">{ar ? "الأب" : "Père"}</option>
                  <option value="MOTHER">{ar ? "الأم" : "Mère"}</option>
                  <option value="GUARDIAN">
                    {ar ? "الولي الشرعي / الوصي" : "Tuteur légal"}
                  </option>
                  <option value="OTHER">{ar ? "صلة قرابة أخرى" : "Autre lien"}</option>
                </select>
              </div>
            </>
          )}

          {/* Action buttons */}
          <div className="pt-3 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="min-h-[44px] rounded-lg border border-[#DFE5EE] bg-white px-4 py-2 text-xs font-semibold text-[#0B172A] hover:bg-[#F6F8FB] active:scale-[0.98] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
            >
              {ar ? "إلغاء" : "Annuler"}
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#2559D6] px-5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#1745B8] active:scale-[0.98] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>{ar ? "جارٍ الإرسال..." : "Enregistrement..."}</span>
                </>
              ) : (
                <span>
                  {mode === "new"
                    ? ar
                      ? "إنشاء ملف الطفل"
                      : "Créer le profil enfant"
                    : ar
                      ? "إرسال طلب الربط"
                      : "Envoyer la demande"}
                </span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
