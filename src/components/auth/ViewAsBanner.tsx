"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Clock, Eye, LogOut } from "lucide-react";
import type { Persona } from "@/modules/personas/domain/permissions";
import { getViewAsSpaceMeta, VIEW_AS_SPACES } from "@/modules/personas/domain/view-as-spaces";
import type { Locale } from "@/types";

const PORTAL_SIDEBAR_PREFIXES = [
  "/dashboard",
  "/learning",
  "/apprendre",
  "/parent",
  "/teacher",
  "/specialist",
  "/avs/espace",
  "/organization",
];

function stripLocalePrefix(pathname: string): string {
  const match = pathname.match(/^\/(?:fr|ar|en)(\/.*)?$/);
  return match ? (match[1] || "/") : pathname;
}

function formatRemainingTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function ViewAsBanner({
  locale,
  persona,
  expiresAt,
  initialRemainingMs,
}: {
  locale: Locale;
  persona: Persona;
  expiresAt: number;
  initialRemainingMs: number;
}) {
  const pathname = usePathname() || "/";
  const ar = locale === "ar";
  const en = locale === "en";
  const meta = getViewAsSpaceMeta(persona);

  const [remainingMs, setRemainingMs] = useState<number>(initialRemainingMs);
  const [busyAction, setBusyAction] = useState<"switch" | "exit" | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    const update = () => {
      setRemainingMs(Math.max(0, expiresAt - Date.now()));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  const strippedPath = stripLocalePrefix(pathname);
  const hasPortalSidebar = PORTAL_SIDEBAR_PREFIXES.some(
    (prefix) => strippedPath === prefix || strippedPath.startsWith(`${prefix}/`),
  );
  const hasAdminSidebar = strippedPath === "/admin" || strippedPath.startsWith("/admin/");
  const sidebarOffsetClass = hasPortalSidebar
    ? "md:ms-64"
    : hasAdminSidebar
      ? "lg:ms-64"
      : "";

  const spaceName = meta.bannerName[locale] ?? meta.bannerName.fr;
  const bannerMessage = ar
    ? `أنت تشاهد فضاء ${spaceName} (حساب تجريبي) · للقراءة فقط`
    : en
      ? `You are viewing as ${spaceName} (demo account) · Read only`
      : `Vous voyez l'espace ${spaceName} (compte démo) · Lecture seule`;

  const timeLabel = ar ? "الوقت المتبقي" : en ? "Remaining" : "Temps restant";
  const exitLabel = ar ? "خروج" : en ? "Exit" : "Quitter";
  const switchAriaLabel = ar
    ? "تبديل فضاء المعاينة"
    : en
      ? "Switch previewed space"
      : "Changer d'espace prévisualisé";

  async function handleSwitchPersona(nextPersona: Persona) {
    if (nextPersona === persona || busyAction) return;
    setBusyAction("switch");
    setErrorText(null);
    try {
      const response = await fetch("/api/admin/view-as", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ persona: nextPersona, locale }),
      });
      const data = (await response.json().catch(() => null)) as { redirectUrl?: string; message?: string } | null;
      if (!response.ok || !data?.redirectUrl) {
        setErrorText(
          data?.message ??
            (ar ? "تعذر تبديل الفضاء." : en ? "Unable to switch space." : "Impossible de changer d'espace."),
        );
        setBusyAction(null);
        return;
      }
      window.location.assign(new URL(data.redirectUrl, window.location.origin).toString());
    } catch {
      setErrorText(ar ? "خطأ في الاتصال." : en ? "Network error." : "Erreur réseau.");
      setBusyAction(null);
    }
  }

  async function handleExit() {
    if (busyAction) return;
    setBusyAction("exit");
    setErrorText(null);
    try {
      const response = await fetch("/api/admin/view-as/exit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
      });
      const data = (await response.json().catch(() => null)) as { redirectUrl?: string } | null;
      if (response.ok && data?.redirectUrl) {
        window.location.assign(new URL(data.redirectUrl, window.location.origin).toString());
        return;
      }
      window.location.assign(new URL(`/${locale}/admin`, window.location.origin).toString());
    } catch {
      window.location.assign(new URL(`/api/admin/view-as/exit?locale=${locale}`, window.location.origin).toString());
    }
  }

  return (
    <aside
      role="status"
      aria-live="polite"
      data-testid="view-as-banner"
      data-preview-persona={persona}
      dir={ar ? "rtl" : "ltr"}
      className={`relative z-40 border-b-2 border-[#D97706] bg-[#FEF3C7] text-[#78350F] ${sidebarOffsetClass}`}
    >
      <div className="mx-auto flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-6 sm:py-2">
        <div className="flex min-w-0 items-center gap-2.5 sm:flex-1">
          <span
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-[#D97706]/40 bg-[#FDE68A] text-[#78350F]"
            aria-hidden="true"
          >
            <Eye className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className={`text-[13px] font-bold text-[#78350F] sm:text-sm ${ar ? "leading-[1.7]" : "leading-snug"}`}>
              {bannerMessage}
            </p>
            {errorText ? (
              <p className="mt-0.5 text-xs font-semibold text-[#991B1B]" role="alert">
                {errorText}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:shrink-0">
          <span
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-[#D97706]/40 bg-[#FDE68A]/80 px-2.5 text-xs font-semibold text-[#78350F]"
            title={timeLabel}
          >
            <Clock className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only">{timeLabel}: </span>
            <bdi dir="ltr" className="tabular-nums font-bold" data-testid="view-as-remaining-time">
              {formatRemainingTime(remainingMs)}
            </bdi>
          </span>

          <label htmlFor="view-as-space-select" className="sr-only">
            {switchAriaLabel}
          </label>
          <select
            id="view-as-space-select"
            aria-label={switchAriaLabel}
            data-testid="view-as-banner-switcher"
            value={persona}
            disabled={busyAction !== null}
            onChange={(event) => void handleSwitchPersona(event.target.value as Persona)}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-[#B45309] bg-white px-2.5 text-xs font-semibold text-[#78350F] transition-colors hover:bg-[#FFFBEB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#78350F] disabled:opacity-60 sm:flex-none"
          >
            {VIEW_AS_SPACES.map((space) => (
              <option key={space.persona} value={space.persona}>
                {space.label[locale] ?? space.label.fr}
              </option>
            ))}
          </select>

          <button
            type="button"
            data-testid="view-as-exit-button"
            disabled={busyAction !== null}
            onClick={() => void handleExit()}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg bg-[#78350F] px-3.5 text-xs font-bold text-white transition-colors hover:bg-[#5C280B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#78350F] disabled:opacity-60 cursor-pointer"
          >
            <LogOut className="size-3.5 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
            <span>{exitLabel}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
