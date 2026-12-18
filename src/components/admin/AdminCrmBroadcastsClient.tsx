"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type TemplateItem = {
  id: string;
  name: string;
  language: string;
  status: string;
  parameterCount: number;
};

type StageItem = { id: string; name: string; pipelineName: string };
type TagItem = { id: string; name: string };

type PreviewData = {
  totalInSegment: number;
  eligibleCount: number;
  skippedNoConsent: number;
  skippedSuppressedOrOptOut: number;
  skippedInvalidPhone: number;
  skippedDuplicatePhone: number;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
  dailyWindowKey: string;
  timeZone: string;
  sampleRecipients: Array<{ contactId: string; firstName: string; lastName: string; phone: string }>;
};

type BroadcastListItem = {
  id: string;
  name: string;
  templateName: string;
  templateLanguage: string;
  status: string;
  totalTargeted: number;
  skippedNoConsent: number;
  skippedSuppressedOrOptOut: number;
  skippedInvalidPhone: number;
  skippedDuplicatePhone: number;
  dailyWindowKey: string;
  queuedAt: string;
  deliveryCounts: {
    queued: number;
    sent: number;
    delivered: number;
    read: number;
    failed: number;
    skipped: number;
  };
};

type QuotaSnapshot = {
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
  dailyWindowKey: string;
  timeZone: string;
};

type BroadcastRecipientDetail = {
  id: string;
  firstName: string;
  lastName: string;
  normalizedPhone: string;
  status: string;
  skipOrErrorCode: string | null;
  skipOrErrorMessage: string | null;
};

export function AdminCrmBroadcastsClient({
  organizationId,
  locale,
  accountStatus,
  templates,
  stages,
  tags,
  initialBroadcasts,
  initialQuota,
}: {
  organizationId: string;
  locale: string;
  accountStatus: string | null;
  templates: TemplateItem[];
  stages: StageItem[];
  tags: TagItem[];
  initialBroadcasts: BroadcastListItem[];
  initialQuota: QuotaSnapshot;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const approvedTemplates = templates.filter((t) => t.status === "APPROVED" && t.parameterCount <= 1);
  const nonApprovedTemplates = templates.filter((t) => t.status !== "APPROVED");

  const [name, setName] = useState("");
  const [templateId, setTemplateId] = useState(approvedTemplates[0]?.id ?? "");
  const [parameterMode, setParameterMode] = useState<"NONE" | "CONTACT_FIRST_NAME" | "CONTACT_FULL_NAME">(
    approvedTemplates[0]?.parameterCount === 1 ? "CONTACT_FIRST_NAME" : "NONE",
  );
  const [stageId, setStageId] = useState("");
  const [tagId, setTagId] = useState("");
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [requestId, setRequestId] = useState<string>(() => crypto.randomUUID());
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [detailBroadcast, setDetailBroadcast] = useState<{
    name: string;
    recipients: BroadcastRecipientDetail[];
  } | null>(null);

  const selectedTemplate = approvedTemplates.find((t) => t.id === templateId) ?? null;

  function resetPreview() {
    setPreview(null);
    setConfirmed(false);
    setRequestId(crypto.randomUUID());
  }

  function onTemplateChange(nextId: string) {
    setTemplateId(nextId);
    const tpl = approvedTemplates.find((t) => t.id === nextId);
    if (tpl) {
      setParameterMode(tpl.parameterCount === 1 ? "CONTACT_FIRST_NAME" : "NONE");
    }
    resetPreview();
  }

  async function handlePreview() {
    if (!selectedTemplate) return;
    setPreviewing(true);
    setFeedback(null);
    try {
      const segmentFilter: Record<string, string> = {};
      if (stageId) segmentFilter.stageId = stageId;
      if (tagId) segmentFilter.tagId = tagId;

      const res = await fetch("/api/admin/crm/broadcasts/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId,
          templateId: selectedTemplate.id,
          language: selectedTemplate.language,
          parameterMode,
          segmentFilter,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          kind: "error",
          text: json.error
            ? `${ar ? "خطأ المعاينة:" : "Erreur prévisualisation :"} ${json.error}`
            : ar
              ? "تعذرت المعاينة."
              : "Impossible de prévisualiser l’audience.",
        });
        return;
      }
      setPreview(json as PreviewData);
      setConfirmed(false);
    } finally {
      setPreviewing(false);
    }
  }

  async function handleEnqueueBroadcast(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTemplate || !preview || !confirmed || preview.eligibleCount === 0) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      const segmentFilter: Record<string, string> = {};
      if (stageId) segmentFilter.stageId = stageId;
      if (tagId) segmentFilter.tagId = tagId;

      const res = await fetch("/api/admin/crm/broadcasts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId,
          name,
          templateId: selectedTemplate.id,
          language: selectedTemplate.language,
          parameterMode,
          segmentFilter,
          requestId,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          kind: "error",
          text: json.error
            ? `${ar ? "تعذر الإرسال:" : "Échec de mise en file :"} ${json.error}`
            : ar
              ? "فشلت عملية الجدولة."
              : "Impossible de mettre la diffusion en file.",
        });
        return;
      }
      setName("");
      resetPreview();
      setFeedback({
        kind: "ok",
        text: ar
          ? `تمت جدولة الإرسال لـ ${json.totalTargeted ?? preview.eligibleCount} مستلم في طابور Outbox.`
          : `Diffusion mise en file pour ${json.totalTargeted ?? preview.eligibleCount} destinataire(s).`,
      });
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  async function inspectRecipients(broadcast: BroadcastListItem) {
    const res = await fetch(
      `/api/admin/crm/broadcasts?organizationId=${encodeURIComponent(organizationId)}&broadcastId=${encodeURIComponent(broadcast.id)}`,
    );
    if (!res.ok) return;
    const json = await res.json().catch(() => null);
    if (json?.recipients) {
      setDetailBroadcast({ name: broadcast.name, recipients: json.recipients });
    }
  }

  return (
    <div className="space-y-6">
      <section className="admin-kpi-grid" aria-label={ar ? "ملخص حصص الإرسال" : "Quota et état WhatsApp"}>
        <article>
          <span>{ar ? "حصة اليوم المستخدمة" : "Quota journalier utilisé"}</span>
          <strong>
            {initialQuota.usedToday} / {initialQuota.dailyLimit}
          </strong>
          <small>
            {ar ? "المتبقي:" : "Restant :"} {initialQuota.remainingToday} ({initialQuota.dailyWindowKey} ·{" "}
            {initialQuota.timeZone})
          </small>
        </article>
        <article>
          <span>{ar ? "القوالب المعتمدة" : "Modèles approuvés"}</span>
          <strong>{approvedTemplates.length}</strong>
          <small>
            {nonApprovedTemplates.length > 0
              ? ar
                ? `${nonApprovedTemplates.length} غير معتمد مستبعد`
                : `${nonApprovedTemplates.length} non approuvé(s) exclu(s)`
              : ar
                ? "جميع القوالب جاهزة"
                : "Catalogue vérifié"}
          </small>
        </article>
        <article>
          <span>{ar ? "حساب واتساب" : "Compte WhatsApp"}</span>
          <strong>{accountStatus ?? "—"}</strong>
          <small>{ar ? "النشر عبر Outbox فقط" : "Envoi via file outbox uniquement"}</small>
        </article>
        <article>
          <span>{ar ? "حملات الإرسال" : "Diffusions enregistrées"}</span>
          <strong>{initialBroadcasts.length}</strong>
          <small>{ar ? "حالات من قاعدة البيانات" : "États persistés en base"}</small>
        </article>
      </section>

      <section className="admin-surface" aria-labelledby="crm-bcast-compose-heading">
        <header>
          <div>
            <span>{ar ? "إرسال جماعي آمن" : "Compositeur de diffusion WhatsApp"}</span>
            <h2 id="crm-bcast-compose-heading">
              {ar ? "إنشاء ومعاينة حملة واتساب" : "Préparer et prévisualiser une diffusion"}
            </h2>
          </div>
        </header>

        {nonApprovedTemplates.length > 0 ? (
          <p className="mb-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs text-[#475569]">
            {ar
              ? `القوالب ذات الحالة PENDING أو REJECTED أو PAUSED (${nonApprovedTemplates.map((t) => `${t.name}:${t.status}`).join(", ")}) غير متاحة للإرسال.`
              : `Les modèles non approuvés (${nonApprovedTemplates.map((t) => `${t.name} [${t.status}]`).join(", ")}) sont exclus de la sélection.`}
          </p>
        ) : null}

        <form onSubmit={handleEnqueueBroadcast} className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-semibold text-[#334155]">
              {ar ? "اسم الحملة" : "Nom de la campagne"}
            </span>
            <input
              required
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={ar ? "مثال: إعلان جلسة ديسمبر" : "Ex. : Information cohorte"}
              className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
            />
          </label>

          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-semibold text-[#334155]">
              {ar ? "القالب المعتمد (APPROVED)" : "Modèle WhatsApp (APPROVED uniquement)"}
            </span>
            <select
              value={templateId}
              onChange={(e) => onTemplateChange(e.target.value)}
              disabled={!approvedTemplates.length}
              className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
            >
              {approvedTemplates.length === 0 ? (
                <option value="">{ar ? "لا يوجد قالب معتمد" : "Aucun modèle APPROVED disponible"}</option>
              ) : (
                approvedTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} ({tpl.language}) · {tpl.parameterCount} {ar ? "متغير" : "var."}
                  </option>
                ))
              )}
            </select>
          </label>

          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-semibold text-[#334155]">
              {ar ? "تعبئة المتغير" : "Paramètre du modèle"}
            </span>
            <select
              value={parameterMode}
              onChange={(e) => {
                setParameterMode(e.target.value as "NONE" | "CONTACT_FIRST_NAME" | "CONTACT_FULL_NAME");
                resetPreview();
              }}
              className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
            >
              {(!selectedTemplate || selectedTemplate.parameterCount === 0) && (
                <option value="NONE">{ar ? "بدون متغيرات" : "Aucun paramètre"}</option>
              )}
              {selectedTemplate?.parameterCount === 1 && (
                <>
                  <option value="CONTACT_FIRST_NAME">{ar ? "الاسم الأول لجهة الاتصال" : "Prénom du contact"}</option>
                  <option value="CONTACT_FULL_NAME">{ar ? "الاسم الكامل لجهة الاتصال" : "Nom complet du contact"}</option>
                </>
              )}
            </select>
          </label>

          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-semibold text-[#334155]">
              {ar ? "تصفية حسب المرحلة" : "Segment — Étape pipeline"}
            </span>
            <select
              value={stageId}
              onChange={(e) => {
                setStageId(e.target.value);
                resetPreview();
              }}
              className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
            >
              <option value="">{ar ? "كل المراحل" : "Toutes les étapes"}</option>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.pipelineName} — {s.name}
                </option>
              ))}
            </select>
          </label>

          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-semibold text-[#334155]">{ar ? "تصفية حسب الوسم" : "Segment — Tag CRM"}</span>
            <select
              value={tagId}
              onChange={(e) => {
                setTagId(e.target.value);
                resetPreview();
              }}
              className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
            >
              <option value="">{ar ? "كل الوسوم" : "Tous les tags"}</option>
              {tags.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>

          <div className="flex items-end">
            <button
              type="button"
              onClick={handlePreview}
              disabled={previewing || !selectedTemplate}
              className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 text-sm font-semibold text-[var(--admin-primary)]"
            >
              {previewing
                ? ar
                  ? "جارٍ حساب الجمهور..."
                  : "Calcul en cours..."
                : ar
                  ? "معاينة الجمهور المؤهل"
                  : "Prévisualiser l’audience"}
            </button>
          </div>

          {preview ? (
            <div className="md:col-span-2 space-y-3 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs">
                <div>
                  <span className="text-[#64748B]">{ar ? "إجمالي الشريحة" : "Dans le segment"}</span>
                  <strong className="block text-base text-[#0F172A] tabular-nums">{preview.totalInSegment}</strong>
                </div>
                <div>
                  <span className="text-[#065F46] font-semibold">{ar ? "مؤهلون للإرسال" : "Éligibles"}</span>
                  <strong className="block text-base text-[#065F46] tabular-nums">{preview.eligibleCount}</strong>
                </div>
                <div>
                  <span className="text-[#64748B]">{ar ? "بدون موافقة" : "Sans opt-in"}</span>
                  <strong className="block text-base text-[#0F172A] tabular-nums">{preview.skippedNoConsent}</strong>
                </div>
                <div>
                  <span className="text-[#64748B]">{ar ? "محظور / منسحب" : "Supprimés / Opt-out"}</span>
                  <strong className="block text-base text-[#0F172A] tabular-nums">
                    {preview.skippedSuppressedOrOptOut}
                  </strong>
                </div>
                <div>
                  <span className="text-[#64748B]">{ar ? "رقم غير صالح" : "Téléphone invalide"}</span>
                  <strong className="block text-base text-[#0F172A] tabular-nums">{preview.skippedInvalidPhone}</strong>
                </div>
                <div>
                  <span className="text-[#64748B]">{ar ? "رقم مكرر" : "Doublons tél."}</span>
                  <strong className="block text-base text-[#0F172A] tabular-nums">{preview.skippedDuplicatePhone}</strong>
                </div>
              </div>

              {preview.sampleRecipients.length > 0 ? (
                <p className="text-xs text-[#475569]">
                  {ar ? "عينة مؤهلة:" : "Aperçu destinataires : "}
                  {preview.sampleRecipients
                    .slice(0, 5)
                    .map((r) => `${r.firstName} ${r.lastName}`)
                    .join(", ")}
                </p>
              ) : null}

              <label className="flex items-start gap-2.5 text-sm text-[#0F172A]">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-1 h-4 w-4"
                />
                <span>
                  {ar
                    ? `أؤكد جدولة إرسال قالب "${selectedTemplate?.name}" إلى ${preview.eligibleCount} جهة اتصال موافقة (المتبقي اليوم: ${preview.remainingToday}).`
                    : `Je confirme la mise en file du modèle « ${selectedTemplate?.name} » pour ${preview.eligibleCount} contact(s) consentant(s) (quota restant : ${preview.remainingToday}).`}
                </span>
              </label>

              <div>
                <button
                  type="submit"
                  disabled={submitting || !confirmed || preview.eligibleCount === 0 || !name.trim()}
                  className="admin-primary-button"
                >
                  {submitting
                    ? ar
                      ? "جارٍ الجدولة..."
                      : "Mise en file..."
                    : ar
                      ? "تأكيد وإرسال إلى الطابور"
                      : "Confirmer et mettre en file"}
                </button>
              </div>
            </div>
          ) : null}
        </form>

        {feedback ? (
          <p
            role="status"
            className={`mt-4 rounded-lg border px-3.5 py-2.5 text-sm font-medium ${
              feedback.kind === "ok"
                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                : "border-[#FECDD3] bg-[#FFF1F2] text-[#9F1239]"
            }`}
          >
            {feedback.text}
          </p>
        ) : null}
      </section>

      <section className="admin-table-surface" aria-labelledby="crm-bcast-history-heading">
        <div className="border-b border-[#E2E8F0] px-5 py-4">
          <h2 id="crm-bcast-history-heading" className="text-base font-bold text-[#0F172A]">
            {ar ? "سجل حملات الإرسال" : "Historique des diffusions"}
          </h2>
        </div>
        <div className="admin-table-scroll">
          <table className="admin-data-table text-xs [&_th]:px-3 [&_td]:px-3">
            <thead>
              <tr>
                <th>{ar ? "الحملة" : "Campagne"}</th>
                <th>{ar ? "القالب" : "Modèle"}</th>
                <th>{ar ? "الحالة" : "Statut"}</th>
                <th className="numeric">{ar ? "مستهدف" : "Ciblés"}</th>
                <th className="numeric">{ar ? "بالطابور" : "En file"}</th>
                <th className="numeric">{ar ? "مُرسل" : "Envoyés"}</th>
                <th className="numeric">{ar ? "مُسلّم / مقروء" : "Livrés / Lus"}</th>
                <th className="numeric">{ar ? "فشل / مستبعد" : "Échecs / Ign."}</th>
                <th>{ar ? "التفاصيل" : "Détail"}</th>
              </tr>
            </thead>
            <tbody>
              {initialBroadcasts.map((b) => (
                <tr key={b.id}>
                  <td data-label={ar ? "الحملة" : "Campagne"}>
                    <strong>{b.name}</strong>
                    <div className="text-xs text-[#64748B]">{b.dailyWindowKey}</div>
                  </td>
                  <td data-label={ar ? "القالب" : "Modèle"}>
                    {b.templateName} ({b.templateLanguage})
                  </td>
                  <td data-label={ar ? "الحالة" : "Statut"}>
                    <span
                      className={`admin-stat-tag ${
                        b.status === "COMPLETED" ? "is-success" : b.status === "PARTIAL_FAILURE" ? "is-failed" : ""
                      }`}
                    >
                      {b.status}
                    </span>
                  </td>
                  <td data-label={ar ? "مستهدف" : "Ciblés"} className="numeric">{b.totalTargeted}</td>
                  <td data-label={ar ? "بالطابور" : "En file"} className="numeric">{b.deliveryCounts.queued}</td>
                  <td data-label={ar ? "مُرسل" : "Envoyés"} className="numeric">{b.deliveryCounts.sent}</td>
                  <td data-label={ar ? "مُسلّم / مقروء" : "Livrés / Lus"} className="numeric">
                    {b.deliveryCounts.delivered + b.deliveryCounts.read}
                  </td>
                  <td data-label={ar ? "فشل / مستبعد" : "Échecs / Ign."} className="numeric">
                    {b.deliveryCounts.failed} / {b.deliveryCounts.skipped}
                  </td>
                  <td data-label={ar ? "التفاصيل" : "Détail"}>
                    <button
                      type="button"
                      onClick={() => inspectRecipients(b)}
                      className="admin-row-link"
                    >
                      {ar ? "عرض المستلمين" : "Voir destinataires"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {initialBroadcasts.length === 0 ? (
          <div className="admin-empty-state">
            <strong>{ar ? "لا توجد حملات بعد" : "Aucune diffusion lancée"}</strong>
          </div>
        ) : null}
      </section>

      {detailBroadcast ? (
        <section className="admin-table-surface" aria-labelledby="crm-bcast-detail-heading">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-4">
            <h3 id="crm-bcast-detail-heading" className="text-sm font-bold text-[#0F172A]">
              {ar ? `مستلمو: ${detailBroadcast.name}` : `Destinataires — ${detailBroadcast.name}`}
            </h3>
            <button
              type="button"
              onClick={() => setDetailBroadcast(null)}
              className="inline-flex min-h-[44px] items-center px-3 text-xs font-semibold text-[#64748B]"
            >
              {ar ? "إغلاق" : "Fermer"}
            </button>
          </div>
          <div className="admin-table-scroll">
            <table className="admin-data-table">
              <thead>
                <tr>
                  <th>{ar ? "الاسم" : "Contact"}</th>
                  <th>{ar ? "الهاتف" : "Téléphone"}</th>
                  <th>{ar ? "الحالة" : "Statut"}</th>
                  <th>{ar ? "السبب / الخطأ" : "Code / Motif"}</th>
                </tr>
              </thead>
              <tbody>
                {detailBroadcast.recipients.map((r) => (
                  <tr key={r.id}>
                    <td data-label={ar ? "الاسم" : "Contact"}>
                      {r.firstName} {r.lastName}
                    </td>
                    <td data-label={ar ? "الهاتف" : "Téléphone"} dir="ltr">+{r.normalizedPhone}</td>
                    <td data-label={ar ? "الحالة" : "Statut"}>{r.status}</td>
                    <td data-label={ar ? "السبب / الخطأ" : "Code / Motif"}>{r.skipOrErrorCode ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
