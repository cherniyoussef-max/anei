"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Save } from "lucide-react";
import type { Locale } from "@/types";

export function AdminCourseDraftForm({ locale }: { locale: Locale }) {
  const ar = locale === "ar";
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [customSlug, setCustomSlug] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const generatedSlug = title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120).replace(/-$/, "");
  const slug = customSlug ?? generatedSlug;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWaiting(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim();
    const summaryFr = field("summaryFr");
    const summaryAr = field("summaryAr");
    try {
      const response = await fetch("/api/admin/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: field("slug"), titleFr: field("titleFr"), titleAr: field("titleAr"),
          summaryFr, summaryAr, descriptionFr: summaryFr, descriptionAr: summaryAr,
          category: field("category"), trainerName: field("trainerName"),
          durationMinutes: Number(field("duration")), mode: field("mode"), priceMillimes: 0,
          objectives: { fr: [], ar: [] }, published: false,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error === "SLUG_EXISTS"
          ? (ar ? "هذا الرابط مستخدم بالفعل. اختر رابطًا آخر." : "Cette adresse est déjà utilisée. Choisissez-en une autre.")
          : (ar ? "تعذّر حفظ المسودة. راجع الحقول وحاول مجددًا." : "La sauvegarde a échoué. Vérifiez les champs, puis réessayez."));
        setWaiting(false);
        return;
      }
      router.push(`/${locale}/admin/courses/editor/${result.course.id}?section=lessons`);
    } catch {
      setError(ar ? "تعذّر الاتصال. أعد المحاولة." : "Connexion interrompue. Réessayez.");
      setWaiting(false);
    }
  }

  return (
    <form className="admin-course-form" onSubmit={submit}>
      <div className="field-row">
        <label><span>{ar ? "العنوان بالفرنسية" : "Titre en français"}</span><input name="titleFr" lang="fr" dir="ltr" value={title} onChange={(e) => setTitle(e.target.value)} minLength={3} maxLength={180} required /></label>
        <label><span>{ar ? "العنوان بالعربية" : "Titre en arabe"}</span><input name="titleAr" lang="ar" dir="rtl" minLength={3} maxLength={180} required /></label>
      </div>
      <div className="field-row">
        <label><span>{ar ? "ماذا سيتعلّم المشاركون؟ (بالفرنسية)" : "Que sauront faire les participants ? (FR)"}</span><textarea name="summaryFr" lang="fr" dir="ltr" rows={3} minLength={3} maxLength={500} required /></label>
        <label><span>{ar ? "ماذا سيتعلّم المشاركون؟ (بالعربية)" : "Que sauront faire les participants ? (AR)"}</span><textarea name="summaryAr" lang="ar" dir="rtl" rows={3} minLength={3} maxLength={500} required /></label>
      </div>
      <div className="field-row">
        <label><span>{ar ? "اسم المدرّب" : "Nom du formateur"}</span><input name="trainerName" minLength={2} maxLength={120} required /></label>
        <label><span>{ar ? "موضوع التكوين" : "Thème de la formation"}</span><input name="category" minLength={2} maxLength={80} required /></label>
      </div>
      <div className="field-row">
        <label><span>{ar ? "المدة المتوقعة بالدقائق" : "Durée prévue en minutes"}</span><input name="duration" type="number" min={1} max={100000} required /></label>
        <label><span>{ar ? "طريقة التكوين" : "Modalité"}</span><select name="mode"><option value="online">{ar ? "عن بعد" : "En ligne"}</option><option value="hybrid">{ar ? "مدمج" : "Hybride"}</option><option value="onsite">{ar ? "حضوري" : "Présentiel"}</option></select></label>
      </div>
      <label><span>{ar ? "عنوان الرابط" : "Adresse de la formation"}</span><input name="slug" dir="ltr" minLength={3} maxLength={120} pattern="[a-z0-9\-]+" value={slug} onChange={(e) => setCustomSlug(e.target.value)} required /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
        <p className="text-sm text-slate-600">{ar ? "ستفتح صفحة الدروس بعد الحفظ." : "Après l’enregistrement, ajoutez votre première leçon."}</p>
        <button className="btn btn-primary inline-flex gap-2" disabled={waiting}>
          <Save size={16} aria-hidden="true" />
          {waiting ? (ar ? "جارٍ الحفظ…" : "Enregistrement…") : (ar ? "حفظ المسودة" : "Enregistrer le brouillon")}
          <ArrowRight className="rtl:rotate-180" size={16} aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}
