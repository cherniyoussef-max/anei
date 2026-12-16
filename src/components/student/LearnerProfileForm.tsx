"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/types";

const GOVERNORATES = [
  "Ariana",
  "Béja",
  "Ben Arous",
  "Bizerte",
  "Gabès",
  "Gafsa",
  "Jendouba",
  "Kairouan",
  "Kasserine",
  "Kébili",
  "Le Kef",
  "Mahdia",
  "La Manouba",
  "Médenine",
  "Monastir",
  "Nabeul",
  "Sfax",
  "Sidi Bouzid",
  "Siliana",
  "Sousse",
  "Tataouine",
  "Tozeur",
  "Tunis",
  "Zaghouan",
];

type Values = {
  firstName: string;
  lastName: string;
  country: string;
  governorate: string;
  city: string;
  preferredLocale: string;
  educationLevel: string;
  institutionName: string;
};

export function LearnerProfileForm({
  locale,
  values,
}: {
  locale: Locale;
  values: Values;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState("saving");
    setErrorMessage("");
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(
      [
        "firstName",
        "lastName",
        "country",
        "governorate",
        "city",
        "preferredLocale",
        "educationLevel",
        "institutionName",
      ].map((key) => [key, String(form.get(key) ?? "").trim()])
    );

    try {
      const response = await fetch("/api/account/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        if (data?.error === "ASSURANCE_REQUIRED") {
          setErrorMessage(
            ar
              ? "يرجى إعادة التحقق من جلستك لتعديل هذه البيانات الحساسة."
              : "Veuillez confirmer votre identité récente avant de modifier ces informations."
          );
        } else if (data?.error === "RATE_LIMITED") {
          setErrorMessage(
            ar ? "محاولات كثيرة متتالية. انتظر لحظة ثم أعد المحاولة." : "Trop de tentatives. Patientez quelques instants avant de réessayer."
          );
        } else if (data?.error === "IMPERSONATION_READ_ONLY") {
          setErrorMessage(
            ar ? "لا يمكن تعديل الملف أثناء وضع المعاينة." : "Modification désactivée en mode impersonation."
          );
        } else {
          setErrorMessage(
            ar ? "تعذر حفظ الملف. تحقق من صحة الحقول وأعد المحاولة." : "Impossible d'enregistrer. Veuillez vérifier les champs."
          );
        }
        setState("error");
        return;
      }

      setState("done");
      router.refresh();
    } catch {
      setErrorMessage(
        ar ? "حدث خطأ في الاتصال. يرجى المحاولة مجدداً." : "Erreur réseau lors de l'enregistrement. Veuillez réessayer."
      );
      setState("error");
    }
  }

  return (
    <form onSubmit={submit} aria-busy={state === "saving"} className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Prénom */}
        <div>
          <label htmlFor="learner-firstName" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            {ar ? "الاسم الشخصي" : "Prénom"}
          </label>
          <input
            id="learner-firstName"
            name="firstName"
            defaultValue={values.firstName}
            required
            maxLength={80}
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-200/80 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#082D55] transition-all"
          />
        </div>

        {/* Nom */}
        <div>
          <label htmlFor="learner-lastName" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            {ar ? "اللقب العائلي" : "Nom de famille"}
          </label>
          <input
            id="learner-lastName"
            name="lastName"
            defaultValue={values.lastName}
            required
            maxLength={80}
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-200/80 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#082D55] transition-all"
          />
        </div>

        {/* Pays */}
        <div>
          <label htmlFor="learner-country" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            {ar ? "الدولة" : "Pays de résidence"}
          </label>
          <input
            id="learner-country"
            name="country"
            defaultValue={values.country}
            required
            maxLength={80}
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-200/80 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#082D55] transition-all"
          />
        </div>

        {/* Gouvernorat */}
        <div>
          <label htmlFor="learner-governorate" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            {ar ? "الولاية" : "Gouvernorat"}
          </label>
          <select
            id="learner-governorate"
            name="governorate"
            defaultValue={values.governorate}
            required
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-200/80 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#082D55] transition-all"
          >
            {GOVERNORATES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </div>

        {/* Ville */}
        <div>
          <label htmlFor="learner-city" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            {ar ? "المدينة / المعتمدية" : "Ville"}
          </label>
          <input
            id="learner-city"
            name="city"
            defaultValue={values.city}
            required
            maxLength={120}
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-200/80 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#082D55] transition-all"
          />
        </div>

        {/* Langue préférée */}
        <div>
          <label htmlFor="learner-preferredLocale" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            {ar ? "لغة الواجهة المفضلة" : "Langue préférée"}
          </label>
          <select
            id="learner-preferredLocale"
            name="preferredLocale"
            defaultValue={values.preferredLocale}
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-200/80 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#082D55] transition-all"
          >
            <option value="fr">Français (FR)</option>
            <option value="ar">العربية (AR)</option>
          </select>
        </div>

        {/* Niveau d'étude */}
        <div>
          <label htmlFor="learner-educationLevel" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            {ar ? "المستوى الدراسي / المهني" : "Niveau d'étude ou qualification"}
          </label>
          <input
            id="learner-educationLevel"
            name="educationLevel"
            defaultValue={values.educationLevel}
            required
            maxLength={120}
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-200/80 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#082D55] transition-all"
          />
        </div>

        {/* Institution */}
        <div>
          <label htmlFor="learner-institutionName" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            {ar ? "المؤسسة التعليمية أو المهنية" : "Institution / École de rattachement"}
          </label>
          <input
            id="learner-institutionName"
            name="institutionName"
            defaultValue={values.institutionName}
            required
            maxLength={160}
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-200/80 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#082D55] transition-all"
          />
        </div>
      </div>

      {/* Action Footer */}
      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] sm:static z-10 -mx-2 px-2 py-3 sm:mx-0 sm:px-0 sm:py-0 sm:pt-4 border-t border-[#DFE5EE] bg-white/95 backdrop-blur-sm sm:bg-transparent flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <button
          type="submit"
          disabled={state === "saving"}
          className="min-h-[44px] w-full sm:w-auto py-2.5 px-6 bg-[#2559D6] hover:bg-[#1745B8] active:scale-[0.97] text-white text-sm font-semibold rounded-[8px] transition-all duration-150 disabled:opacity-50"
        >
          {state === "saving"
            ? ar
              ? "جارٍ الحفظ..."
              : "Enregistrement..."
            : ar
            ? "حفظ التغييرات"
            : "Enregistrer les modifications"}
        </button>

        {state === "done" && (
          <span className="text-xs font-semibold text-[#14765A] bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 rounded-[8px]" role="status">
            {ar ? "تم حفظ التعديلات بنجاح." : "Modifications enregistrées avec succès."}
          </span>
        )}

        {state === "error" && (
          <span className="text-xs font-semibold text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 rounded-[8px]" role="alert">
            {errorMessage}
          </span>
        )}
      </div>
    </form>
  );
}
