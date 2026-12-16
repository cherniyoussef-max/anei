"use client";

import { useState } from "react";
import { CheckCircle2, Clock, ShieldAlert, XCircle } from "lucide-react";
import type { Locale } from "@/types";

export function PracticalHoursConfirmClient({
  locale,
  token,
  preview,
}: {
  locale: Locale;
  token: string;
  preview:
    | {
        state: "VALID";
        entry: {
          id: string;
          learnerName: string;
          trackTitleFr: string;
          trackTitleAr: string;
          workDate: string;
          hours: number;
          place: string;
          supervisorName: string;
          description: string;
          expiresAt: string;
        };
      }
    | { state: "SELF_FORBIDDEN" }
    | { state: "ALREADY_USED"; status: string }
    | { state: "EXPIRED" }
    | { state: "INVALID" };
}) {
  const ar = locale === "ar";
  const [decisionDone, setDecisionDone] = useState<"CONFIRMED" | "REJECTED" | null>(null);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submitDecision(decision: "CONFIRMED" | "REJECTED") {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/tracks/practical-hours/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          decision,
          reason: decision === "REJECTED" ? reason.trim() : undefined,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (body.error === "SUPERVISOR_IS_SELF") {
          setError(
            ar
              ? "لا يمكنك تأكيد ساعات تدريبك العملي بنفسك. يجب أن يتم التأكيد من طرف المشرف."
              : "Vous ne pouvez pas confirmer vos propres heures pratiques. Cette validation doit être effectuée par votre superviseur.",
          );
        } else if (body.error === "ALREADY_USED") {
          setError(
            ar
              ? "تم استخدام هذا الرابط مسبقًا."
              : "Ce lien a déjà été utilisé.",
          );
        } else if (body.error === "EXPIRED") {
          setError(
            ar
              ? "انتهت صلاحية هذا الرابط."
              : "Ce lien de confirmation a expiré.",
          );
        } else {
          setError(
            ar
              ? "تعذر تسجيل قرارك. حاول مرة أخرى."
              : "Impossible d’enregistrer votre réponse. Réessayez.",
          );
        }
        return;
      }
      setDecisionDone(decision);
    } finally {
      setSubmitting(false);
    }
  }

  if (preview.state === "SELF_FORBIDDEN") {
    return (
      <section className="mx-auto max-w-xl rounded-2xl border border-rose-200 bg-white p-6 sm:p-8 text-center space-y-3 shadow-2xs">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-rose-50 text-[#B91C1C]">
          <ShieldAlert size={24} aria-hidden="true" />
        </span>
        <h1 className="text-xl font-bold text-[#0B172A]">
          {ar ? "تأكيد ذاتي غير مسموح به" : "Auto-confirmation non autorisée"}
        </h1>
        <p className="text-sm text-[#68758A]">
          {ar
            ? "أنت مسجّل الدخول بصفتك المتعلّم صاحب هذا التصريح. يجب فتح الرابط من حساب أو متصفح المشرف الميداني لتأكيد الساعات."
            : "Vous êtes connecté en tant qu’apprenant à l’origine de cette déclaration. Ce lien doit être ouvert et validé par votre superviseur."}
        </p>
      </section>
    );
  }

  if (preview.state === "INVALID") {
    return (
      <section className="mx-auto max-w-xl rounded-2xl border border-[#DFE5EE] bg-white p-6 sm:p-8 text-center space-y-3 shadow-2xs">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-rose-50 text-[#B91C1C]">
          <ShieldAlert size={24} aria-hidden="true" />
        </span>
        <h1 className="text-xl font-bold text-[#0B172A]">
          {ar ? "رابط غير صالح" : "Lien de confirmation invalide"}
        </h1>
        <p className="text-sm text-[#68758A]">
          {ar
            ? "لم يتم العثور على سجل ساعات تدريب مطابق لهذا الرابط."
            : "Aucune déclaration d’heures pratiques ne correspond à ce lien."}
        </p>
      </section>
    );
  }

  if (preview.state === "EXPIRED") {
    return (
      <section className="mx-auto max-w-xl rounded-2xl border border-[#DFE5EE] bg-white p-6 sm:p-8 text-center space-y-3 shadow-2xs">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-[#FEF3C7] text-[#B45309]">
          <Clock size={24} aria-hidden="true" />
        </span>
        <h1 className="text-xl font-bold text-[#0B172A]">
          {ar ? "انتهت صلاحية الرابط" : "Lien expiré"}
        </h1>
        <p className="text-sm text-[#68758A]">
          {ar
            ? "انتهت صلاحية رابط التأكيد (14 يومًا). يُرجى من المتعلّم إعادة إرسال التصريح."
            : "Ce lien de validation (valable 14 jours) a expiré. L’apprenant doit soumettre une nouvelle déclaration."}
        </p>
      </section>
    );
  }

  if (preview.state === "ALREADY_USED") {
    const confirmed = preview.status === "CONFIRMED";
    return (
      <section className="mx-auto max-w-xl rounded-2xl border border-[#DFE5EE] bg-white p-6 sm:p-8 text-center space-y-3 shadow-2xs">
        <span
          className={`mx-auto grid h-12 w-12 place-items-center rounded-xl ${
            confirmed ? "bg-[#EAF6F1] text-[#14765A]" : "bg-[#F1F4F8] text-[#2D3A4F]"
          }`}
        >
          {confirmed ? <CheckCircle2 size={24} aria-hidden="true" /> : <XCircle size={24} aria-hidden="true" />}
        </span>
        <h1 className="text-xl font-bold text-[#0B172A]">
          {ar ? "تمت معالجة هذا الرابط مسبقًا" : "Lien déjà utilisé"}
        </h1>
        <p className="text-sm text-[#68758A]">
          {confirmed
            ? ar
              ? "تم تأكيد ساعات التدريب العملي مسبقًا وتسجيلها في ملف المتعلّم."
              : "Ces heures pratiques ont déjà été confirmées et créditées au parcours de l’apprenant."
            : ar
              ? "تم رفض هذا التصريح مسبقًا."
              : "Cette déclaration d’heures a déjà fait l’objet d’un refus."}
        </p>
      </section>
    );
  }

  if (decisionDone) {
    const confirmed = decisionDone === "CONFIRMED";
    return (
      <section className="mx-auto max-w-xl rounded-2xl border border-[#DFE5EE] bg-white p-6 sm:p-8 text-center space-y-3 shadow-2xs">
        <span
          className={`mx-auto grid h-12 w-12 place-items-center rounded-xl ${
            confirmed ? "bg-[#EAF6F1] text-[#14765A]" : "bg-rose-50 text-[#B91C1C]"
          }`}
        >
          {confirmed ? <CheckCircle2 size={26} aria-hidden="true" /> : <XCircle size={26} aria-hidden="true" />}
        </span>
        <h1 className="text-xl font-bold text-[#0B172A]">
          {confirmed
            ? ar
              ? "تم تأكيد الساعات بنجاح"
              : "Heures confirmées avec succès"
            : ar
              ? "تم تسجيل الرفض"
              : "Déclaration refusée"}
        </h1>
        <p className="text-sm text-[#68758A]">
          {confirmed
            ? ar
              ? "شكرًا لتعاونكم. تم تحديث تقدم المتعلّم في مساره المهني."
              : "Merci pour votre validation. La progression du parcours de l’apprenant a été mise à jour."
            : ar
              ? "تم إشعار النظام برفض هذا التصريح."
              : "Votre refus a bien été enregistré."}
        </p>
      </section>
    );
  }

  const { entry } = preview;
  const trackTitle = ar ? entry.trackTitleAr : entry.trackTitleFr;

  return (
    <section className="mx-auto max-w-2xl rounded-2xl border border-[#DFE5EE] bg-white p-6 sm:p-8 space-y-6 shadow-2xs">
      <header className="space-y-2 border-b border-[#F1F4F8] pb-4">
        <span className="inline-flex items-center rounded-full bg-[#F0F6FF] px-3 py-1 text-xs font-semibold text-[#2559D6]">
          {ar ? "التحقق من ساعات التدريب العملي · ANEI" : "Validation d’heures pratiques · ANEI"}
        </span>
        <h1 className="text-xl sm:text-2xl font-bold text-[#0B172A]">
          {ar ? "تأكيد إشراف ميداني" : "Confirmer une session de pratique supervisée"}
        </h1>
        <p className="text-sm text-[#68758A]">
          {ar ? (
            <>
              مرحبًا <bdi>{entry.supervisorName}</bdi>، يرجى مراجعة التفاصيل أدناه وتأكيد صحة هذه الساعات.
            </>
          ) : (
            <>
              Bonjour <bdi>{entry.supervisorName}</bdi>, veuillez vérifier les informations ci-dessous et confirmer la réalisation de ces heures.
            </>
          )}
        </p>
      </header>

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl border border-[#DFE5EE] bg-[#F6F8FB] p-4 text-sm">
        <div>
          <dt className="text-xs font-semibold text-[#68758A]">
            {ar ? "المتعلّم(ة)" : "Apprenant(e)"}
          </dt>
          <dd className="mt-0.5 font-bold text-[#0B172A]">{entry.learnerName}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-[#68758A]">
            {ar ? "المسار" : "Parcours"}
          </dt>
          <dd className="mt-0.5 font-semibold text-[#0B172A]">{trackTitle}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-[#68758A]">
            {ar ? "التاريخ" : "Date"}
          </dt>
          <dd className="mt-0.5 font-semibold text-[#0B172A]" dir="ltr">
            {entry.workDate}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-[#68758A]">
            {ar ? "المدة المصرح بها" : "Durée déclarée"}
          </dt>
          <dd className="mt-0.5 font-bold text-[#2559D6]" dir="ltr">
            {entry.hours} h
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs font-semibold text-[#68758A]">
            {ar ? "المكان / المؤسسة" : "Lieu / Établissement"}
          </dt>
          <dd className="mt-0.5 font-medium text-[#0B172A]">{entry.place}</dd>
        </div>
        {entry.description ? (
          <div className="sm:col-span-2">
            <dt className="text-xs font-semibold text-[#68758A]">
              {ar ? "وصف المهام" : "Activités décrites"}
            </dt>
            <dd className="mt-0.5 text-[#2D3A4F] leading-relaxed">{entry.description}</dd>
          </div>
        ) : null}
      </dl>

      <label className="block space-y-1.5 text-xs font-semibold text-[#2D3A4F]">
        <span>
          {ar ? "ملاحظة أو سبب الرفض (اختياري عند الرفض)" : "Motif en cas de refus (optionnel)"}
        </span>
        <textarea
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={
            ar
              ? "يُملأ فقط في حال رفض التصريح..."
              : "À renseigner uniquement si vous refusez cette déclaration..."
          }
          className="w-full rounded-lg border border-[#C9D2DF] bg-white px-3 py-2 text-sm text-[#0B172A]"
        />
      </label>

      {error ? (
        <p role="alert" className="rounded-lg border border-[#B91C1C]/30 bg-rose-50 px-3 py-2 text-xs font-semibold text-[#B91C1C]">
          {error}
        </p>
      ) : null}

      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={() => submitDecision("REJECTED")}
          disabled={submitting}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#B91C1C]/40 bg-white px-5 py-2.5 text-sm font-semibold text-[#B91C1C] transition hover:bg-rose-50 disabled:opacity-50"
        >
          <XCircle size={16} aria-hidden="true" />
          <span>{ar ? "رفض التصريح" : "Refuser"}</span>
        </button>

        <button
          type="button"
          onClick={() => submitDecision("CONFIRMED")}
          disabled={submitting}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#14765A] px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-95 disabled:opacity-50"
        >
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>
            {submitting
              ? ar
                ? "جارٍ الحفظ..."
                : "Enregistrement..."
              : ar
                ? "تأكيد الساعات"
                : "Confirmer ces heures"}
          </span>
        </button>
      </div>
    </section>
  );
}
