"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";

export function AdminLessonPanel({ ar, children }: { ar: boolean; children: ReactNode }) {
  const panel = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  useEffect(() => {
    const dialog = panel.current!;
    dialog.showModal();
    return () => {
      dialog.close();
      // The outline under the panel was rendered before this lesson was created or edited.
      // Refresh it once the panel closes so it never shows a stale programme.
      router.refresh();
    };
  }, [router]);

  function close() {
    const dialog = panel.current;
    if (!dialog) return;
    if (dialog.querySelector('[data-video-upload-busy="true"],[data-object-upload-busy="true"]') &&
      !window.confirm(ar ? "المغادرة أثناء رفع الملف؟" : "Quitter pendant l’envoi du fichier ?")) return;
    const link = dialog.querySelector<HTMLAnchorElement>("[data-return-to-outline]");
    if (link) link.click();
    else router.back();
  }

  return <dialog ref={panel} className="studio-lesson-panel" aria-label={ar ? "تحرير الدرس" : "Éditer la leçon"}
    onCancel={event => { event.preventDefault(); close(); }}>
    <button type="button" className="studio-close" onClick={close} aria-label={ar ? "إغلاق" : "Fermer"}>
      <X size={18} aria-hidden />
    </button>
    {children}
  </dialog>;
}
