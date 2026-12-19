"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/types";
import { extractApiErrors } from "./AdminCourseStudioUtils";

type Fields = Record<string, string | number | boolean>;
type Status = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";

export function useStudioSave<T extends Fields>({
  initial, version, storageKey, endpoint, payload, locale,
}: {
  initial: T;
  version: string;
  storageKey: string;
  endpoint: string;
  payload: (values: T) => object;
  locale: Locale;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const revision = useRef(version);
  const latest = useRef(values);
  const committed = useRef(values);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const conflict = useRef(false);
  const [unavailable, setUnavailable] = useState(false);

  function remember() {
    try {
      if (latest.current === committed.current) sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, JSON.stringify({ version: revision.current, values: latest.current }));
    } catch { setUnavailable(true); }
  }

  function change(patch: Partial<T>) {
    latest.current = { ...latest.current, ...patch };
    setValues(latest.current);
    remember();
    if (!conflict.current) setStatus("dirty");
  }

  function markConflict() {
    conflict.current = true;
    setStatus("conflict");
    setError(ar ? "تغيّرت النسخة المحفوظة. احتفظ بنصّك وراجع النسخة الجديدة قبل المتابعة."
      : "La version enregistrée a changé. Copiez vos modifications et consultez la nouvelle version avant de continuer.");
  }

  useLayoutEffect(() => {
    // Restore after hydration, never submit an old draft against a newer server version.
    let mounted = true;
    queueMicrotask(() => {
      if (!mounted || latest.current !== committed.current) return;
      try {
        const draft = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
        if (!draft?.values || !Object.keys(committed.current).every(key =>
          typeof draft.values[key] === typeof committed.current[key])) return;
        revision.current = draft.version;
        change(draft.values);
        if (draft.version !== version) markConflict();
      } catch { setUnavailable(true); }
    });
    return () => { mounted = false; };
    // The parent keys this editor by entity and section. Refreshes keep edits intact.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  async function drain() {
    while (latest.current !== committed.current && !conflict.current) {
      const submitted = latest.current;
      setStatus("saving");
      setError("");
      try {
        const response = await fetch(endpoint, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", "If-Match": `"${revision.current}"` },
          body: JSON.stringify(payload(submitted)),
        });
        const result = await response.json();
        if (response.status === 412) { markConflict(); return false; }
        if (!response.ok) {
          if (submitted !== latest.current) continue;
          const errors = extractApiErrors(result, locale);
          setFieldErrors(errors.fieldErrors);
          setError(errors.formError);
          setStatus("error");
          return false;
        }
        revision.current = result.version ?? result.course.updatedAt;
        committed.current = submitted;
        setFieldErrors({});
        remember();
      } catch {
        setStatus("error");
        setError(ar ? "تعذّر الحفظ. أعد المحاولة." : "Enregistrement interrompu. Réessayez.");
        return false;
      }
    }
    if (conflict.current) return false;
    setStatus("saved");
    router.refresh();
    return true;
  }

  function save() {
    if (!inFlight.current) inFlight.current = drain().finally(() => { inFlight.current = null; });
    return inFlight.current;
  }

  useEffect(() => {
    if (status !== "dirty") return;
    const timer = setTimeout(() => void save(), 900);
    return () => clearTimeout(timer);
    // Only typing resets the debounce.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, status]);

  useEffect(() => {
    function follow(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (!link || link.target || link.origin !== location.origin || link.getAttribute("href")?.startsWith("#")) return;
      if (latest.current === committed.current) return;
      event.preventDefault();
      void save().then(ok => { if (ok) router.push(link.pathname + link.search + link.hash); });
    }
    function warn(event: BeforeUnloadEvent) {
      if (latest.current !== committed.current) event.preventDefault();
    }
    document.addEventListener("click", follow, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("click", follow, true);
      window.removeEventListener("beforeunload", warn);
    };
  });

  const feedback = <div className="flex flex-wrap items-center gap-2 text-xs" aria-live="polite">
    {status === "dirty" && <span>{ar ? "تغييرات غير محفوظة" : "Modifications en attente"}</span>}
    {status === "saving" && <span className="studio-autosave-pill is-saving">{ar ? "جارٍ الحفظ…" : "Enregistrement…"}</span>}
    {status === "saved" && <span className="studio-autosave-pill is-saved">{ar ? "تم الحفظ" : "Enregistré"}</span>}
    {status === "error" && <button type="button" className="studio-autosave-pill is-error min-h-11" onClick={() => void save()}>
      {ar ? "إعادة المحاولة" : "Réessayer"}
    </button>}
    {status === "conflict" && <>
      <a href={location.href} target="_blank" rel="noopener noreferrer" className="btn btn-secondary min-h-11">{ar ? "مراجعة النسخة" : "Comparer dans un nouvel onglet"}</a>
      <button type="button" className="btn btn-ghost min-h-11" onClick={() => {
        if (!window.confirm(ar ? "تجاهل التعديلات المحلية؟" : "Abandonner les modifications locales ?")) return;
        latest.current = committed.current;
        remember();
        location.reload();
      }}>{ar ? "تحميل النسخة المحفوظة" : "Recharger la version enregistrée"}</button>
    </>}
    {unavailable && <span role="alert">{ar ? "النسخة المحلية غير متاحة." : "Copie locale indisponible."}</span>}
    {error && <span role="alert" className="studio-field-error">{error}</span>}
  </div>;
  return { values, change, save, status, feedback, fieldErrors };
}
