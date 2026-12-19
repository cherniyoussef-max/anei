"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/types";

export function AdminCoursePublicationAction({ locale, courseId, published, ready, version }: {
  locale: Locale;
  courseId: string;
  published: boolean;
  ready: boolean;
  version: string;
}) {
  const ar = locale === "ar";
  const router = useRouter();
  const [error, setError] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");

  async function updatePublication() {
    const message = published
      ? (ar ? "هل تريد إلغاء نشر هذه الدورة؟" : "Dépublier cette formation ?")
      : (ar ? "هل تريد نشر هذه الدورة؟" : "Publier cette formation ?");
    if (!window.confirm(message)) return;
    setError("");
    setState("saving");
    const response = await fetch(`/api/admin/courses/${courseId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "If-Match": `"${version}"` },
      body: JSON.stringify({ published: !published }),
    }).catch(() => null);
    setState(response?.ok ? "idle" : "error");
    if (response?.ok) {
      router.refresh();
      return;
    }
    const result = await response?.json().catch(() => null);
    const messages: Record<string, string> = {
      STALE_VERSION: ar ? "تغيّرت الدورة. حدّث الصفحة." : "La formation a changé. Actualisez la page.",
      LESSON_REQUIRED: ar ? "أضف درسًا إلى البرنامج." : "Ajoutez une leçon au programme.",
      COURSE_OBJECTIVES_REQUIRED: ar ? "أضف أهداف التعلّم باللغتين في تبويب المعلومات." : "Ajoutez des objectifs dans les deux langues dans Informations.",
      ASSESSMENT_QCM_REQUIRED: ar ? "أنشئ تقييمًا نهائيًا يتضمّن أسئلة، ثم انشره من تبويب التقييم." : "Ajoutez des questions à l’évaluation finale et publiez-la depuis Évaluation.",
    };
    setError(messages[result?.error] ?? (ar ? "تعذّر تحديث حالة النشر." : "Impossible de modifier la publication."));
  }

  return <span className="admin-publication-action">
    <button type="button" className={`${published ? "btn btn-secondary btn-sm" : "btn btn-primary btn-sm"} min-h-11`} disabled={state === "saving" || (!published && !ready)} onClick={updatePublication}>
      {state === "saving" ? (ar ? "جارٍ التحديث..." : "Mise à jour...") : published ? (ar ? "إلغاء النشر" : "Dépublier") : (ar ? "نشر" : "Publier")}
    </button>
    {state === "error" ? <small role="alert" className="form-error">{error}</small> : null}
  </span>;
}
