import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { isLocale } from "@/lib/i18n";
import { crmReportWindows, type CrmReportWindow } from "@/modules/crm/domain/permissions";
import { requireAdminPermission } from "@/server/auth/session";
import { authorizeAdminCrmOrgAccess } from "@/server/services/crm-advanced-auth";
import { getCrmPipelineReport } from "@/server/queries/crm-advanced";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";

export const dynamic = "force-dynamic";

const WINDOW_LABELS: Record<CrmReportWindow, { fr: string; ar: string }> = {
  "7d": { fr: "7 derniers jours", ar: "آخر 7 أيام" },
  "30d": { fr: "30 derniers jours", ar: "آخر 30 يومًا" },
  "90d": { fr: "90 derniers jours", ar: "آخر 90 يومًا" },
  all: { fr: "Tout l’historique", ar: "كل السجل" },
};

function parseWindow(raw?: string): CrmReportWindow {
  return (crmReportWindows as readonly string[]).includes(raw ?? "")
    ? (raw as CrmReportWindow)
    : "30d";
}

export default async function AdminCrmReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; orgId: string }>;
  searchParams: Promise<{ window?: string }>;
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

  const sp = await searchParams;
  const windowKey = parseWindow(sp.window);
  const report = await getCrmPipelineReport(orgId, windowKey);
  const ar = locale === "ar";
  const formatDate = (iso: string) => iso.slice(0, 10);

  return (
    <>
      <AdminPageHeader
        locale={locale}
        eyebrow={auth.organizationName}
        title={ar ? "تقارير المسار والقنوات" : "Rapports pipeline & canaux"}
        description={
          ar
            ? "مؤشرات مجمّعة مباشرة من قاعدة البيانات لهذا التنظيم، بدون تقديرات أو أرقام افتراضية."
            : "Agrégats PostgreSQL strictement limités à l’organisation, avec fenêtres temporelles explicites."
        }
        actions={
          <>
            <Link className="admin-row-link" href={`/${locale}/admin/crm/${orgId}`}>
              {ar ? "جهات الاتصال" : "Contacts"}
            </Link>
            <Link className="admin-row-link" href={`/${locale}/admin/crm/${orgId}/automations`}>
              {ar ? "الأتمتة" : "Automatisations"}
            </Link>
            <Link className="admin-row-link" href={`/${locale}/admin/crm/${orgId}/broadcasts`}>
              {ar ? "الحملات" : "Diffusions"}
            </Link>
            <Link className="admin-row-link" href={`/${locale}/admin/analytics?organizationId=${orgId}`}>
              {ar ? "التحليلات الشاملة" : "Analytics"}
            </Link>
          </>
        }
      />

      <section className="admin-surface">
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div>
            <strong>{ar ? "الفترة الزمنية المحددة (UTC)" : "Fenêtre temporelle active (UTC)"}</strong>
            <p className="admin-muted-copy" style={{ margin: "4px 0 0" }}>
              {report.windowStartIso ? (
                <span dir="ltr">
                  {formatDate(report.windowStartIso)} → {formatDate(report.windowEndIso)}
                </span>
              ) : ar ? (
                <span>
                  من البداية حتى <span dir="ltr">{formatDate(report.windowEndIso)}</span>
                </span>
              ) : (
                `Depuis l’origine jusqu’au ${formatDate(report.windowEndIso)}`
              )}
            </p>
          </div>
          <nav
            aria-label={ar ? "اختيار الفترة الزمنية" : "Sélecteur de fenêtre temporelle"}
            style={{ display: "flex", flexWrap: "wrap", gap: 8 }}
          >
            {crmReportWindows.map((w) => {
              const active = w === report.window;
              return (
                <Link
                  key={w}
                  href={`/${locale}/admin/crm/${orgId}/reports?window=${w}`}
                  aria-current={active ? "page" : undefined}
                  className={active ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm"}
                >
                  {ar ? WINDOW_LABELS[w].ar : WINDOW_LABELS[w].fr}
                </Link>
              );
            })}
          </nav>
        </div>
      </section>

      <section className="admin-kpi-grid" aria-label={ar ? "ملخص جهات الاتصال" : "Synthèse contacts"}>
        <article className="admin-kpi-card">
          <span className="admin-kpi-label">{ar ? "جهات الاتصال النشطة" : "Contacts actifs"}</span>
          <strong className="admin-kpi-value">{report.contacts.activeTotal}</strong>
          <small className="admin-muted-copy">
            {ar
              ? `مؤرشفة: ${report.contacts.archivedTotal} · جديدة: ${report.contacts.createdInWindow}`
              : `Archivés : ${report.contacts.archivedTotal} · Nouveaux : ${report.contacts.createdInWindow}`}
          </small>
        </article>
        <article className="admin-kpi-card">
          <span className="admin-kpi-label">
            {ar ? "موافقة واتساب المؤهلة للإرسال" : "Consentement WhatsApp éligible"}
          </span>
          <strong className="admin-kpi-value">{report.contacts.whatsappOptInActive}</strong>
          <small className="admin-muted-copy">
            {ar
              ? `موقوف/منسحب: ${report.contacts.whatsappSuppressedOrOptOutActive}${report.contacts.whatsappOptInUnbound > 0 ? ` · غير مربوطة برقم: ${report.contacts.whatsappOptInUnbound}` : ""}`
              : `Supprimés / opt-out : ${report.contacts.whatsappSuppressedOrOptOutActive}${report.contacts.whatsappOptInUnbound > 0 ? ` · Historiques non liés : ${report.contacts.whatsappOptInUnbound}` : ""}`}
          </small>
        </article>
        <article className="admin-kpi-card">
          <span className="admin-kpi-label">{ar ? "تحولات المراحل" : "Transitions d’étapes"}</span>
          <strong className="admin-kpi-value">{report.stageTransitionsInWindow}</strong>
          <small className="admin-muted-copy">
            {ar
              ? `بدون مرحلة: ${report.contacts.activeWithoutStage}`
              : `Actifs sans étape : ${report.contacts.activeWithoutStage}`}
          </small>
        </article>
        <article className="admin-kpi-card">
          <span className="admin-kpi-label">{ar ? "رسائل واتساب المسلّمة / المقروءة" : "Messages livrés / lus"}</span>
          <strong className="admin-kpi-value">
            {report.messagingInWindow.outboundDelivered + report.messagingInWindow.outboundRead}
          </strong>
          <small className="admin-muted-copy">
            {ar
              ? `فشل: ${report.messagingInWindow.outboundFailed} · وارد: ${report.messagingInWindow.inboundReceived}`
              : `Échecs : ${report.messagingInWindow.outboundFailed} · Entrants : ${report.messagingInWindow.inboundReceived}`}
          </small>
        </article>
      </section>

      <section className="admin-surface">
        <h2>{ar ? "توزيع جهات الاتصال النشطة حسب المرحلة" : "Répartition des contacts actifs par étape"}</h2>
        <p className="admin-muted-copy">
          {ar
            ? "يعكس العدد الحالي لجهات الاتصال في حالة ACTIVE بكل مرحلة."
            : "État instantané des contacts au statut ACTIVE rattachés à chaque étape."}
        </p>
        {report.stages.length ? (
          <div className="admin-table-surface">
            <div className="admin-table-scroll">
              <table className="admin-data-table">
                <thead>
                  <tr>
                    <th>{ar ? "المسار" : "Pipeline"}</th>
                    <th>{ar ? "المرحلة" : "Étape"}</th>
                    <th>{ar ? "الترتيب" : "Position"}</th>
                    <th>{ar ? "جهات الاتصال النشطة" : "Contacts actifs"}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.stages.map((stage) => (
                    <tr key={stage.stageId}>
                      <td data-label={ar ? "المسار" : "Pipeline"}>{stage.pipelineName}</td>
                      <td data-label={ar ? "المرحلة" : "Étape"}><strong>{stage.stageName}</strong></td>
                      <td data-label={ar ? "الترتيب" : "Position"}>{stage.position}</td>
                      <td data-label={ar ? "جهات الاتصال النشطة" : "Contacts actifs"}>{stage.activeContactCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="admin-empty-state">
            <strong>{ar ? "لا توجد مراحل مسجلة" : "Aucune étape de pipeline configurée"}</strong>
          </div>
        )}
      </section>

      <section className="admin-surface">
        <h2>{ar ? "نشاط العمليات خلال الفترة" : "Activité opérationnelle sur la fenêtre"}</h2>
        <div className="admin-list">
          <article>
            <div>
              <strong>{ar ? "التقييمات" : "Évaluations"}</strong>
              <small>
                {ar
                  ? `مسودة: ${report.assessmentsInWindow.draft} · مكتملة: ${report.assessmentsInWindow.completed}`
                  : `Brouillons : ${report.assessmentsInWindow.draft} · Complétées : ${report.assessmentsInWindow.completed}`}
              </small>
            </div>
          </article>
          <article>
            <div>
              <strong>{ar ? "قرارات القبول" : "Admissions"}</strong>
              <small>
                {ar
                  ? `قيد الانتظار: ${report.admissionsInWindow.pending} · مقبولة: ${report.admissionsInWindow.accepted} · مرفوضة: ${report.admissionsInWindow.rejected}`
                  : `En attente : ${report.admissionsInWindow.pending} · Acceptées : ${report.admissionsInWindow.accepted} · Refusées : ${report.admissionsInWindow.rejected}`}
              </small>
            </div>
          </article>
          <article>
            <div>
              <strong>{ar ? "المواعيد" : "Rendez-vous"}</strong>
              <small>
                {ar
                  ? `مجدول: ${report.appointmentsInWindow.scheduled} · مؤكد: ${report.appointmentsInWindow.confirmed} · مكتمل: ${report.appointmentsInWindow.completed} · ملغى: ${report.appointmentsInWindow.cancelled} · تغيب: ${report.appointmentsInWindow.noShow}`
                  : `Planifiés : ${report.appointmentsInWindow.scheduled} · Confirmés : ${report.appointmentsInWindow.confirmed} · Complétés : ${report.appointmentsInWindow.completed} · Annulés : ${report.appointmentsInWindow.cancelled} · Absences : ${report.appointmentsInWindow.noShow}`}
              </small>
            </div>
          </article>
          <article>
            <div>
              <strong>{ar ? "الحملات والأتمتة" : "Diffusions & automatisations"}</strong>
              <small>
                {ar
                  ? `حملات منشأة: ${report.messagingInWindow.broadcastsCreated} · أتمتة ناجحة: ${report.messagingInWindow.automationRunsSucceeded} · متجاوزة: ${report.messagingInWindow.automationRunsSkipped} · فاشلة: ${report.messagingInWindow.automationRunsFailed}`
                  : `Diffusions créées : ${report.messagingInWindow.broadcastsCreated} · Exécutions réussies : ${report.messagingInWindow.automationRunsSucceeded} · Ignorées : ${report.messagingInWindow.automationRunsSkipped} · Échecs : ${report.messagingInWindow.automationRunsFailed}`}
              </small>
            </div>
          </article>
          <article>
            <div>
              <strong>{ar ? "تفاصيل حالة رسائل واتساب الصادرة" : "Détail des statuts WhatsApp sortants"}</strong>
              <small>
                {ar
                  ? `في الانتظار: ${report.messagingInWindow.outboundQueued} · مرسلة: ${report.messagingInWindow.outboundSent} · مسلّمة: ${report.messagingInWindow.outboundDelivered} · مقروءة: ${report.messagingInWindow.outboundRead} · فاشلة: ${report.messagingInWindow.outboundFailed}`
                  : `En file : ${report.messagingInWindow.outboundQueued} · Envoyés : ${report.messagingInWindow.outboundSent} · Livrés : ${report.messagingInWindow.outboundDelivered} · Lus : ${report.messagingInWindow.outboundRead} · Échecs : ${report.messagingInWindow.outboundFailed}`}
              </small>
            </div>
          </article>
        </div>
      </section>
    </>
  );
}
