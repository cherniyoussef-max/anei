"use client";

import { useEffect, useRef } from "react";
import { Award } from "lucide-react";
import { useStudioSave } from "./AdminCourseAutosave";
import type { Locale } from "@/types";
import { AdminObjectUpload } from "./AdminObjectUpload";
import { AdminCourseBilingualField } from "./AdminCourseBilingualField";
import "./AdminCourseStudio.css";

type CourseValues = {
  id: string;
  updatedAt: Date;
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

export function AdminCourseEditForm({ locale, course, pricing, actor }: {
  locale: Locale; course: CourseValues; pricing: boolean; actor: string;
}) {
  const ar = locale === "ar";
  const formRef = useRef<HTMLFormElement>(null);
  const lines = (raw: string) => raw.split("\n").map(line => line.trim()).filter(Boolean);
  const { values, change, save, feedback, status, fieldErrors } = useStudioSave({
    locale,
    endpoint: `/api/admin/courses/${course.id}`,
    version: course.updatedAt.toISOString(),
    storageKey: `studio:${actor}:course:${course.id}:${pricing ? "pricing" : "information"}`,
    initial: {
      titleFr: course.titleFr, titleAr: course.titleAr, summaryFr: course.summaryFr, summaryAr: course.summaryAr,
      descriptionFr: course.descriptionFr, descriptionAr: course.descriptionAr,
      objectivesFr: course.objectives?.fr?.join("\n") ?? "", objectivesAr: course.objectives?.ar?.join("\n") ?? "",
      category: course.category, trainerName: course.trainerName, level: course.level, mode: course.mode,
      durationMinutes: String(course.durationMinutes), priceTnd: String(course.priceMillimes / 1000),
      isQualifying: Boolean(course.qualifiesForProfessionalPromotion),
      targetType: course.qualifyingTargetType || "AVS",
      targetCategory: course.qualifyingTargetCategory || (course.qualifyingTargetType === "SPECIALIST" ? "ORTHOPHONIE" : "ACCOMPAGNEMENT_AVS"),
      coverImageObjectKey: "",
    },
    payload: v => pricing ? {
      // An empty price is not sent: the server keeps the current price instead of rejecting the save.
      ...(v.priceTnd.trim() ? { priceMillimes: Math.round(Number(v.priceTnd) * 1000) } : {}),
      mode: v.mode,
      qualifiesForProfessionalPromotion: v.isQualifying,
      qualifyingTargetType: v.isQualifying ? v.targetType : null,
      qualifyingTargetCategory: v.isQualifying ? v.targetCategory : null,
    } : {
      titleFr: v.titleFr, titleAr: v.titleAr, summaryFr: v.summaryFr, summaryAr: v.summaryAr,
      descriptionFr: v.descriptionFr, descriptionAr: v.descriptionAr,
      objectives: { fr: lines(v.objectivesFr), ar: lines(v.objectivesAr) },
      category: v.category, trainerName: v.trainerName, level: v.level, durationMinutes: Number(v.durationMinutes),
      ...(v.coverImageObjectKey ? { coverImageObjectKey: v.coverImageObjectKey } : {}),
    },
  });
  // Focus the first invalid field once the errors from a failed submit have rendered
  // (aria-invalid only exists after that render, so focusing right after save() can miss it).
  const focusInvalid = useRef(false);
  useEffect(() => {
    if (!focusInvalid.current) return;
    const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!field) return;
    focusInvalid.current = false;
    field.focus();
  }, [fieldErrors]);
  const { titleFr, titleAr, summaryFr, summaryAr, descriptionFr, descriptionAr, objectivesFr, objectivesAr,
    category, trainerName, mode, level, priceTnd, durationMinutes, targetType, targetCategory, isQualifying } = values;

  return (
    <form
      ref={formRef}
      id="admin-course-information-form"
      className="admin-course-form space-y-6"
      onSubmit={async event => {
        event.preventDefault();
        focusInvalid.current = true;
        if (await save()) focusInvalid.current = false;
      }}
      noValidate
    >
      <div className="admin-form-section-heading">
        <div>
          <strong>{pricing ? (ar ? "شروط التسجيل" : "Conditions d’inscription") : (ar ? "بطاقة الدورة" : "Fiche de formation")}</strong>
          {pricing && <small>{ar ? "اكتب 0 لإتاحة الدورة مجانًا." : "Saisissez 0 pour une formation gratuite."}</small>}
        </div>
        {feedback}
      </div>

      {!pricing && <>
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
        onChangeFr={titleFr => change({ titleFr })}
        onChangeAr={titleAr => change({ titleAr })}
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
        onChangeFr={summaryFr => change({ summaryFr })}
        onChangeAr={summaryAr => change({ summaryAr })}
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
        onChangeFr={descriptionFr => change({ descriptionFr })}
        onChangeAr={descriptionAr => change({ descriptionAr })}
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
          onChangeFr={objectivesFr => change({ objectivesFr })}
          onChangeAr={objectivesAr => change({ objectivesAr })}
          errorFr={fieldErrors.objectivesFr || fieldErrors.objectives}
          errorAr={fieldErrors.objectivesAr}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "الفئة" : "Catégorie"}</span>
          <input
            name="category"
            value={category}
            onChange={(e) => change({ category: e.target.value })}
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
            onChange={(e) => change({ trainerName: e.target.value })}
            className={fieldErrors.trainerName ? "studio-input is-invalid" : "studio-input"}
            aria-invalid={Boolean(fieldErrors.trainerName) || undefined}
            required
          />
          {fieldErrors.trainerName ? <p role="alert" className="studio-field-error">{fieldErrors.trainerName}</p> : null}
        </label>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "مستوى الصعوبة" : "Niveau"}</span>
          <select
            name="level"
            value={level}
            onChange={(e) => change({ level: e.target.value })}
            className="studio-input"
          >
            <option value="beginner">{ar ? "مبتدئ" : "Débutant"}</option>
            <option value="intermediate">{ar ? "متوسط" : "Intermédiaire"}</option>
            <option value="advanced">{ar ? "متقدم" : "Avancé"}</option>
          </select>
        </label>
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "المدة الإجمالية (بالدقائق)" : "Durée estimée (minutes)"}</span>
          <input
            name="durationMinutes"
            type="number"
            min="1"
            value={durationMinutes}
            onChange={(e) => change({ durationMinutes: e.target.value })}
            className={fieldErrors.durationMinutes ? "studio-input is-invalid" : "studio-input"}
            aria-invalid={Boolean(fieldErrors.durationMinutes) || undefined}
            required
          />
          {fieldErrors.durationMinutes ? <p role="alert" className="studio-field-error">{fieldErrors.durationMinutes}</p> : null}
        </label>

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
          onUploaded={coverImageObjectKey => change({ coverImageObjectKey })}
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

      </>}
      {pricing && <>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "الصيغة" : "Modalité"}</span>
          <select
            name="mode"
            value={mode}
            onChange={(e) => change({ mode: e.target.value })}
            className="studio-input"
          >
            <option value="online">{ar ? "عن بُعد" : "En ligne"}</option>
            <option value="hybrid">{ar ? "مدمج" : "Hybride"}</option>
            <option value="onsite">{ar ? "حضوري" : "Présentiel"}</option>
          </select>
        </label>

        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "السعر (بالدينار التونسي)" : "Prix (TND)"}</span>
          <input
            name="priceTnd"
            type="number"
            min="0"
            step="0.001"
            value={priceTnd}
            onChange={(e) => change({ priceTnd: e.target.value })}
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
            onChange={(e) => change({ isQualifying: e.target.checked })}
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
                onChange={(e) => change({ targetType: e.target.value, targetCategory: e.target.value === "AVS" ? "ACCOMPAGNEMENT_AVS" : "ORTHOPHONIE" })}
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
                onChange={(e) => change({ targetCategory: e.target.value })}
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

      </>}
      <div className="admin-form-submit-row">
        <button type="submit" className="btn btn-primary min-h-11" disabled={status === "saving"}>
          {status === "saving"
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
