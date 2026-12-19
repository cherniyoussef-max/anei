"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, X } from "lucide-react";
import type { Locale } from "@/types";
import { extractApiErrors } from "./AdminCourseStudioUtils";

/**
 * Renames a module or lesson in place. The title of the interface language is edited
 * (French interface: French title, Arabic interface: Arabic title). Enter saves, Escape cancels.
 */
export function AdminCourseInlineRename({ locale, endpoint, value, children }: {
  locale: Locale;
  endpoint: string;
  value: string;
  children: ReactNode;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const field = ar ? "titleAr" : "titleFr";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);

  function close() {
    setEditing(false);
    setError("");
    requestAnimationFrame(() => trigger.current?.focus());
  }

  async function save() {
    const next = draft.trim();
    if (next === value.trim()) return close();
    if (next.length < 2) {
      setError(ar ? "العنوان قصير جدًا." : "Titre trop court (2 caractères minimum).");
      return;
    }
    setSaving(true);
    const response = await fetch(endpoint, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [field]: next }),
    }).catch(() => null);
    setSaving(false);
    if (!response?.ok) {
      const body = await response?.json().catch(() => null);
      setError(extractApiErrors(body, locale).fieldErrors[field] ?? extractApiErrors(body, locale).formError);
      return;
    }
    close();
    router.refresh();
  }

  if (!editing) {
    return <span className="studio-inline-rename">
      {children}
      <button type="button" ref={trigger} className="studio-inline-rename-trigger"
        aria-label={ar ? `إعادة تسمية ${value}` : `Renommer ${value}`} title={ar ? "إعادة التسمية" : "Renommer"}
        onClick={() => { setDraft(value); setEditing(true); }}>
        <Pencil size={14} aria-hidden />
      </button>
    </span>;
  }

  return <span className="studio-inline-rename is-editing">
    <input autoFocus value={draft} maxLength={180} disabled={saving} dir={ar ? "rtl" : "ltr"}
      aria-label={ar ? "العنوان الجديد" : "Nouveau titre"} aria-invalid={Boolean(error) || undefined}
      className={error ? "studio-input is-invalid" : "studio-input"}
      onChange={event => setDraft(event.target.value)}
      onKeyDown={event => {
        if (event.key === "Enter") { event.preventDefault(); void save(); }
        if (event.key === "Escape") { event.preventDefault(); close(); }
      }} />
    <button type="button" className="btn btn-primary btn-sm min-h-11 min-w-11" disabled={saving}
      aria-label={ar ? "حفظ العنوان" : "Enregistrer le titre"} onClick={() => void save()}>
      <Check size={16} aria-hidden />
    </button>
    <button type="button" className="btn btn-ghost btn-sm min-h-11 min-w-11" disabled={saving}
      aria-label={ar ? "إلغاء" : "Annuler"} onClick={close}>
      <X size={16} aria-hidden />
    </button>
    {error && <small role="alert" className="studio-field-error">{error}</small>}
  </span>;
}
