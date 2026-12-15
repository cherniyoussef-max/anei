"use client";

import { FormEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/types";
import { AdminCourseBilingualField } from "./AdminCourseBilingualField";
import { extractApiErrors } from "./AdminCourseStudioUtils";

type State = "idle" | "loading" | "done" | "error";

function useAdminSubmit(endpoint: string) {
  const router = useRouter();
  const [state, setState] = useState<State>("idle");
  async function send(payload: unknown, form?: HTMLFormElement) {
    setState("loading");
    const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).catch(() => null);
    setState(response?.ok ? "done" : "error");
    if (response?.ok) { form?.reset(); router.refresh(); }
  }
  return { state, send };
}

function Feedback({ state, locale }: { state: State; locale: Locale }) {
  if (state === "done") return <small className="success-inline">{locale === "ar" ? "تم الحفظ" : "Enregistré"}</small>;
  if (state === "error") return <small className="form-error">{locale === "ar" ? "تعذر الحفظ." : "Enregistrement impossible."}</small>;
  return null;
}

export function AdminWebinarForm({ locale }: { locale: Locale }) {
  const { state, send } = useAdminSubmit("/api/admin/webinars"); const ar = locale === "ar";
  async function submit(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const form = e.currentTarget; const f = new FormData(form); await send({ slug:String(f.get("slug")),titleFr:String(f.get("titleFr")),titleAr:String(f.get("titleAr")),descriptionFr:String(f.get("descriptionFr")),descriptionAr:String(f.get("descriptionAr")),trainerName:String(f.get("trainerName")),startsAt:String(f.get("startsAt")),durationMinutes:Number(f.get("durationMinutes")),meetingUrl:String(f.get("meetingUrl")||"")||null,replayUrl:String(f.get("replayUrl")||"")||null,published:true }, form); }
  return <form className="admin-course-form" onSubmit={submit}><div className="field-row"><label><span>Slug</span><input name="slug" required pattern="[a-z0-9\-]+"/></label><label><span>{ar?"المدرب":"Formateur"}</span><input name="trainerName" required/></label></div><div className="field-row"><label><span>Titre FR</span><input name="titleFr" required/></label><label><span>العنوان AR</span><input name="titleAr" dir="rtl" required/></label></div><div className="field-row"><label><span>Description FR</span><textarea name="descriptionFr" required/></label><label><span>الوصف AR</span><textarea name="descriptionAr" dir="rtl" required/></label></div><div className="field-row"><label><span>{ar?"التاريخ والوقت":"Date et heure"}</span><input name="startsAt" type="datetime-local" required/></label><label><span>{ar?"المدة (دقائق)":"Durée (minutes)"}</span><input name="durationMinutes" type="number" min="15" defaultValue="60" required/></label></div><div className="field-row"><label><span>URL session (optionnel)</span><input name="meetingUrl" type="url" placeholder="https://..."/></label><label><span>URL replay (optionnel)</span><input name="replayUrl" placeholder="/demo/... ou https://..."/></label></div><button className="btn btn-primary" disabled={state==="loading"}>{ar?"إضافة الندوة":"Ajouter le webinaire"}</button><Feedback state={state} locale={locale}/></form>;
}

export function AdminAvsForm({ locale }: { locale: Locale }) {
  const { state, send } = useAdminSubmit("/api/admin/avs"); const ar=locale==="ar";
  async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget;const f=new FormData(form);await send({displayName:String(f.get("displayName")),cityFr:String(f.get("cityFr")),cityAr:String(f.get("cityAr")),specialtyFr:String(f.get("specialtyFr")),specialtyAr:String(f.get("specialtyAr")),availabilityFr:String(f.get("availabilityFr")),availabilityAr:String(f.get("availabilityAr")),bioFr:String(f.get("bioFr")||""),bioAr:String(f.get("bioAr")||""),certified:f.get("certified")==="on",visible:true,image:String(f.get("image")||"")||null},form)}
  return <form className="admin-course-form" onSubmit={submit}><label><span>{ar?"الاسم":"Nom affiché"}</span><input name="displayName" required/></label><div className="field-row"><label><span>Ville FR</span><input name="cityFr" required/></label><label><span>المدينة AR</span><input name="cityAr" dir="rtl" required/></label></div><div className="field-row"><label><span>Spécialité FR</span><input name="specialtyFr" required/></label><label><span>التخصص AR</span><input name="specialtyAr" dir="rtl" required/></label></div><div className="field-row"><label><span>Disponibilité FR</span><input name="availabilityFr" required/></label><label><span>التوفر AR</span><input name="availabilityAr" dir="rtl" required/></label></div><div className="field-row"><label><span>Bio FR</span><textarea name="bioFr"/></label><label><span>السيرة AR</span><textarea name="bioAr" dir="rtl"/></label></div><div className="field-row"><label><span>Photo URL</span><input name="image" type="url"/></label><label className="checkbox-row"><input name="certified" type="checkbox"/><span>{ar?"معتمد من الأكاديمية":"Certifié par l’Académie"}</span></label></div><button className="btn btn-primary" disabled={state==="loading"}>{ar?"إضافة ملف AVS":"Ajouter le profil AVS"}</button><Feedback state={state} locale={locale}/></form>;
}

export function AdminNewsForm({ locale }: { locale: Locale }) {
  const { state, send }=useAdminSubmit("/api/admin/news"); const ar=locale==="ar";
  async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget;const f=new FormData(form);await send({slug:String(f.get("slug")),tagFr:String(f.get("tagFr")),tagAr:String(f.get("tagAr")),titleFr:String(f.get("titleFr")),titleAr:String(f.get("titleAr")),excerptFr:String(f.get("excerptFr")),excerptAr:String(f.get("excerptAr")),contentFr:String(f.get("contentFr")),contentAr:String(f.get("contentAr")),published:true},form)}
  return <form className="admin-course-form" onSubmit={submit}><div className="field-row"><label><span>Slug</span><input name="slug" required pattern="[a-z0-9\-]+"/></label><label><span>Tag FR / AR</span><span className="inline-inputs"><input name="tagFr" required/><input name="tagAr" dir="rtl" required/></span></label></div><div className="field-row"><label><span>Titre FR</span><input name="titleFr" required/></label><label><span>العنوان AR</span><input name="titleAr" dir="rtl" required/></label></div><div className="field-row"><label><span>Extrait FR</span><textarea name="excerptFr" required/></label><label><span>المقتطف AR</span><textarea name="excerptAr" dir="rtl" required/></label></div><div className="field-row"><label><span>Contenu FR</span><textarea name="contentFr" required rows={5}/></label><label><span>المحتوى AR</span><textarea name="contentAr" dir="rtl" required rows={5}/></label></div><button className="btn btn-primary" disabled={state==="loading"}>{ar?"نشر الخبر":"Publier l’actualité"}</button><Feedback state={state} locale={locale}/></form>;
}

export function AdminModuleForm({
  locale,
  courses,
}: {
  locale: Locale;
  courses: Array<{ id: string; title: string }>;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const ar = locale === "ar";
  const [titleFr, setTitleFr] = useState("");
  const [titleAr, setTitleAr] = useState("");
  const [descriptionFr, setDescriptionFr] = useState("");
  const [descriptionAr, setDescriptionAr] = useState("");
  const [state, setState] = useState<State>("idle");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFieldErrors({});
    setFormError("");
    const localErrors: Record<string, string> = {};
    if (titleFr.trim().length < 2) {
      localErrors.titleFr = ar ? "أدخل عنوان الوحدة بالفرنسية." : "Saisissez le titre du module en français.";
    }
    if (titleAr.trim().length < 2) {
      localErrors.titleAr = ar ? "أدخل عنوان الوحدة بالعربية." : "Saisissez le titre du module en arabe.";
    }
    if (Object.keys(localErrors).length) {
      setFieldErrors(localErrors);
      setFormError(ar ? "يرجى إكمال الحقول المطلوبة." : "Veuillez compléter les champs requis.");
      const firstKey = Object.keys(localErrors)[0];
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`[name="${firstKey}"]`)?.focus());
      return;
    }

    const f = new FormData(e.currentTarget);
    setState("loading");
    try {
      const res = await fetch("/api/admin/modules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId: String(f.get("courseId")),
          titleFr: titleFr.trim(),
          titleAr: titleAr.trim(),
          descriptionFr: descriptionFr.trim(),
          descriptionAr: descriptionAr.trim(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const extracted = extractApiErrors(body, locale);
        setFieldErrors(extracted.fieldErrors);
        setFormError(extracted.formError);
        setState("error");
        return;
      }
      setTitleFr("");
      setTitleAr("");
      setDescriptionFr("");
      setDescriptionAr("");
      setState("done");
      router.refresh();
    } catch {
      setFormError(ar ? "تعذّر الاتصال. أعد المحاولة." : "Connexion interrompue. Réessayez.");
      setState("error");
    }
  }

  return (
    <form ref={formRef} className="admin-course-form space-y-4" onSubmit={submit} noValidate>
      {courses.length === 1 ? (
        <input type="hidden" name="courseId" value={courses[0].id} />
      ) : (
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "الدورة" : "Formation"}</span>
          <select name="courseId" required defaultValue="" className="studio-input">
            <option value="" disabled>
              {ar ? "اختر دورة" : "Choisir une formation"}
            </option>
            {courses.map((course) => (
              <option value={course.id} key={course.id}>
                {course.title}
              </option>
            ))}
          </select>
        </label>
      )}

      <AdminCourseBilingualField
        locale={locale}
        nameFr="titleFr"
        nameAr="titleAr"
        labelFr={ar ? "عنوان الوحدة (بالفرنسية)" : "Titre du module (FR)"}
        labelAr={ar ? "عنوان الوحدة (بالعربية)" : "Titre du module (AR)"}
        valueFr={titleFr}
        valueAr={titleAr}
        onChangeFr={setTitleFr}
        onChangeAr={setTitleAr}
        errorFr={fieldErrors.titleFr}
        errorAr={fieldErrors.titleAr}
        required
      />

      <AdminCourseBilingualField
        locale={locale}
        nameFr="descriptionFr"
        nameAr="descriptionAr"
        type="textarea"
        rows={2}
        labelFr={ar ? "وصف الوحدة (بالفرنسية، اختياري)" : "Description (FR, optionnel)"}
        labelAr={ar ? "وصف الوحدة (بالعربية، اختياري)" : "Description (AR, optionnel)"}
        valueFr={descriptionFr}
        valueAr={descriptionAr}
        onChangeFr={setDescriptionFr}
        onChangeAr={setDescriptionAr}
        errorFr={fieldErrors.descriptionFr}
        errorAr={fieldErrors.descriptionAr}
      />

      {formError ? <p role="alert" className="studio-field-error">{formError}</p> : null}

      <div className="flex items-center gap-3">
        <button className="btn btn-primary min-h-11" disabled={state === "loading"}>
          {state === "loading" ? (ar ? "جارٍ الإضافة…" : "Ajout…") : ar ? "إضافة الوحدة" : "Ajouter le module"}
        </button>
        {state === "done" ? <small className="success-inline">{ar ? "تمت إضافة الوحدة." : "Module ajouté."}</small> : null}
      </div>
    </form>
  );
}

export function AdminLessonForm({
  locale,
  courses,
  modules = [],
  onCreated,
}: {
  locale: Locale;
  courses: Array<{ id: string; title: string }>;
  modules?: Array<{ id: string; courseId: string; title: string }>;
  nextPosition?: number;
  onCreated?: (lessonId: string) => void;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const ar = locale === "ar";
  const [titleFr, setTitleFr] = useState("");
  const [titleAr, setTitleAr] = useState("");
  const [state, setState] = useState<State>("idle");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFieldErrors({});
    setFormError("");
    const localErrors: Record<string, string> = {};
    if (titleFr.trim().length < 2) {
      localErrors.titleFr = ar ? "أدخل عنوان الدرس بالفرنسية." : "Saisissez le titre de la leçon en français.";
    }
    if (titleAr.trim().length < 2) {
      localErrors.titleAr = ar ? "أدخل عنوان الدرس بالعربية." : "Saisissez le titre de la leçon en arabe.";
    }
    if (Object.keys(localErrors).length) {
      setFieldErrors(localErrors);
      setFormError(ar ? "أدخل عنوان الدرس باللغتين." : "Renseignez le titre de la leçon en français et en arabe.");
      const firstKey = Object.keys(localErrors)[0];
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`[name="${firstKey}"]`)?.focus());
      return;
    }

    const f = new FormData(e.currentTarget);
    const courseId = String(f.get("courseId"));
    setState("loading");
    try {
      const res = await fetch("/api/admin/lessons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId,
          moduleId: String(f.get("moduleId") || "") || null,
          titleFr: titleFr.trim(),
          titleAr: titleAr.trim(),
          durationSeconds: 0,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.lesson) {
        const extracted = extractApiErrors(body, locale);
        setFieldErrors(extracted.fieldErrors);
        setFormError(extracted.formError);
        setState("error");
        return;
      }

      setState("done");
      if (onCreated) {
        onCreated(body.lesson.id);
        return;
      }
      router.push(`/${locale}/admin/courses/editor/${courseId}/lessons/${body.lesson.id}`);
    } catch {
      setFormError(ar ? "تعذّر الاتصال. أعد المحاولة." : "Connexion interrompue. Réessayez.");
      setState("error");
    }
  }

  return (
    <form ref={formRef} className="admin-course-form space-y-4" onSubmit={submit} noValidate>
      {courses.length === 1 ? (
        <input type="hidden" name="courseId" value={courses[0].id} />
      ) : (
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "الدورة" : "Formation"}</span>
          <select name="courseId" required defaultValue="" className="studio-input">
            <option value="" disabled>
              {ar ? "اختر دورة" : "Choisir une formation"}
            </option>
            {courses.map((course) => (
              <option value={course.id} key={course.id}>
                {course.title}
              </option>
            ))}
          </select>
        </label>
      )}

      <AdminCourseBilingualField
        locale={locale}
        nameFr="titleFr"
        nameAr="titleAr"
        labelFr={ar ? "عنوان الدرس (بالفرنسية)" : "Titre de la leçon (FR)"}
        labelAr={ar ? "عنوان الدرس (بالعربية)" : "Titre de la leçon (AR)"}
        placeholderFr="ex : Observer avant d’interpréter"
        placeholderAr="مثال: الملاحظة قبل التفسير"
        valueFr={titleFr}
        valueAr={titleAr}
        onChangeFr={setTitleFr}
        onChangeAr={setTitleAr}
        errorFr={fieldErrors.titleFr}
        errorAr={fieldErrors.titleAr}
        required
      />

      {modules.length > 0 ? (
        <label className="grid gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{ar ? "الوحدة (اختياري)" : "Module (optionnel)"}</span>
          <select name="moduleId" defaultValue="" className="studio-input">
            <option value="">{ar ? "بدون وحدة" : "Sans module"}</option>
            {modules.map((module) => (
              <option value={module.id} key={module.id}>
                {module.title}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <input type="hidden" name="moduleId" value="" />
      )}

      {formError ? <p role="alert" className="studio-field-error">{formError}</p> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-600">
          {ar
            ? "سيُفتح الدرس مباشرة لإضافة الفيديو والبطاقات والاختبار."
            : "La leçon s’ouvrira aussitôt pour ajouter la vidéo, les fiches et le quiz."}
        </p>
        <button className="btn btn-primary min-h-11" disabled={state === "loading"}>
          {state === "loading" ? (ar ? "جارٍ الإنشاء…" : "Création…") : ar ? "إنشاء وفتح الدرس" : "Ajouter la leçon"}
        </button>
      </div>
    </form>
  );
}
