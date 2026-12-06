"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { UserMinus, Loader2, AlertCircle } from "lucide-react";
import type { Locale } from "@/types";

export function UnlinkChildButton({
  linkId,
  childName,
  locale,
}: {
  linkId: string;
  childName: string;
  locale: Locale;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    cancelButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !loading) {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, loading]);

  async function handleUnlink() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/parent/children/${linkId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.message || (ar ? "فشل إلغاء الربط" : "Échec de la dissociation"));
        setLoading(false);
        return;
      }
      setIsOpen(false);
      router.refresh();
    } catch {
      setError(ar ? "خطأ في الاتصال" : "Erreur réseau");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-[#B91C1C] hover:bg-red-50 hover:text-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6] transition-colors duration-150 cursor-pointer"
        title={ar ? "إلغاء ربط الحساب" : "Dissocier le compte"}
      >
        <UserMinus size={14} />
        <span>{ar ? "إلغاء الربط" : "Dissocier"}</span>
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`unlink-title-${linkId}`}
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#DFE5EE] bg-white p-5 shadow-xl">
            <h3
              id={`unlink-title-${linkId}`}
              className="text-base font-bold text-[#0B172A]"
            >
              {ar ? "تأكيد إلغاء الربط" : "Confirmer la dissociation"}
            </h3>
            <p className="mt-2 text-xs text-[#68758A] leading-relaxed">
              {ar
                ? `هل أنت متأكد من رغبتك في إلغاء ربط حساب (${childName})؟ سيتوقف وصولك إلى ملفه ووثائقه ورسائل المتابعة فوراً.`
                : `Êtes-vous sûr de vouloir dissocier (${childName}) ? Votre accès à son dossier PPS, ses documents et ses conversations sera immédiatement révoqué.`}
            </p>

            {error && (
              <div
                role="alert"
                className="mt-3 flex items-center gap-1.5 rounded-lg bg-red-50 p-2 text-xs text-[#B91C1C]"
              >
                <AlertCircle size={14} className="flex-none" />
                <span>{error}</span>
              </div>
            )}

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                ref={cancelButtonRef}
                type="button"
                disabled={loading}
                onClick={() => {
                  setIsOpen(false);
                  triggerRef.current?.focus();
                }}
                className="min-h-[44px] rounded-lg border border-[#DFE5EE] bg-white px-3.5 py-2 text-xs font-semibold text-[#0B172A] hover:bg-[#F6F8FB] transition-colors duration-150 cursor-pointer"
              >
                {ar ? "إلغاء" : "Annuler"}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={handleUnlink}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 active:scale-[0.98] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
              >
                {loading ? <Loader2 size={14} className="animate-spin" /> : null}
                <span>{ar ? "نعم، إلغاء الربط" : "Confirmer la dissociation"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
