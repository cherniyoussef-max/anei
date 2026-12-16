import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { authorizeAdminCrmOrgAccess } from "@/server/services/crm-advanced-auth";
import { listCrmAutomationRules, listCrmAutomationRuns } from "@/server/queries/crm-advanced";
import { getStagesForPipelines, listCrmPipelines, listCrmTags } from "@/server/queries/crm";
import { listWhatsAppTemplates } from "@/server/queries/whatsapp";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminCrmAutomationsClient } from "@/components/admin/AdminCrmAutomationsClient";

export const dynamic = "force-dynamic";

export default async function AdminCrmAutomationsPage({
  params,
}: {
  params: Promise<{ locale: string; orgId: string }>;
}) {
  const { locale, orgId } = await params;
  if (!isLocale(locale) || !z.string().uuid().safeParse(orgId).success) notFound();

  const current = await requireAdminPermission(locale, "crm.read");
  const auth = await authorizeAdminCrmOrgAccess({
    userId: current.user.id,
    platformRole: String(current.user.role),
    adminStaffRoles: current.adminStaffRoles,
    organizationId: orgId,
    platformPermission: "crm.read",
    minOrgRole: "STAFF",
  });
  if (!auth.allowed) notFound();

  const ar = locale === "ar";

  const [rules, runs, templates, pipelines, tags] = await Promise.all([
    listCrmAutomationRules(orgId),
    listCrmAutomationRuns(orgId, undefined, 40),
    listWhatsAppTemplates(orgId),
    listCrmPipelines(orgId),
    listCrmTags(orgId),
  ]);

  const stagesRaw = await getStagesForPipelines(pipelines.map((p) => p.id));
  const pipelineNameById = new Map(pipelines.map((p) => [p.id, p.name]));

  const serializedStages = stagesRaw.map((s) => ({
    id: s.id,
    name: s.name,
    pipelineName: pipelineNameById.get(s.pipelineId) ?? "",
  }));

  const serializedTags = tags.map((t) => ({ id: t.id, name: t.name }));

  const serializedTemplates = templates.map((t) => ({
    id: t.id,
    name: t.name,
    language: t.language,
    status: t.status,
    parameterCount: t.parameterCount,
  }));

  const serializedRules = rules.map((r) => ({
    id: r.id,
    name: r.name,
    triggerEventType: r.triggerEventType,
    conditionStageId: r.conditionStageId,
    conditionStageName: r.conditionStageName,
    conditionTagId: r.conditionTagId,
    conditionTagName: r.conditionTagName,
    actionType: r.actionType,
    templateId: r.templateId,
    templateName: r.templateName,
    templateLanguage: r.templateLanguage,
    templateStatus: r.templateStatus,
    parameterMode: r.parameterMode,
    targetTagId: r.targetTagId,
    targetTagName: r.targetTagName,
    status: r.status,
    lastTriggeredAt: r.lastTriggeredAt ? r.lastTriggeredAt.toISOString() : null,
  }));

  const serializedRuns = runs.map((run) => ({
    id: run.id,
    ruleId: run.ruleId,
    ruleName: run.ruleName,
    contactId: run.contactId,
    contactFirstName: run.contactFirstName,
    contactLastName: run.contactLastName,
    triggerEventType: run.triggerEventType,
    status: run.status,
    skipReason: run.skipReason,
    lastErrorCode: run.lastErrorCode,
    lastErrorMessage: run.lastErrorMessage,
    createdAt: run.createdAt.toISOString(),
  }));

  return (
    <>
      <AdminPageHeader
        locale={locale}
        eyebrow={auth.organizationName}
        title={ar ? "أتمتة إدارة العملاء" : "Automatisations CRM"}
        description={
          ar
            ? "قواعد محدودة النطاق تُنفَّذ عبر طابور المهام مع التحقق من الموافقة وبدون حلقات تكرار."
            : "Règles bornées exécutées de manière idempotente via la file d’attente, avec vérification du consentement et protection anti-boucle."
        }
        actions={
          <>
            <Link className="admin-row-link" href={`/${locale}/admin/crm/${orgId}`}>
              {ar ? "جهات الاتصال" : "Contacts"}
            </Link>
            <Link className="admin-row-link" href={`/${locale}/admin/crm/${orgId}/broadcasts`}>
              {ar ? "الحملات" : "Diffusions"}
            </Link>
            <Link className="admin-row-link" href={`/${locale}/admin/crm/${orgId}/reports`}>
              {ar ? "التقارير" : "Rapports"}
            </Link>
          </>
        }
      />

      <AdminCrmAutomationsClient
        organizationId={orgId}
        locale={locale}
        templates={serializedTemplates}
        stages={serializedStages}
        tags={serializedTags}
        initialRules={serializedRules}
        initialRuns={serializedRuns}
      />
    </>
  );
}
