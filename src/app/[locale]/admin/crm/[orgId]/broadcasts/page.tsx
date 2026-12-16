import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { authorizeAdminCrmOrgAccess } from "@/server/services/crm-advanced-auth";
import { listCrmBroadcasts } from "@/server/queries/crm-advanced";
import { getStagesForPipelines, listCrmPipelines, listCrmTags } from "@/server/queries/crm";
import { getWhatsAppAccountForOrg, listWhatsAppTemplates } from "@/server/queries/whatsapp";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminCrmBroadcastsClient } from "@/components/admin/AdminCrmBroadcastsClient";

export const dynamic = "force-dynamic";

export default async function AdminCrmBroadcastsPage({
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

  const [account, templates, pipelines, tags, broadcastList] = await Promise.all([
    getWhatsAppAccountForOrg(orgId),
    listWhatsAppTemplates(orgId),
    listCrmPipelines(orgId),
    listCrmTags(orgId),
    listCrmBroadcasts(orgId, 30),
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

  const serializedBroadcasts = broadcastList.broadcasts.map((b) => ({
    id: b.id,
    name: b.name,
    templateName: b.templateName,
    templateLanguage: b.templateLanguage,
    status: b.status,
    totalTargeted: b.totalTargeted,
    skippedNoConsent: b.skippedNoConsent,
    skippedSuppressedOrOptOut: b.skippedSuppressedOrOptOut,
    skippedInvalidPhone: b.skippedInvalidPhone,
    skippedDuplicatePhone: b.skippedDuplicatePhone,
    dailyWindowKey: b.dailyWindowKey,
    queuedAt: b.queuedAt.toISOString(),
    deliveryCounts: b.deliveryCounts,
  }));

  return (
    <>
      <AdminPageHeader
        locale={locale}
        eyebrow={auth.organizationName}
        title={ar ? "حملات البث عبر واتساب" : "Diffusions WhatsApp"}
        description={
          ar
            ? "بث جماعي بقوالب معتمدة حصريًا، معاينة المستفيدين المؤهلين، وحد يومي محمي لكل مؤسسة."
            : "Campagnes par modèles approuvés uniquement, aperçu d’audience côté serveur et quota journalier par organisation."
        }
        actions={
          <>
            <Link className="admin-row-link" href={`/${locale}/admin/crm/${orgId}`}>
              {ar ? "جهات الاتصال" : "Contacts"}
            </Link>
            <Link className="admin-row-link" href={`/${locale}/admin/crm/${orgId}/automations`}>
              {ar ? "الأتمتة" : "Automatisations"}
            </Link>
            <Link className="admin-row-link" href={`/${locale}/admin/crm/${orgId}/whatsapp`}>
              {ar ? "إعدادات واتساب" : "WhatsApp"}
            </Link>
            <Link className="admin-row-link" href={`/${locale}/admin/crm/${orgId}/reports`}>
              {ar ? "التقارير" : "Rapports"}
            </Link>
          </>
        }
      />

      <AdminCrmBroadcastsClient
        organizationId={orgId}
        locale={locale}
        accountStatus={account?.status ?? null}
        templates={serializedTemplates}
        stages={serializedStages}
        tags={serializedTags}
        initialBroadcasts={serializedBroadcasts}
        initialQuota={broadcastList.quota}
      />
    </>
  );
}
