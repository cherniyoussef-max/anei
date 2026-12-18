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

type RuleItem = {
  id: string;
  name: string;
  triggerEventType: string;
  conditionStageId: string | null;
  conditionStageName: string | null;
  conditionTagId: string | null;
  conditionTagName: string | null;
  actionType: string;
  templateId: string | null;
  templateName: string | null;
  templateLanguage: string | null;
  templateStatus: string | null;
  parameterMode: string;
  targetTagId: string | null;
  targetTagName: string | null;
  status: string;
  lastTriggeredAt: string | null;
};

type RunItem = {
  id: string;
  ruleId: string;
  ruleName: string;
  contactId: string;
  contactFirstName: string;
  contactLastName: string;
  triggerEventType: string;
  status: string;
  skipReason: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  createdAt: string;
};

const TRIGGER_LABELS: Record<string, { fr: string; ar: string }> = {
  CONTACT_CREATED: { fr: "Nouveau contact créé", ar: "إنشاء جهة اتصال جديدة" },
  STAGE_CHANGED: { fr: "Changement d’étape pipeline", ar: "تغيير مرحلة المسار" },
  TAG_ATTACHED: { fr: "Ajout d’un tag CRM", ar: "إضافة وسم CRM" },
  APPOINTMENT_CREATED: { fr: "Rendez-vous planifié", ar: "إنشاء موعد" },
  ASSESSMENT_COMPLETED: { fr: "Évaluation complétée", ar: "اكتمال التقييم" },
  ADMISSION_ACCEPTED: { fr: "Admission acceptée", ar: "قبول الطلب" },
  ADMISSION_REJECTED: { fr: "Admission refusée", ar: "رفض الطلب" },
};

const ACTION_LABELS: Record<string, { fr: string; ar: string }> = {
  SEND_WHATSAPP_TEMPLATE: { fr: "Envoyer un modèle WhatsApp approuvé", ar: "إرسال قالب واتساب معتمد" },
  ATTACH_TAG: { fr: "Attacher un tag CRM (sans boucle)", ar: "إرفاق وسم CRM (بدون حلقة تكرار)" },
};

export function AdminCrmAutomationsClient({
  organizationId,
  locale,
  templates,
  stages,
  tags,
  initialRules,
  initialRuns,
}: {
  organizationId: string;
  locale: string;
  templates: TemplateItem[];
  stages: StageItem[];
  tags: TagItem[];
  initialRules: RuleItem[];
  initialRuns: RunItem[];
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const approvedTemplates = templates.filter((t) => t.status === "APPROVED" && t.parameterCount <= 1);
  const nonApprovedCount = templates.filter((t) => t.status !== "APPROVED").length;

  const [name, setName] = useState("");
  const [triggerEventType, setTriggerEventType] = useState("CONTACT_CREATED");
  const [conditionStageId, setConditionStageId] = useState("");
  const [conditionTagId, setConditionTagId] = useState("");
  const [actionType, setActionType] = useState<"SEND_WHATSAPP_TEMPLATE" | "ATTACH_TAG">("SEND_WHATSAPP_TEMPLATE");
  const [templateId, setTemplateId] = useState(approvedTemplates[0]?.id ?? "");
  const [parameterMode, setParameterMode] = useState<"NONE" | "CONTACT_FIRST_NAME" | "CONTACT_FULL_NAME">(
    approvedTemplates[0]?.parameterCount === 1 ? "CONTACT_FIRST_NAME" : "NONE",
  );
  const [targetTagId, setTargetTagId] = useState(tags[0]?.id ?? "");
  const [status, setStatus] = useState<"ACTIVE" | "DRAFT">("ACTIVE");
  const [saving, setSaving] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const selectedTemplate = approvedTemplates.find((t) => t.id === templateId) ?? null;

  function onSelectTemplate(nextId: string) {
    setTemplateId(nextId);
    const tpl = approvedTemplates.find((t) => t.id === nextId);
    if (tpl) {
      setParameterMode(tpl.parameterCount === 1 ? "CONTACT_FIRST_NAME" : "NONE");
    }
  }

  async function handleCreateRule(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);

    const payload: Record<string, unknown> = {
      organizationId,
      name,
      triggerEventType,
      conditionStageId: triggerEventType === "STAGE_CHANGED" && conditionStageId ? conditionStageId : null,
      conditionTagId: triggerEventType === "TAG_ATTACHED" && conditionTagId ? conditionTagId : null,
      actionType,
      status,
    };

    if (actionType === "SEND_WHATSAPP_TEMPLATE") {
      if (!selectedTemplate) {
        setSaving(false);
        setFeedback({
          kind: "error",
          text: ar ? "لا يوجد قالب واتساب معتمد متاح." : "Aucun modèle WhatsApp approuvé disponible.",
        });
        return;
      }
      payload.templateId = selectedTemplate.id;
      payload.templateLanguage = selectedTemplate.language;
      payload.parameterMode = parameterMode;
    } else {
      payload.targetTagId = targetTagId || null;
    }

    try {
      const res = await fetch("/api/admin/crm/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          kind: "error",
          text: json.error
            ? `${ar ? "خطأ:" : "Erreur :"} ${json.error}`
            : ar
              ? "تعذّر حفظ القاعدة."
              : "Impossible de créer la règle.",
        });
        return;
      }
      setName("");
      setFeedback({
        kind: "ok",
        text: ar ? "تم حفظ قاعدة الأتمتة بنجاح." : "Règle d’automatisation enregistrée.",
      });
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function toggleRuleStatus(rule: RuleItem, nextStatus: "ACTIVE" | "PAUSED") {
    setBusyRuleId(rule.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/crm/automations/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId, status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({
          kind: "error",
          text: json.error
            ? `${ar ? "تعذّر التحديث:" : "Échec de mise à jour :"} ${json.error}`
            : ar
              ? "تعذّر تحديث الحالة."
              : "Impossible de modifier le statut.",
        });
        return;
      }
      setFeedback({
        kind: "ok",
        text:
          nextStatus === "ACTIVE"
            ? ar
              ? "تم تفعيل القاعدة."
              : "Règle activée."
            : ar
              ? "تم إيقاف القاعدة مؤقتًا."
              : "Règle mise en pause.",
      });
      router.refresh();
    } finally {
      setBusyRuleId(null);
    }
  }

  return (
    <div className="space-y-6">
      <section className="admin-surface" aria-labelledby="crm-auto-create-heading">
        <header>
          <div>
            <span>{ar ? "أتمتة محددة النطاق" : "Règle CRM bornée"}</span>
            <h2 id="crm-auto-create-heading">
              {ar ? "إنشاء قاعدة أتمتة جديدة" : "Configurer une règle d’automatisation"}
            </h2>
          </div>
          {nonApprovedCount > 0 ? (
            <small className="admin-provider">
              {ar
                ? `${nonApprovedCount} قالب غير معتمد مستبعد`
                : `${nonApprovedCount} modèle(s) non approuvé(s) masqué(s)`}
            </small>
          ) : null}
        </header>

        <form onSubmit={handleCreateRule} className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-semibold text-[#334155]">
              {ar ? "اسم القاعدة" : "Nom de la règle"}
            </span>
            <input
              required
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={ar ? "مثال: ترحيب بعد القبول" : "Ex. : Accueil après admission"}
              className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
            />
          </label>

          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-semibold text-[#334155]">
              {ar ? "حدث التشغيل" : "Événement déclencheur"}
            </span>
            <select
              value={triggerEventType}
              onChange={(e) => setTriggerEventType(e.target.value)}
              className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
            >
              {Object.entries(TRIGGER_LABELS).map(([key, labels]) => (
                <option key={key} value={key}>
                  {ar ? labels.ar : labels.fr}
                </option>
              ))}
            </select>
          </label>

          {triggerEventType === "STAGE_CHANGED" ? (
            <label className="grid min-w-0 gap-1.5 text-sm">
              <span className="font-semibold text-[#334155]">
                {ar ? "شرط المرحلة (اختياري)" : "Étape cible requise (optionnel)"}
              </span>
              <select
                value={conditionStageId}
                onChange={(e) => setConditionStageId(e.target.value)}
                className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
              >
                <option value="">{ar ? "أي مرحلة" : "Toutes les étapes"}</option>
                {stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.pipelineName} — {s.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {triggerEventType === "TAG_ATTACHED" ? (
            <label className="grid min-w-0 gap-1.5 text-sm">
              <span className="font-semibold text-[#334155]">
                {ar ? "شرط الوسم (اختياري)" : "Tag requis (optionnel)"}
              </span>
              <select
                value={conditionTagId}
                onChange={(e) => setConditionTagId(e.target.value)}
                className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
              >
                <option value="">{ar ? "أي وسم" : "Tous les tags"}</option>
                {tags.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-semibold text-[#334155]">{ar ? "الإجراء" : "Action"}</span>
            <select
              value={actionType}
              onChange={(e) => setActionType(e.target.value as "SEND_WHATSAPP_TEMPLATE" | "ATTACH_TAG")}
              className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
            >
              {Object.entries(ACTION_LABELS).map(([key, labels]) => (
                <option key={key} value={key}>
                  {ar ? labels.ar : labels.fr}
                </option>
              ))}
            </select>
          </label>

          {actionType === "SEND_WHATSAPP_TEMPLATE" ? (
            <>
              <label className="grid min-w-0 gap-1.5 text-sm">
                <span className="font-semibold text-[#334155]">
                  {ar ? "قالب واتساب المعتمد" : "Modèle WhatsApp (APPROVED uniquement)"}
                </span>
                <select
                  value={templateId}
                  onChange={(e) => onSelectTemplate(e.target.value)}
                  disabled={!approvedTemplates.length}
                  className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
                >
                  {approvedTemplates.length === 0 ? (
                    <option value="">
                      {ar ? "لا توجد قوالب معتمدة" : "Aucun modèle APPROVED disponible"}
                    </option>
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
                  {ar ? "تعبئة المتغيرات" : "Paramètre du modèle"}
                </span>
                <select
                  value={parameterMode}
                  onChange={(e) =>
                    setParameterMode(e.target.value as "NONE" | "CONTACT_FIRST_NAME" | "CONTACT_FULL_NAME")
                  }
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
            </>
          ) : (
            <label className="grid min-w-0 gap-1.5 text-sm">
              <span className="font-semibold text-[#334155]">
                {ar ? "الوسم المراد إرفاقه" : "Tag cible à attacher"}
              </span>
              <select
                value={targetTagId}
                onChange={(e) => setTargetTagId(e.target.value)}
                disabled={!tags.length}
                className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
              >
                {tags.length === 0 ? (
                  <option value="">{ar ? "لا توجد وسوم" : "Aucun tag disponible"}</option>
                ) : (
                  tags.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))
                )}
              </select>
            </label>
          )}

          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-semibold text-[#334155]">{ar ? "الحالة الأولية" : "Statut initial"}</span>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as "ACTIVE" | "DRAFT")}
              className="w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A]"
            >
              <option value="ACTIVE">{ar ? "نشطة (ACTIVE)" : "Active (ACTIVE)"}</option>
              <option value="DRAFT">{ar ? "مسودة (DRAFT)" : "Brouillon (DRAFT)"}</option>
            </select>
          </label>

          <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs text-[#64748B]">
              {ar
                ? "تنفذ قواعد واتساب فقط لجهات الاتصال الموافقة والنشطة عبر طابور المهام الموثوق."
                : "Les actions passent exclusivement par la file outbox transactionnelle avec revérification du consentement et du statut APPROVED."}
            </p>
            <button
              type="submit"
              disabled={saving || (actionType === "SEND_WHATSAPP_TEMPLATE" && !approvedTemplates.length) || (actionType === "ATTACH_TAG" && !tags.length)}
              className="admin-primary-button"
            >
              {saving ? (ar ? "جارٍ الحفظ..." : "Enregistrement...") : ar ? "إنشاء القاعدة" : "Créer la règle"}
            </button>
          </div>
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

      <section className="admin-table-surface" aria-labelledby="crm-auto-rules-heading">
        <div className="border-b border-[#E2E8F0] px-5 py-4">
          <h2 id="crm-auto-rules-heading" className="text-base font-bold text-[#0F172A]">
            {ar ? `القواعد المضبوطة (${initialRules.length})` : `Règles configurées (${initialRules.length})`}
          </h2>
        </div>
        <div className="admin-table-scroll">
          <table className="admin-data-table">
            <thead>
              <tr>
                <th>{ar ? "الاسم" : "Règle"}</th>
                <th>{ar ? "المُشغّل والشرط" : "Déclencheur & condition"}</th>
                <th>{ar ? "الإجراء" : "Action"}</th>
                <th>{ar ? "الحالة" : "Statut"}</th>
                <th>{ar ? "التحكم" : "Contrôle"}</th>
              </tr>
            </thead>
            <tbody>
              {initialRules.map((rule) => {
                const triggerLabel = TRIGGER_LABELS[rule.triggerEventType]
                  ? ar
                    ? TRIGGER_LABELS[rule.triggerEventType].ar
                    : TRIGGER_LABELS[rule.triggerEventType].fr
                  : rule.triggerEventType;
                return (
                  <tr key={rule.id}>
                    <td data-label={ar ? "الاسم" : "Règle"}>
                      <strong>{rule.name}</strong>
                    </td>
                    <td data-label={ar ? "المُشغّل والشرط" : "Déclencheur & condition"}>
                      <span>{triggerLabel}</span>
                      {rule.conditionStageName ? (
                        <div className="text-xs text-[#64748B]">
                          {ar ? "المرحلة:" : "Étape :"} {rule.conditionStageName}
                        </div>
                      ) : null}
                      {rule.conditionTagName ? (
                        <div className="text-xs text-[#64748B]">
                          {ar ? "الوسم:" : "Tag :"} {rule.conditionTagName}
                        </div>
                      ) : null}
                    </td>
                    <td data-label={ar ? "الإجراء" : "Action"}>
                      {rule.actionType === "SEND_WHATSAPP_TEMPLATE" ? (
                        <div>
                          <span>
                            WhatsApp: {rule.templateName ?? "—"} ({rule.templateLanguage ?? "—"})
                          </span>
                          <div className="text-xs text-[#64748B]">
                            {ar ? "حالة القالب:" : "Modèle :"} {rule.templateStatus ?? "—"}
                          </div>
                        </div>
                      ) : (
                        <span>
                          {ar ? "إرفاق وسم:" : "Attacher tag :"} {rule.targetTagName ?? "—"}
                        </span>
                      )}
                    </td>
                    <td data-label={ar ? "الحالة" : "Statut"}>
                      <span
                        className={`admin-stat-tag ${
                          rule.status === "ACTIVE" ? "is-success" : rule.status === "PAUSED" ? "is-failed" : ""
                        }`}
                      >
                        {rule.status}
                      </span>
                    </td>
                    <td data-label={ar ? "التحكم" : "Contrôle"}>
                      <div className="admin-row-actions">
                        {rule.status !== "ACTIVE" ? (
                          <button
                            type="button"
                            disabled={busyRuleId === rule.id}
                            onClick={() => toggleRuleStatus(rule, "ACTIVE")}
                            className="min-h-[44px] rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs font-semibold text-[var(--brand-primary)]"
                          >
                            {ar ? "تفعيل" : "Activer"}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyRuleId === rule.id}
                            onClick={() => toggleRuleStatus(rule, "PAUSED")}
                            className="min-h-[44px] rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-semibold text-[#334155]"
                          >
                            {ar ? "إيقاف مؤقت" : "Mettre en pause"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {initialRules.length === 0 ? (
          <div className="admin-empty-state">
            <strong>{ar ? "لا توجد قواعد أتمتة بعد" : "Aucune règle configurée pour le moment"}</strong>
          </div>
        ) : null}
      </section>

      <section className="admin-table-surface" aria-labelledby="crm-auto-runs-heading">
        <div className="border-b border-[#E2E8F0] px-5 py-4">
          <h2 id="crm-auto-runs-heading" className="text-base font-bold text-[#0F172A]">
            {ar ? "أحدث عمليات التنفيذ (Outbox)" : "Dernières exécutions (file outbox)"}
          </h2>
        </div>
        <div className="admin-table-scroll">
          <table className="admin-data-table">
            <thead>
              <tr>
                <th>{ar ? "القاعدة" : "Règle"}</th>
                <th>{ar ? "جهة الاتصال" : "Contact"}</th>
                <th>{ar ? "الحدث" : "Événement"}</th>
                <th>{ar ? "الحالة" : "Statut"}</th>
                <th>{ar ? "السبب / الخطأ" : "Détail / Motif"}</th>
              </tr>
            </thead>
            <tbody>
              {initialRuns.map((run) => (
                <tr key={run.id}>
                  <td data-label={ar ? "القاعدة" : "Règle"}>{run.ruleName}</td>
                  <td data-label={ar ? "جهة الاتصال" : "Contact"}>
                    {run.contactFirstName} {run.contactLastName}
                  </td>
                  <td data-label={ar ? "الحدث" : "Événement"}>{run.triggerEventType}</td>
                  <td data-label={ar ? "الحالة" : "Statut"}>
                    <span
                      className={`admin-stat-tag ${
                        run.status === "SUCCEEDED" ? "is-success" : run.status === "FAILED" ? "is-failed" : ""
                      }`}
                    >
                      {run.status}
                    </span>
                  </td>
                  <td data-label={ar ? "السبب / الخطأ" : "Détail / Motif"}>{run.skipReason ?? run.lastErrorCode ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {initialRuns.length === 0 ? (
          <div className="admin-empty-state">
            <strong>{ar ? "لا توجد عمليات تنفيذ بعد" : "Aucune exécution enregistrée"}</strong>
          </div>
        ) : null}
      </section>
    </div>
  );
}
