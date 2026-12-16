"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import type { Locale } from "@/types";
import { authClient } from "@/lib/auth-client";
import { DirectionalIcon } from "@/components/ui/Icon";

export function StudentSignOutButton({
  locale,
  collapsed = false,
  variant = "sidebar",
}: {
  locale: Locale;
  collapsed?: boolean;
  variant?: "sidebar" | "sheet";
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");

  const label =
    state === "loading"
      ? ar
        ? "جارٍ الخروج..."
        : en
          ? "Signing out..."
          : "Déconnexion..."
      : ar
        ? "تسجيل الخروج"
        : en
          ? "Sign out"
          : "Se déconnecter";

  async function signOut() {
    if (state === "loading") return;
    setState("loading");
    const result = await authClient.signOut();
    if (result.error) {
      setState("error");
      return;
    }
    router.push(`/${locale}`);
    router.refresh();
  }

  return (
    <div className="w-full">
      <button
        type="button"
        onClick={signOut}
        disabled={state === "loading"}
        aria-busy={state === "loading"}
        aria-label={collapsed ? label : undefined}
        title={collapsed ? label : undefined}
        className={
          variant === "sheet"
            ? "flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-[#B91C1C] transition-[background-color,transform] duration-150 ease-out hover:bg-[#FEF2F2] active:scale-[0.98] disabled:opacity-60 motion-reduce:transition-none"
            : `flex min-h-[44px] w-full items-center ${
                collapsed ? "justify-center px-0" : "gap-2.5 px-3"
              } rounded-lg text-xs font-semibold text-[#475569] transition-[background-color,color,transform] duration-150 ease-out hover:bg-[#FEF2F2] hover:text-[#B91C1C] active:scale-[0.98] disabled:opacity-60 motion-reduce:transition-none`
        }
      >
        <DirectionalIcon icon={LogOut} size={17} strokeWidth={1.8} className="shrink-0" />
        {!collapsed ? <span className="truncate">{label}</span> : null}
      </button>
      {state === "error" ? (
        <small role="alert" className="mt-1 block text-xs font-medium text-[#B91C1C]">
          {ar
            ? "تعذر تسجيل الخروج. حاول مجددًا."
            : en
              ? "Unable to sign out. Try again."
              : "Déconnexion impossible. Réessayez."}
        </small>
      ) : null}
    </div>
  );
}
