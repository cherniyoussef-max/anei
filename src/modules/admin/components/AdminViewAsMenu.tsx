"use client";

import { useId, useRef, useState } from "react";
import {
  BookOpen,
  Building2,
  ChevronRight,
  Eye,
  GraduationCap,
  ShieldCheck,
  Stethoscope,
  Users,
  X,
} from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import type { Persona } from "@/modules/personas/domain/permissions";
import { VIEW_AS_SPACES, type ViewAsSpaceMeta } from "@/modules/personas/domain/view-as-spaces";
import type { Locale } from "@/types";

const SPACE_ICONS: Record<ViewAsSpaceMeta["icon"], typeof GraduationCap> = {
  GraduationCap,
  BookOpen,
  ShieldCheck,
  Users,
  Stethoscope,
  Building2,
};

export function AdminViewAsMenu({
  locale,
  variant = "sidebar",
  onAfterTrigger,
}: {
  locale: Locale;
  variant?: "sidebar" | "button";
  onAfterTrigger?: () => void;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [loadingPersona, setLoadingPersona] = useState<Persona | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const triggerLabel = ar ? "المعاينة بصفة…" : en ? "View as…" : "Voir en tant que…";
  const modalTitle = ar ? "معاينة فضاء المستخدم (للقراءة فقط)" : en ? "Preview a user space (Read-only)" : "Voir l’espace en tant que… (Lecture seule)";
  const modalSubtitle = ar
    ? "اختر فضاءً لتصفحه بحساب تجريبي آمن. جميع التعديلات معطّلة تلقائياً."
    : en
      ? "Choose a space to inspect using a safe demo account. All mutations are blocked."
      : "Choisissez un espace à inspecter avec un compte démo sécurisé. Aucune modification réelle n’est possible.";
  const closeLabel = ar ? "إغلاق" : en ? "Close" : "Fermer";

  function openDialog() {
    setErrorMessage(null);
    dialogRef.current?.showModal();
    setOpen(true);
  }

  function closeDialog() {
    dialogRef.current?.close();
    setOpen(false);
  }

  async function handleSelectPersona(persona: Persona) {
    if (loadingPersona) return;
    setLoadingPersona(persona);
    setErrorMessage(null);
    try {
      const response = await fetch("/api/admin/view-as", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ persona, locale }),
      });
      const data = (await response.json().catch(() => null)) as {
        redirectUrl?: string;
        message?: string;
        error?: string;
      } | null;

      if (!response.ok || !data?.redirectUrl) {
        setErrorMessage(
          data?.message ??
            (ar
              ? "تعذر فتح وضع المعاينة لهذا الفضاء."
              : en
                ? "Could not start preview mode for this space."
                : "Impossible d’ouvrir la prévisualisation pour cet espace."),
        );
        setLoadingPersona(null);
        return;
      }

      onAfterTrigger?.();
      window.location.assign(new URL(data.redirectUrl, window.location.origin).toString());
    } catch {
      setErrorMessage(
        ar ? "حدث خطأ في الاتصال بالخادم." : en ? "Network error." : "Erreur réseau lors du lancement de la prévisualisation.",
      );
      setLoadingPersona(null);
    }
  }

  return (
    <>
      {variant === "sidebar" ? (
        <button
          type="button"
          onClick={openDialog}
          data-testid="admin-sidebar-view-as"
          aria-haspopup="dialog"
          aria-expanded={open}
          className="group flex w-full min-h-11 items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] font-normal text-slate-600 transition-colors hover:bg-slate-200/40 hover:text-[#0A192F] lg:min-h-0 cursor-pointer text-start"
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Eye className="h-4 w-4 shrink-0 text-slate-500 stroke-[1.6] group-hover:text-[#0A192F]" aria-hidden="true" />
            <span className="truncate">{triggerLabel}</span>
          </span>
          <DirectionalIcon
            icon={ChevronRight}
            className="h-3.5 w-3.5 text-slate-400 group-hover:text-slate-600 shrink-0"
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={openDialog}
          data-testid="admin-dashboard-view-as"
          aria-haspopup="dialog"
          aria-expanded={open}
          className="inline-flex min-h-11 sm:min-h-9 h-auto sm:h-9 px-3.5 py-2 sm:py-0 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-[13px] font-medium text-[#0A192F] items-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
        >
          <Eye className="h-4 w-4 text-[var(--admin-primary)] shrink-0" aria-hidden="true" />
          <span>{triggerLabel}</span>
        </button>
      )}

      <dialog
        ref={dialogRef}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeDialog();
        }}
        dir={ar ? "rtl" : "ltr"}
        aria-labelledby={titleId}
        className="m-auto w-[min(92vw,34rem)] rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/50"
      >
        {open ? (
          <>
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div className="min-w-0">
                <h2 id={titleId} className="text-base font-bold text-[#0A192F]">
                  {modalTitle}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  {modalSubtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={closeDialog}
                aria-label={closeLabel}
                className="grid size-11 shrink-0 place-items-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-4 space-y-2 max-h-[70dvh] overflow-y-auto">
              {errorMessage ? (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800"
                >
                  {errorMessage}
                </div>
              ) : null}

              {VIEW_AS_SPACES.map((space) => {
                const IconComponent = SPACE_ICONS[space.icon];
                const isBusy = loadingPersona === space.persona;
                return (
                  <button
                    key={space.persona}
                    type="button"
                    data-testid={`view-as-option-${space.persona}`}
                    disabled={loadingPersona !== null}
                    onClick={() => void handleSelectPersona(space.persona)}
                    className="flex w-full min-h-14 items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-start transition-colors hover:border-[var(--admin-primary)] hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-primary)] disabled:opacity-60 cursor-pointer"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#EFF6FF] text-[var(--admin-primary)]">
                        <IconComponent className="size-4.5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <strong className="block text-[13.5px] font-semibold text-[#0A192F]">
                          {space.label[locale] ?? space.label.fr}
                        </strong>
                        <span className={`block text-xs text-slate-600 ${ar ? "leading-[1.7]" : "leading-snug"}`}>
                          {space.description[locale] ?? space.description.fr}
                        </span>
                      </span>
                    </span>
                    <DirectionalIcon
                      icon={ChevronRight}
                      className={`size-4 shrink-0 ${isBusy ? "text-[var(--admin-primary)]" : "text-slate-400"}`}
                    />
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
      </dialog>
    </>
  );
}
