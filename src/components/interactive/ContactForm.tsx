"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import { contactFields, contactLimits, contactSchema, invalidContactFields, type ContactField } from "@/lib/contact-form";
import type { Locale } from "@/types";

export function ContactForm({ locale }: { locale: Locale }) {
  const [sending, setSending] = useState(false);
  const [receipt, setReceipt] = useState<string>();
  const [errors, setErrors] = useState<ContactField[]>([]);
  const [problem, setProblem] = useState("");
  const requestId = useRef<string>(undefined);
  const status = useRef<HTMLDivElement>(null);

  const t = (fr: string, ar: string, en: string) => locale === "ar" ? ar : locale === "en" ? en : fr;
  const labels = {
    name: t("Nom complet", "الاسم الكامل", "Full name"),
    email: t("Adresse e-mail", "البريد الإلكتروني", "Email address"),
    subject: t("Sujet", "الموضوع", "Subject"),
    message: t("Message", "الرسالة", "Message"),
  };
  const validation = {
    name: t("Saisissez votre nom complet.", "أدخل اسمك الكامل.", "Enter your full name."),
    email: t("Saisissez une adresse e-mail valide.", "أدخل بريدًا إلكترونيًا صالحًا.", "Enter a valid email address."),
    subject: t("Indiquez un sujet d’au moins 3 caractères.", "أدخل موضوعًا من 3 أحرف على الأقل.", "Enter a subject of at least 3 characters."),
    message: t("Ajoutez au moins 10 caractères pour préciser votre demande.", "اكتب 10 أحرف على الأقل لتوضيح طلبك.", "Add at least 10 characters to describe your request."),
  };

  useEffect(() => {
    if (receipt || problem || errors.length) status.current?.focus();
  }, [errors, problem, receipt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setProblem("");
    const parsed = contactSchema.safeParse({ ...Object.fromEntries(new FormData(event.currentTarget)), locale });
    if (!parsed.success) {
      setErrors(invalidContactFields(parsed.error));
      return;
    }
    setErrors([]);
    setSending(true);
    requestId.current ??= crypto.randomUUID();
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...parsed.data, requestId: requestId.current }),
      });
      const body = await response.json().catch(() => null);
      if (response.ok && typeof body?.id === "string") {
        setReceipt(body.id);
      } else if (response.status === 429) {
        setProblem(t("Trop de tentatives. Patientez quelques minutes avant de réessayer.", "محاولات كثيرة. انتظر بضع دقائق ثم حاول مجددًا.", "Too many attempts. Wait a few minutes, then try again."));
      } else if (response.status === 400 && Array.isArray(body?.fields) && body.fields.length) {
        setErrors(contactFields.filter(field => body.fields.includes(field)));
      } else {
        throw new Error("CONTACT_SUBMISSION_FAILED");
      }
    } catch {
      setProblem(t(
        "L’enregistrement n’a pas pu être confirmé. Votre texte est conservé, vous pouvez réessayer.",
        "تعذّر تأكيد تسجيل الرسالة. بقي نصّك محفوظًا في النموذج، ويمكنك المحاولة مجددًا.",
        "We couldn’t confirm the submission. Your text is still in the form so you can try again.",
      ));
    } finally {
      setSending(false);
    }
  }

  if (receipt) return (
    <div className="anei-contact-receipt" ref={status} tabIndex={-1} role="status">
      <span className="anei-contact-receipt-icon"><Icon name="check" size={24} aria-hidden="true" /></span>
      <h3>{t("Votre message a été reçu", "تمّ استلام رسالتك", "We received your message")}</h3>
      <p>{t("Votre demande est enregistrée auprès de l’équipe ANEI. Gardez cette référence si vous souhaitez faire un suivi.", "سُجّل طلبك لدى فريق الأكاديمية. احتفظ بهذا المرجع إذا أردت متابعة طلبك.", "Your request is recorded with the ANEI team. Keep this reference if you need to follow up.")}</p>
      <dl><dt>{t("Référence", "المرجع", "Reference")}</dt><dd><bdi>{receipt}</bdi></dd></dl>
      <Link href={`/${locale}`}>{t("Retour à l’accueil", "العودة إلى الرئيسية", "Back to home")}</Link>
    </div>
  );

  function renderField(field: ContactField) {
    const invalid = errors.includes(field);
    const id = `contact-${field}`;
    const errorId = `${id}-error`;
    const attributes = {
      id, name: field, required: true, maxLength: contactLimits[field].max,
      "aria-invalid": invalid || undefined,
      "aria-describedby": [field === "message" ? "contact-message-hint" : "", invalid ? errorId : ""].filter(Boolean).join(" ") || undefined,
    };
    return <div className="anei-contact-field" key={field}>
      <label htmlFor={id}>{labels[field]}</label>
      {field === "message" ? <>
        <p id="contact-message-hint">{t("Précisez votre demande sans inclure de dossier médical ni de données identifiant un enfant.", "وضّح طلبك دون إرفاق ملف طبي أو معلومات تحدّد هوية طفل.", "Describe your request without including medical records or information that identifies a child.")}</p>
        <textarea {...attributes} rows={5} />
      </> : <input {...attributes} type={field === "email" ? "email" : "text"}
        autoComplete={field === "email" ? "email" : field === "name" ? "name" : undefined} dir={field === "email" ? "ltr" : undefined} />}
      {invalid && <p className="anei-contact-error-text" id={errorId}>{validation[field]}</p>}
    </div>;
  }

  return (
    <form className="anei-contact-form" noValidate onSubmit={submit} onChange={() => { requestId.current = undefined; }}>
      {(problem || errors.length > 0) && (
        <div className="anei-contact-errors" ref={status} tabIndex={-1} role="alert">
          <strong>{problem || t("Vérifiez les champs indiqués", "راجع الحقول المشار إليها", "Check the fields below")}</strong>
          {errors.length > 0 && <ul>{errors.map(field => <li key={field}><a href={`#contact-${field}`}>{validation[field]}</a></li>)}</ul>}
        </div>
      )}
      <fieldset disabled={sending} aria-busy={sending}>
        <div className="anei-contact-identity">{renderField("name")}{renderField("email")}</div>
        {renderField("subject")}
        {renderField("message")}
        <button className="prototype-primary" type="submit">
          {sending ? t("Enregistrement…", "جارٍ التسجيل…", "Submitting…") : t("Envoyer le message", "إرسال الرسالة", "Send message")}
          <Icon name="arrow" size={17} className="directional-icon" aria-hidden="true" />
        </button>
      </fieldset>
    </form>
  );
}
