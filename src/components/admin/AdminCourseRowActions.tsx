"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Trash2 } from "lucide-react";
import type { Locale } from "@/types";
import { extractApiErrors } from "./AdminCourseStudioUtils";

/** Seconds during which a delete can still be cancelled. Nothing is sent to the server before. */
const UNDO_SECONDS = 8;

export function AdminCourseRowActions({ locale, kind, courseId, id, title }: {
  locale: Locale; kind: "modules" | "lessons"; courseId: string; id: string; title: string;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);

  // A delete that is still pending when the row leaves the page (navigation, refresh, tab close)
  // is sent right away so the outline never silently keeps an item the admin removed.
  useEffect(() => {
    const flush = () => {
      if (!timeout.current) return;
      clearTimeout(timeout.current);
      timeout.current = null;
      void fetch(`/api/admin/${kind}/${id}`, { method: "DELETE", keepalive: true }).catch(() => null);
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [kind, id]);

  async function mutate(remove: boolean) {
    timeout.current = null;
    setBusy(true);
    setPending(false);
    setMessage("");
    const response = await fetch(remove ? `/api/admin/${kind}/${id}` : `/api/admin/courses/${courseId}/duplicate`,
      remove ? { method: "DELETE" } : {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, sourceId: id }),
      }).catch(() => null);
    if (response?.ok) {
      if (!remove) setMessage(ar ? "تم إنشاء النسخة" : "Copie créée");
      router.refresh();
    } else {
      setMessage(extractApiErrors(await response?.json().catch(() => null), locale, {
        fr: "Opération impossible. Réessayez.", ar: "تعذّرت العملية. أعد المحاولة.",
      }).formError);
    }
    setBusy(false);
  }

  function scheduleDelete() {
    setMessage("");
    setPending(true);
    requestAnimationFrame(() => undoButton.current?.focus());
    timeout.current = setTimeout(() => void mutate(true), UNDO_SECONDS * 1000);
  }

  function undo() {
    if (timeout.current) clearTimeout(timeout.current);
    timeout.current = null;
    setPending(false);
    setMessage(ar ? "تم إلغاء الحذف" : "Suppression annulée");
    requestAnimationFrame(() => removeButton.current?.focus());
  }

  return <span className="studio-row-actions" data-pending-delete={pending || undefined}>
    <button type="button" className="btn btn-ghost btn-sm min-h-11 min-w-11" disabled={busy || pending}
      title={ar ? "نسخ" : "Dupliquer"} aria-label={ar ? `نسخ ${title}` : `Dupliquer ${title}`} onClick={() => void mutate(false)}>
      <Copy size={16} aria-hidden />
    </button>
    {!pending && <button type="button" ref={removeButton} className="btn btn-ghost btn-sm min-h-11 min-w-11" disabled={busy}
      title={ar ? "حذف" : "Supprimer"} aria-label={ar ? `حذف ${title}` : `Supprimer ${title}`} onClick={scheduleDelete}>
      <Trash2 size={16} aria-hidden />
    </button>}
    {pending && <span role="status" className="studio-undo-toast">
      <span>{kind === "modules" ? (ar ? "حُذفت الوحدة" : "Module supprimé") : (ar ? "حُذف الدرس" : "Leçon supprimée")}</span>
      <button type="button" className="btn btn-secondary btn-sm min-h-11" ref={undoButton} onClick={undo}
        onKeyDown={event => { if (event.key === "Escape") undo(); }}>
        {ar ? "تراجع" : "Annuler"}
      </button>
    </span>}
    {message && <span className="text-xs" role="status">{message}</span>}
  </span>;
}
