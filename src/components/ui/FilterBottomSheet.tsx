"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { SlidersHorizontal, X } from "lucide-react";
import type { Locale } from "@/types";

const emptySubscribe = () => () => {};

export function FilterBottomSheet({
  locale,
  activeCount = 0,
  resetHref,
  title,
  triggerLabel,
  children,
}: {
  locale: Locale;
  activeCount?: number;
  resetHref?: string;
  title?: string;
  triggerLabel?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const sheetId = useId();

  const ar = locale === "ar";
  const en = locale === "en";
  const resolvedLabel = triggerLabel ?? (ar ? "تصفية" : en ? "Filters" : "Filtres");
  const resolvedTitle = title ?? resolvedLabel;
  const closeLabel = ar ? "إغلاق التصفية" : en ? "Close filters" : "Fermer les filtres";
  const doneLabel = ar ? "عرض النتائج" : en ? "Show results" : "Voir les résultats";
  const resetLabel = ar ? "إعادة الضبط" : en ? "Reset" : "Réinitialiser";

  function closeSheet() {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.querySelector<HTMLElement>("[data-sheet-close]")?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeSheet();
        return;
      }
      if (event.key === "Tab" && panelRef.current) {
        const focusable = [
          ...panelRef.current.querySelectorAll<HTMLElement>(
            "a[href], button:not([disabled]), select:not([disabled]), input:not([disabled])",
          ),
        ];
        const first = focusable[0];
        const last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        aria-controls={sheetId}
        className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-[12px] border border-[var(--border-control)] bg-white text-sm font-semibold text-[var(--brand-navy)] hover:bg-[var(--surface-page-warm)] transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-navy)]"
      >
        <SlidersHorizontal size={16} aria-hidden="true" />
        <span>{resolvedLabel}</span>
        {activeCount > 0 ? (
          <span className="inline-grid place-items-center min-w-[20px] h-5 px-1.5 rounded-full bg-[var(--brand-navy)] text-white text-[11px] font-bold">
            {activeCount}
          </span>
        ) : null}
      </button>

      {open && mounted
        ? createPortal(
            <div className="public-experience" dir={ar ? "rtl" : "ltr"} lang={locale}>
              <div
                className="fixed inset-0 z-[9998] bg-[#0b1f4b]/45 motion-safe:transition-opacity"
                aria-hidden="true"
                onClick={closeSheet}
              />
              <div
                ref={panelRef}
                id={sheetId}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className="fixed inset-x-0 bottom-0 z-[9999] max-h-[85dvh] overflow-y-auto rounded-t-[20px] border-t border-[var(--border-warm)] bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[0_-12px_36px_rgba(11,31,75,0.16)]"
              >
                <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-control)]" aria-hidden="true" />
                <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-[var(--border-warm)]">
                  <h2 id={titleId} className="text-lg font-bold text-[var(--brand-navy)] m-0">
                    {resolvedTitle}
                  </h2>
                  <button
                    type="button"
                    data-sheet-close="true"
                    onClick={closeSheet}
                    aria-label={closeLabel}
                    className="inline-flex items-center justify-center w-11 h-11 rounded-[12px] border border-[var(--border-warm)] bg-[var(--surface-page-warm)] text-[var(--brand-navy)] hover:bg-[var(--surface-subtle-warm)]"
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>

                <div className="grid gap-4 py-4">{children}</div>

                <div className="flex flex-col gap-2.5 pt-3 border-t border-[var(--border-warm)]">
                  <button
                    type="button"
                    onClick={closeSheet}
                    className="w-full inline-flex items-center justify-center min-h-[52px] rounded-[12px] bg-[var(--brand-navy)] text-white text-sm font-bold hover:bg-[var(--brand-navy-hover)] transition-colors"
                  >
                    {doneLabel}
                  </button>
                  {resetHref && activeCount > 0 ? (
                    <Link
                      href={resetHref}
                      onClick={() => setOpen(false)}
                      className="w-full inline-flex items-center justify-center min-h-[44px] text-sm font-semibold text-[var(--brand-navy)] underline underline-offset-4"
                    >
                      {resetLabel}
                    </Link>
                  ) : null}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
