"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Award, CheckCircle2, CloudOff, Loader2, RefreshCw } from "lucide-react";
import type { Locale } from "@/types";
import { AdminObjectUpload } from "./AdminObjectUpload";
import { AdminCourseBilingualField } from "./AdminCourseBilingualField";
import { extractApiErrors } from "./AdminCourseStudioUtils";
import "./AdminCourseStudio.css";

type CourseValues = {
  id: string;
  slug: string;
  titleFr: string;
  titleAr: string;
  summaryFr: string;
  summaryAr: string;
  descriptionFr: string;
  descriptionAr: string;
  category: string;
  trainerName: string;
  durationMinutes: number;
  priceMillimes: number;
  level: string;
  mode: string;
  published: boolean;
  qualifiesForProfessionalPromotion?: boolean | null;
  qualifyingTargetType?: string | null;
  qualifyingTargetCategory?: string | null;
  objectives?: { fr?: string[]; ar?: string[] } | null;
  coverImage?: string | null;
};

type SaveState = "idle" | "saving" | "saved" | "error";

export function AdminCourseEditForm({ locale, course }: { locale: Locale; course: CourseValues }) {
  const ar = locale === "ar";
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [titleFr, setTitleFr] = useState(course.titleFr);
  const [titleAr, setTitleAr] = useState(course.titleAr);
  const [summaryFr, setSummaryFr] = useState(course.summaryFr);
  const [summaryAr, setSummaryAr] = useState(course.summaryAr);
  const [descriptionFr, setDescriptionFr] = useState(course.descriptionFr);
  const [descriptionAr, setDescriptionAr] = useState(course.descriptionAr);
  const [objectivesFr, setObjectivesFr] = useState(course.objectives?.fr?.join("\n") ?? "");
  const [objectivesAr, setObjectivesAr] = useState(course.objectives?.ar?.join("\n") ?? "");
  const [category, setCategory] = useState(course.category);
  const [trainerName, setTrainerName] = useState(course.trainerName);
  const [mode, setMode] = useState(course.mode);
  const [level, setLevel] = useState(course.level);
  const [durationMinutes, setDurationMinutes] = useState(String(course.durationMinutes));
  const [priceTnd, setPriceTnd] = useState((course.priceMillimes / 1000).toString());

  const [isQualifying, setIsQualifying] = useState(Boolean(course.qualifiesForProfessionalPromotion));
  const [targetType, setTargetType] = useState<"AVS" | "SPECIALIST">(
    (course.qualifyingTargetType as "AVS" | "SPECIALIST") || "AVS",
  );
  const [targetCategory, setTargetCategory] = useState(course.qualifyingTargetCategory || "ORTHOPHONIE");

  const trackedSnapshot = JSON.stringify({
    titleFr,
    titleAr,
    summaryFr,
    summaryAr,
    descriptionFr,
    descriptionAr,
    objectivesFr,
    objectivesAr,
    category,
    trainerName,
    mode,
    level,
    durationMinutes,
    priceTnd,
    isQualifying,
    targetType,
    targetCategory,
  });
  const lastCommittedSnapshotRef = useRef(trackedSnapshot);

  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [secondsAgo, setSecondsAgo] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!lastSavedAt) return;
    const interval = setInterval(() => {
      setSecondsAgo(Math.max(1, Math.floor((Date.now() - lastSavedAt) / 1000)));
    }, 1000);
    return () => clearInterval(interval);
  }, [lastSavedAt]);

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  function focusFirstError(errors: Record<string, string>) {
    const firstKey = Object.keys(errors)[0];
    if (!firstKey || !formRef.current) return;
    requestAnimationFrame(() => {
      const target = formRef.current?.querySelector<HTMLElement>(`[name="${firstKey}"]`);
      target?.focus();
    });
  }

  function buildPayload(coverImageObjectKey?: string) {
    const objectiveLines = (raw: string) =>
      raw
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);

    return {
      titleFr: titleFr.trim(),
      titleAr: titleAr.trim(),
      summaryFr: summaryFr.trim(),
      summaryAr: summaryAr.trim(),
      descriptionFr: descriptionFr.trim(),
      descriptionAr: descriptionAr.trim(),
      category: category.trim(),
      trainerName: trainerName.trim(),
      durationMinutes: Number(durationMinutes),
      priceMillimes: Math.round(Number(priceTnd) * 1000),
      level,
      mode,
      objectives: {
        fr: objectiveLines(objectivesFr),
        ar: objectiveLines(objectivesAr),
      },
      qualifiesForProfessionalPromotion: isQualifying,
      qualifyingTargetType: isQualifying ? targetType : null,
      qualifyingTargetCategory: isQualifying ? targetCategory : null,
      ...(coverImageObjectKey ? { coverImageObjectKey } : {}),
    };
  }

  async function saveChanges(options?: { isAutosave?: boolean }) {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    const coverInput = formRef.current?.querySelector<HTMLInputElement>('input[name="coverImageObjectKey"]');
    const coverImageObjectKey = coverInput?.value?.trim() || "";

    setSaveState("saving");
    setFormError("");
    if (!options?.isAutosave) setFieldErrors({});

    try {
      const res = await fetch(`/api/admin/courses/${course.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload(coverImageObjectKey)),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const extracted = extractApiErrors(body, locale);
        setFieldErrors(extracted.fieldErrors);
        setFormError(extracted.formError);
        setSaveState("error");
        if (!options?.isAutosave) {
          focusFirstError(extracted.fieldErrors);
        }
        return false;
      }

      lastCommittedSnapshotRef.current = trackedSnapshot;
      setFieldErrors({});
      setFormError("");
      setDirty(false);
      setSaveState("saved");
      setLastSavedAt(Date.now());
      setSecondsAgo(1);
      if (!options?.isAutosave) {
        router.refresh();
      }
      return true;
    } catch {
      setSaveState("error");
      setFormError(ar ? "تعذّر الاتصال بالخادم. أعد المحاولة." : "Connexion interrompue. Réessayez.");
      return false;
    }
  }

  function scheduleAutosave() {
    setDirty(true);
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      void saveChanges({ isAutosave: true });
    }, 1200);
  }

  // Trigger autosave only when controlled values actually change from last committed state
  useEffect(() => {
    if (trackedSnapshot === lastCommittedSnapshotRef.current) {
      return;
    }
    scheduleAutosave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackedSnapshot]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await saveChanges({ isAutosave: false });
  }

  const savedLabel =
    secondsAgo <= 1
      ? ar
        ? "تم الحفظ الآن"
        : "Enregistré à l’instant"
      : ar
      ? `تم الحفظ · منذ ${secondsAgo} ث`
      : `Enregistré · il y a ${secondsAgo} s`;

  return (
    <form
      ref={formRef}
      id="admin-course-information-form"
      className="admin-course-form space-y-6"
      onSubmit={submit}
      noValidate
    >
      <div className="admin-form-section-heading">
        <div>
          <strong>{ar ? "الهوية والوعد" : "Identité et promesse"}</strong>
          <small>
            {ar
              ? "تظهر هذه المعلومات في الكتالوج وصفحة الدورة."
              : "Ces informations structurent le catalogue et la page publique."}
          </small>
        </div>

        <div className="flex items-center gap-2" aria-live="polite">
          {saveState === "saving" ? (
            <span className="studio-autosave-pill is-saving">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>{ar ? "جارٍ الحفظ…" : "Enregistrement…"}</span>
            </span>
          ) : saveState === "saved" ? (
            <span className="studio-autosave-pill is-saved">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{savedLabel}</span>
            </span>
          ) : saveState === "error" ? (
            <button
              type="button"
              onClick={() => void saveChanges({ isAutosave: false })}
              className="studio-autosave-pill is-error cursor-pointer"
            >
              <CloudOff className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{ar ? "لم يُحفظ، أعد المحاولة" : "Non enregistré, réessayer"}</span>
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : dirty ? (
            <span className="studio-autosave-pill">{ar ? "تغييرات غير محفوظة" : "Brouillon modifié"}</span>
          ) : null}
        </div>
      </div>

      <AdminCourseBilingualField
        locale={locale}
        nameFr="titleFr"
        nameAr="titleAr"
        labelFr={ar ? "العنوان (بالفرنسية)" : "Titre (FR)"}
        labelAr={ar ? "العنوان (بالعربية)" : "Titre (AR)"}
        required
        minLength={3}
        maxLength={180}
        valueFr={titleFr}
        valueAr={titleAr}
        onChangeFr={setTitleFr}
        onChangeAr={setTitleAr}
        errorFr={fieldErrors.titleFr}
        errorAr={fieldErrors.titleAr}
      />

      <AdminCourseBilingualField
        locale={locale}
        nameFr="summaryFr"
        nameAr="summaryAr"
        type="textarea"
        rows={3}
        labelFr={ar ? "الملخص (بالفرنسية)" : "Résumé (FR)"}
        labelAr={ar ? "الملخص (بالعربية)" : "Résumé (AR)"}
        required
        minLength={3}
        maxLength={500}
        valueFr={summaryFr}
        valueAr={summaryAr}
        onChangeFr={setSummaryFr}
        onChangeAr={setSummaryAr}
        errorFr={fieldErrors.summaryFr}
        errorAr={fieldErrors.summaryAr}
      />

      <AdminCourseBilingualField
        locale={locale}
        nameFr="descriptionFr"
        nameAr="descriptionAr"
        type="textarea"
        rows={5}
        labelFr={ar ? "الوصف الكامل (بالفرنسية)" : "Description complète (FR)"}
        labelAr={ar ? "الوصف الكامل (بالعربية)" : "Description complète (AR)"}
        required
        minLength={3}
        maxLength={10000}
        valueFr={descriptionFr}
        valueAr={descriptionAr}
        onChangeFr={setDescriptionFr}
        onChangeAr={setDescriptionAr}
        errorFr={fieldErrors.descriptionFr}
        errorAr={fieldErrors.descriptionAr}
      />

      <div id="objectives">
        <AdminCourseBilingualField
          locale={locale}
          nameFr="objectivesFr"
          nameAr="objectivesAr"
          type="textarea"
          rows={4}
          labelFr={ar ? "أهداف التعلّم (بالفرنسية)" : "Objectifs d’apprentissage (FR)"}
          labelAr={ar ? "أهداف التعلّم (بالعربية)" : "Objectifs d’apprentissage (AR)"}
          placeholderFr={ar ? "هدف واحد في كل سطر" : "Un objectif par ligne"}
          placeholderAr={ar ? "هدف واحد في كل سطر" : "Un objectif par ligne"}
          valueFr={objectivesFr}
          valueAr={objectivesAr}
          onChangeFr={setObjectivesFr}
          onChangeAr={setObjectivesAr}
          errorFr={fieldErrors.objectivesFr || fieldErrors.objectives}
          errorAr={fieldErrors.objectivesAr}
        />
      </div>

      <div className="admin-form-section-heading">
        <div>
          <strong>{ar ? "إعدادات العرض" : "Paramètres de l’offre"}</strong>
          <small>
            {ar
              ? "حدّد التصنيف والصيغة والسعر والمكوّن."
              : "Définissez le classement, la modalité, le prix et le formateur."}
          </small>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "الفئة" : "Catégorie"}</span>
          <input
            name="category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className={fieldErrors.category ? "studio-input is-invalid" : "studio-input"}
            aria-invalid={Boolean(fieldErrors.category) || undefined}
            required
          />
          {fieldErrors.category ? <p role="alert" className="studio-field-error">{fieldErrors.category}</p> : null}
        </label>

        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "المدرّب" : "Formateur"}</span>
          <input
            name="trainerName"
            value={trainerName}
            onChange={(e) => setTrainerName(e.target.value)}
            className={fieldErrors.trainerName ? "studio-input is-invalid" : "studio-input"}
            aria-invalid={Boolean(fieldErrors.trainerName) || undefined}
            required
          />
          {fieldErrors.trainerName ? <p role="alert" className="studio-field-error">{fieldErrors.trainerName}</p> : null}
        </label>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "الصيغة" : "Modalité"}</span>
          <select
            name="mode"
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            className="studio-input"
          >
            <option value="online">{ar ? "عن بُعد" : "En ligne"}</option>
            <option value="hybrid">{ar ? "مدمج" : "Hybride"}</option>
            <option value="onsite">{ar ? "حضوري" : "Présentiel"}</option>
          </select>
        </label>

        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "مستوى الصعوبة" : "Niveau"}</span>
          <select
            name="level"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            className="studio-input"
          >
            <option value="beginner">{ar ? "مبتدئ" : "Débutant"}</option>
            <option value="intermediate">{ar ? "متوسط" : "Intermédiaire"}</option>
            <option value="advanced">{ar ? "متقدم" : "Avancé"}</option>
          </select>
        </label>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "المدة الإجمالية (بالدقائق)" : "Durée estimée (minutes)"}</span>
          <input
            name="durationMinutes"
            type="number"
            min="1"
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(e.target.value)}
            className={fieldErrors.durationMinutes ? "studio-input is-invalid" : "studio-input"}
            aria-invalid={Boolean(fieldErrors.durationMinutes) || undefined}
            required
          />
          {fieldErrors.durationMinutes ? <p role="alert" className="studio-field-error">{fieldErrors.durationMinutes}</p> : null}
        </label>

        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "السعر (بالدينار التونسي)" : "Prix (TND)"}</span>
          <input
            name="priceTnd"
            type="number"
            min="0"
            step="0.001"
            value={priceTnd}
            onChange={(e) => setPriceTnd(e.target.value)}
            className={fieldErrors.priceMillimes ? "studio-input is-invalid" : "studio-input"}
            aria-invalid={Boolean(fieldErrors.priceMillimes) || undefined}
            required
          />
          {fieldErrors.priceMillimes ? <p role="alert" className="studio-field-error">{fieldErrors.priceMillimes}</p> : null}
        </label>
      </div>

      {/* Qualification section */}
      <div
        className={`rounded-lg border p-3.5 ${
          isQualifying ? "border-blue-200 bg-blue-50/60" : "border-slate-200 bg-slate-50"
        }`}
      >
        <label className="flex items-center gap-2.5 cursor-pointer text-[13px] font-bold text-slate-900 min-h-9">
          <input
            type="checkbox"
            checked={isQualifying}
            onChange={(e) => setIsQualifying(e.target.checked)}
            className="h-4 w-4 accent-blue-600"
          />
          <Award className="h-4 w-4 text-blue-700 flex-none" aria-hidden="true" />
          <span>
            {ar
              ? "دورة مؤهلة للاعتماد المهني ANEI (ترقية مرافقي الحياة المدرسية والأخصائيين)"
              : "Formation qualifiante pour l’agrément professionnel ANEI"}
          </span>
        </label>
        {isQualifying && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 ps-6">
            <label className="grid gap-1">
              <span className="text-xs font-semibold text-slate-800">
                {ar ? "نوع الاعتماد المستهدف" : "Corps de métier cible"}
              </span>
              <select
                className="studio-input"
                value={targetType}
                onChange={(e) => setTargetType(e.target.value as "AVS" | "SPECIALIST")}
              >
                <option value="AVS">{ar ? "مرافق حياة مدرسية (AVS)" : "Accompagnant Scolaire (AVS)"}</option>
                <option value="SPECIALIST">{ar ? "أخصائي مرخص (Spécialiste)" : "Spécialiste Paramédical / Thérapeute"}</option>
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-xs font-semibold text-slate-800">
                {ar ? "التخصص الدقيق" : "Discipline / Spécialité requise"}
              </span>
              <select
                className="studio-input"
                value={targetCategory}
                onChange={(e) => setTargetCategory(e.target.value)}
              >
                {targetType === "AVS" ? (
                  <>
                    <option value="ACCOMPAGNEMENT_AVS">{ar ? "مرافقة عامة في الوسط المدرسي" : "Accompagnement scolaire généraliste"}</option>
                    <option value="AVS_AUTISME">{ar ? "مرافقة متخصصة في التوحد TSA" : "Accompagnement TSA / Autisme"}</option>
                    <option value="AVS_DYS">{ar ? "مرافقة صعوبات التعلم DYS / TDAH" : "Accompagnement DYS & TDAH"}</option>
                  </>
                ) : (
                  <>
                    <option value="ORTHOPHONIE">{ar ? "تقويم النطق" : "Orthophonie"}</option>
                    <option value="PSYCHOLOGIE">{ar ? "علم النفس المدرسي" : "Psychologie & Neuropsychologie"}</option>
                    <option value="ERGOTHERAPIE">{ar ? "العلاج الوظيفي" : "Ergothérapie"}</option>
                    <option value="PSYCHOMOTRICITE">{ar ? "العلاج الحركي" : "Psychomotricité"}</option>
                    <option value="PEDOPSYCHIATRIE">{ar ? "الطب النفسي للأطفال" : "Pédopsychiatrie"}</option>
                    <option value="ORTHOPEDAGOGIE">{ar ? "التربية المختصة" : "Orthopédagogie"}</option>
                  </>
                )}
              </select>
            </label>
          </div>
        )}
      </div>

      <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
        {course.coverImage ? (
          <p className="text-xs text-slate-600">
            {ar ? "صورة الغلاف الحالية مهيأة." : "Une image de couverture est déjà configurée."}
          </p>
        ) : null}
        <AdminObjectUpload
          locale={locale}
          name="coverImageObjectKey"
          category="course"
          accept="image/jpeg,image/png,image/webp"
          labelFr="Remplacer l’image de couverture (JPG, PNG, WebP · max 25 Mo)"
          labelAr="تغيير صورة الغلاف (JPG، PNG، WebP · الحد الأقصى 25 ميغابايت)"
        />
      </div>

      <details className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
        <summary className="text-xs font-semibold text-slate-700 cursor-pointer">
          {ar ? "خيارات متقدمة (عنوان الصفحة)" : "Avancé (adresse de la formation)"}
        </summary>
        <p className="mt-2 text-xs text-slate-600">
          {ar ? "عنوان الصفحة العامة:" : "Adresse publique :"}{" "}
          <code dir="ltr" className="text-slate-900 font-semibold">/formations/{course.slug}</code>
        </p>
      </details>

      {formError ? (
        <p role="alert" className="studio-field-error text-sm">
          {formError}
        </p>
      ) : null}

      <div className="admin-form-submit-row">
        <button type="submit" className="btn btn-primary min-h-11" disabled={saveState === "saving"}>
          {saveState === "saving"
            ? ar
              ? "جارٍ الحفظ…"
              : "Enregistrement…"
            : ar
            ? "حفظ التعديلات"
            : "Enregistrer les modifications"}
        </button>
      </div>
    </form>
  );
}
