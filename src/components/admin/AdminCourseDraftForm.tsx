"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ChevronDown, Save } from "lucide-react";
import type { Locale } from "@/types";
import { AdminCourseBilingualField } from "@/components/admin/AdminCourseBilingualField";
import { extractApiErrors, slugifyCourseTitle } from "@/components/admin/AdminCourseStudioUtils";
import "@/components/admin/AdminCourseStudio.css";

export function AdminCourseDraftForm({ locale, actor }: { locale: Locale; actor: string }) {
  const ar = locale === "ar";
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);

  const [titleFr, setTitleFr] = useState("");
  const [titleAr, setTitleAr] = useState("");
  const [summaryFr, setSummaryFr] = useState("");
  const [summaryAr, setSummaryAr] = useState("");
  const [customSlug, setCustomSlug] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");

  const draftKey = `studio:${actor}:new`;
  const [stored, setStored] = useState(false);
  const [localError, setLocalError] = useState(false);
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const timer = setTimeout(() => {
      try {
        const data = JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
        if (!data) return;
        setTitleFr(data.titleFr ?? "");
        setTitleAr(data.titleAr ?? "");
        setSummaryFr(data.summaryFr ?? "");
        setSummaryAr(data.summaryAr ?? "");
        setCustomSlug(data.customSlug ?? null);
        for (const name of ["trainerName", "category", "duration", "mode"]) {
          const control = form.elements.namedItem(name);
          if ((control instanceof HTMLInputElement || control instanceof HTMLSelectElement) && typeof data[name] === "string") {
            control.value = data[name];
          }
        }
        setStored(true);
      } catch { setLocalError(true); }
    }, 0);
    return () => clearTimeout(timer);
  }, [draftKey]);

  function storeDraft(form: HTMLFormElement, field: string) {
    const data = Object.fromEntries(new FormData(form));
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({ ...data, customSlug: field === "slug" ? data.slug : customSlug }));
      setStored(true);
    } catch { setLocalError(true); }
  }

  const generatedSlug = slugifyCourseTitle(titleFr);
  const slug = customSlug ?? generatedSlug;

  function focusFirstError(errors: Record<string, string>) {
    const firstKey = Object.keys(errors)[0];
    if (!firstKey || !formRef.current) return;
    if (firstKey === "slug") setAdvancedOpen(true);
    requestAnimationFrame(() => {
      const target = formRef.current?.querySelector<HTMLElement>(`[name="${firstKey}"]`);
      target?.focus();
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    setFormError("");

    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim();

    const localErrors: Record<string, string> = {};
    if (titleFr.trim().length < 3) {
      localErrors.titleFr = ar ? "أدخل العنوان بالفرنسية (3 أحرف على الأقل)." : "Indiquez un titre en français (3 caractères minimum).";
    }
    if (titleAr.trim().length < 3) {
      localErrors.titleAr = ar ? "أدخل العنوان بالعربية (3 أحرف على الأقل)." : "Indiquez un titre en arabe (3 caractères minimum).";
    }
    if (summaryFr.trim().length < 3) {
      localErrors.summaryFr = ar ? "أدخل ملخصًا موجزًا بالفرنسية." : "Indiquez un résumé en français (3 caractères minimum).";
    }
    if (summaryAr.trim().length < 3) {
      localErrors.summaryAr = ar ? "أدخل ملخصًا موجزًا بالعربية." : "Indiquez un résumé en arabe (3 caractères minimum).";
    }
    if (field("trainerName").length < 2) {
      localErrors.trainerName = ar ? "أدخل اسم المدرّب." : "Indiquez le nom du formateur.";
    }
    if (field("category").length < 2) {
      localErrors.category = ar ? "أدخل موضوع التكوين." : "Indiquez la catégorie de la formation.";
    }
    const resolvedSlug = (customSlug ?? slugifyCourseTitle(titleFr)).trim();
    if (!/^[a-z0-9-]{3,120}$/.test(resolvedSlug)) {
      localErrors.slug = ar
        ? "الرابط يحتاج إلى 3 أحرف لاتينية صغيرة أو أرقام أو شرطات على الأقل."
        : "L’adresse web doit contenir au moins 3 lettres minuscules, chiffres ou tirets.";
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setFormError(ar ? "يرجى تصحيح الحقول المحددة." : "Veuillez compléter les champs signalés.");
      focusFirstError(localErrors);
      return;
    }

    setWaiting(true);
    const durationNum = Number(field("duration") || "30");
    try {
      const response = await fetch("/api/admin/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: resolvedSlug,
          titleFr: titleFr.trim(),
          titleAr: titleAr.trim(),
          summaryFr: summaryFr.trim(),
          summaryAr: summaryAr.trim(),
          descriptionFr: summaryFr.trim(),
          descriptionAr: summaryAr.trim(),
          category: field("category"),
          trainerName: field("trainerName"),
          durationMinutes: Number.isFinite(durationNum) && durationNum > 0 ? durationNum : 30,
          mode: field("mode") || "online",
          priceMillimes: 0,
          objectives: { fr: [], ar: [] },
          published: false,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const extracted = extractApiErrors(result, locale);
        setFieldErrors(extracted.fieldErrors);
        setFormError(extracted.formError);
        setWaiting(false);
        focusFirstError(extracted.fieldErrors);
        return;
      }
      try { sessionStorage.removeItem(draftKey); } catch { /* The server draft already exists. */ }
      router.replace(`/${locale}/admin/courses/editor/${result.course.id}?section=programme`);
    } catch {
      setFormError(ar ? "تعذّر الاتصال. أعد المحاولة." : "Connexion interrompue. Réessayez.");
      setWaiting(false);
    }
  }

  return (
    <form ref={formRef} className="admin-course-form space-y-5" onSubmit={submit} noValidate
      onChange={event => {
        const target: EventTarget = event.target;
        storeDraft(event.currentTarget, target instanceof HTMLInputElement ? target.name : "");
      }}>
      <div role="status" className="text-xs text-slate-600">
        {localError ? ar ? "الحفظ المحلي غير متاح." : "Copie locale indisponible."
          : stored ? ar ? "تم الحفظ في علامة التبويب هذه" : "Enregistré dans cet onglet" : null}
      </div>
      <AdminCourseBilingualField
        locale={locale}
        nameFr="titleFr"
        nameAr="titleAr"
        labelFr={ar ? "العنوان (بالفرنسية)" : "Titre en français"}
        labelAr={ar ? "العنوان (بالعربية)" : "Titre en arabe"}
        required
        minLength={3}
        maxLength={180}
        valueFr={titleFr}
        valueAr={titleAr}
        onChangeFr={(v) => {
          setTitleFr(v);
          setFieldErrors((e) => ({ ...e, titleFr: "" }));
        }}
        onChangeAr={(v) => {
          setTitleAr(v);
          setFieldErrors((e) => ({ ...e, titleAr: "" }));
        }}
        errorFr={fieldErrors.titleFr}
        errorAr={fieldErrors.titleAr}
      />

      <AdminCourseBilingualField
        locale={locale}
        nameFr="summaryFr"
        nameAr="summaryAr"
        type="textarea"
        rows={3}
        labelFr={ar ? "ماذا سيتعلّم المشاركون؟ (بالفرنسية)" : "Que sauront faire les participants ? (FR)"}
        labelAr={ar ? "ماذا سيتعلّم المشاركون؟ (بالعربية)" : "Que sauront faire les participants ? (AR)"}
        required
        minLength={3}
        maxLength={500}
        valueFr={summaryFr}
        valueAr={summaryAr}
        onChangeFr={(v) => {
          setSummaryFr(v);
          setFieldErrors((e) => ({ ...e, summaryFr: "" }));
        }}
        onChangeAr={(v) => {
          setSummaryAr(v);
          setFieldErrors((e) => ({ ...e, summaryAr: "" }));
        }}
        errorFr={fieldErrors.summaryFr}
        errorAr={fieldErrors.summaryAr}
      />

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "اسم المدرّب" : "Nom du formateur"}</span>
          <input
            name="trainerName"
            className={fieldErrors.trainerName ? "studio-input is-invalid" : "studio-input"}
            minLength={2}
            maxLength={120}
            required
            aria-invalid={Boolean(fieldErrors.trainerName) || undefined}
            onChange={() => setFieldErrors((e) => ({ ...e, trainerName: "" }))}
          />
          {fieldErrors.trainerName ? <p role="alert" className="studio-field-error">{fieldErrors.trainerName}</p> : null}
        </label>

        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "موضوع التكوين" : "Thème de la formation"}</span>
          <input
            name="category"
            className={fieldErrors.category ? "studio-input is-invalid" : "studio-input"}
            minLength={2}
            maxLength={80}
            required
            aria-invalid={Boolean(fieldErrors.category) || undefined}
            onChange={() => setFieldErrors((e) => ({ ...e, category: "" }))}
          />
          {fieldErrors.category ? <p role="alert" className="studio-field-error">{fieldErrors.category}</p> : null}
        </label>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "المدة التقريبية بالدقائق" : "Durée estimée (minutes)"}</span>
          <input
            name="duration"
            type="number"
            min={1}
            max={100000}
            defaultValue="30"
            className={fieldErrors.durationMinutes ? "studio-input is-invalid" : "studio-input"}
            required
          />
          {fieldErrors.durationMinutes ? <p role="alert" className="studio-field-error">{fieldErrors.durationMinutes}</p> : null}
        </label>

        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "طريقة التكوين" : "Modalité"}</span>
          <select name="mode" defaultValue="online" className="studio-input">
            <option value="online">{ar ? "عن بُعد" : "En ligne"}</option>
            <option value="hybrid">{ar ? "مدمج" : "Hybride"}</option>
            <option value="onsite">{ar ? "حضوري" : "Présentiel"}</option>
          </select>
        </label>
      </div>

      <details
        open={advancedOpen || Boolean(fieldErrors.slug)}
        onToggle={(e) => setAdvancedOpen((e.currentTarget as HTMLDetailsElement).open)}
        className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3"
      >
        <summary className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 cursor-pointer list-none">
          <span>{ar ? "إعدادات متقدمة (عنوان الرابط)" : "Avancé (adresse web de la formation)"}</span>
          <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
        </summary>
        <div className="mt-3 grid gap-1.5">
          <label htmlFor="draft-course-slug" className="text-xs font-semibold text-slate-700">
            {ar ? "عنوان الرابط" : "Adresse de la formation"}
          </label>
          <input
            id="draft-course-slug"
            name="slug"
            dir="ltr"
            lang="fr"
            minLength={3}
            maxLength={120}
            pattern="[a-z0-9\-]+"
            value={slug}
            onChange={(e) => {
              setCustomSlug(e.target.value);
              setFieldErrors((err) => ({ ...err, slug: "" }));
            }}
            className={fieldErrors.slug ? "studio-input is-invalid" : "studio-input"}
            required
          />
          {fieldErrors.slug ? <p role="alert" className="studio-field-error">{fieldErrors.slug}</p> : null}
        </div>
      </details>

      {formError ? (
        <p className="studio-field-error text-sm" role="alert">
          {formError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
        <p className="text-sm text-slate-600">
          {ar ? "ستنتقل مباشرة إلى إضافة الدروس بعد حفظ المسودة." : "Après l’enregistrement, ajoutez vos premières leçons."}
        </p>
        <button className="btn btn-primary min-h-11 inline-flex items-center gap-2" disabled={waiting}>
          <Save size={16} aria-hidden="true" />
          <span>{waiting ? (ar ? "جارٍ الحفظ…" : "Enregistrement…") : (ar ? "حفظ المسودة والمتابعة" : "Enregistrer le brouillon")}</span>
          <ArrowRight className="rtl:-scale-x-100" size={16} aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}
