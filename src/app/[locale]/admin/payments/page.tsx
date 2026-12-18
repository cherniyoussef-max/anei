import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDate, formatMillimes, isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";
import { getAdminPaymentsList, getPendingRefundsAdmin } from "@/modules/admin/queries/admin-operations";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminSectionCard } from "@/modules/admin/components/AdminSectionCard";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";
import { AdminPaymentActions } from "@/components/admin/AdminPaymentActions";
import { PendingRefundsSection } from "@/components/admin/PendingRefundsSection";
import { AdminFilterSheet } from "@/components/admin/AdminFilterSheet";

export const dynamic = "force-dynamic";

function formatProviderLabel(provider: string, ar: boolean) {
  if (provider === "flouci") return ar ? "Flouci (قديم)" : "Flouci (ancien)";
  if (provider === "clictopay") return "ClicToPay";
  if (provider === "mock") return "Mock";
  return provider;
}

export default async function AdminPaymentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireAdminPermission(locale, "payments.read");
  const canReconcile = hasAdminPermission(String(session.user.role), "payments.reconcile", session.adminStaffRoles);
  const canReadMarketing = hasAdminPermission(String(session.user.role), "crm.read", session.adminStaffRoles);

  const ar = locale === "ar";
  const query = await searchParams;
  const q = typeof query.q === "string" ? query.q : undefined;
  const status = typeof query.status === "string" ? query.status : undefined;
  const page = typeof query.page === "string" ? Number(query.page) : 1;

  const [data, pendingRefunds] = await Promise.all([
    getAdminPaymentsList({ q, status, page, limit: 25 }),
    getPendingRefundsAdmin(50),
  ]);

  const buildHref = (targetPage: number) => {
    const next = new URLSearchParams();
    if (q) next.set("q", q);
    if (status) next.set("status", status);
    next.set("page", String(targetPage));
    return `/${locale}/admin/payments?${next.toString()}`;
  };

  return (
    <>
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "العمليات المالية" : "Finance & Passerelles"}
        title={ar ? "معاملات الدفع الإلكتروني" : "Transactions de paiement"}
        description={
          ar
            ? `متابعة بوابة الدفع (ClicToPay) وحركات التحصيل بإجمالي ${formatMillimes(data.stats.total_amount, locale)}.`
            : `Contrôle des flux monétiques (ClicToPay, Mock) pour un total encaissé net de ${formatMillimes(data.stats.total_amount, locale)}.`
        }
        actions={
          <div className="flex items-center gap-2">
            <Link className="admin-secondary-button" href={`/${locale}/admin/orders`}>
              {ar ? "سجل الطلبات" : "Commandes"}
            </Link>
            {canReadMarketing ? (
              <Link className="admin-secondary-button" href={`/${locale}/admin/marketing`}>
                {ar ? "تحليلات المبيعات" : "Marketing & Ventes"}
              </Link>
            ) : null}
          </div>
        }
      />

      <PendingRefundsSection locale={locale} items={pendingRefunds} canReconcile={canReconcile} />

      <section className="admin-kpi-grid" aria-label={ar ? "مؤشرات الدفع" : "Indicateurs monétiques"}>
        <article>
          <span>{ar ? "إجمالي المعاملات" : "Transactions"}</span>
          <strong>{data.stats.total}</strong>
          <small>{ar ? "عبر جميع البوابات" : "toutes passerelles"}</small>
        </article>
        <article>
          <span>{ar ? "مدفوعة ومؤكدة" : "Règlements validés"}</span>
          <strong>{data.stats.paid}</strong>
          <small>{ar ? "تحصيل ناجح" : "fonds confirmés"}</small>
        </article>
        <article>
          <span>{ar ? "قيد الانتظار" : "En cours"}</span>
          <strong>{data.stats.pending}</strong>
          <small>{ar ? "في انتظار التأكيد" : "en cours d'autorisation"}</small>
        </article>
        <article>
          <span>{ar ? "حجم التحصيل الصافي" : "Volume net encaissé"}</span>
          <strong>{formatMillimes(data.stats.total_amount, locale)}</strong>
          <small>{ar ? "بالدينار التونسي" : "en TND validé"}</small>
        </article>
      </section>

      <AdminSectionCard
        title={ar ? "البحث والتصفية" : "Filtres des transactions"}
        subtitle={ar ? "البحث بمعرف المعاملة أو البوابة أو العميل" : "Rechercher par référence, passerelle monétique ou identifiant client"}
        bodyClassName="p-4"
      >
        <AdminFilterSheet
          locale={locale}
          activeCount={(q ? 1 : 0) + (status && status !== "all" ? 1 : 0)}
          resetHref={`/${locale}/admin/payments`}
          title={ar ? "البحث والتصفية" : "Filtres des transactions"}
        >
          <form className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end" method="get" role="search">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-slate-600">{ar ? "البحث" : "Recherche"}</span>
              <input
                name="q"
                defaultValue={q}
                placeholder={ar ? "معرف المعاملة، معرف البوابة، أو البريد..." : "ID transaction, réf. externe ou client..."}
                className="min-h-[44px] px-3 rounded-md border border-slate-200 text-sm focus:outline-none focus:border-[var(--brand-primary)]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-slate-600">{ar ? "الحالة" : "Statut"}</span>
              <select
                name="status"
                defaultValue={status ?? "all"}
                className="min-h-[44px] px-3 rounded-md border border-slate-200 text-sm bg-white focus:outline-none focus:border-[var(--brand-primary)]"
              >
                <option value="all">{ar ? "جميع الحالات" : "Tous les statuts"}</option>
                <option value="paid">{ar ? "مؤكد (مدفوع)" : "Payé (Confirmé)"}</option>
                <option value="pending">{ar ? "قيد المعالجة" : "En attente"}</option>
                <option value="partially_refunded">{ar ? "استرداد جزئي" : "Partiellement remboursé"}</option>
                <option value="refunded">{ar ? "مسترد بالكامل" : "Remboursé"}</option>
                <option value="failed">{ar ? "فاشل / ملغى" : "Échoué / Annulé"}</option>
              </select>
            </label>
            <button type="submit" className="admin-primary-button min-h-[44px] justify-center">
              {ar ? "تصفية" : "Filtrer"}
            </button>
          </form>
        </AdminFilterSheet>
      </AdminSectionCard>

      <AdminSectionCard
        title={ar ? "سجل المدفوعات" : "Journal des transactions"}
        subtitle={ar ? `${data.total} معاملة مسجلة` : `${data.total} transaction(s) enregistrée(s)`}
        bodyClassName="p-0"
      >
        <div className="admin-table-scroll">
          <table className="admin-data-table">
            <thead>
              <tr>
                <th>{ar ? "معرف المعاملة" : "Réf. transaction"}</th>
                <th>{ar ? "البوابة" : "Passerelle"}</th>
                <th>{ar ? "العميل" : "Client"}</th>
                <th>{ar ? "المنتج المرتبط" : "Objet"}</th>
                <th>{ar ? "المبلغ" : "Montant"}</th>
                <th>{ar ? "الحالة" : "Statut"}</th>
                <th>{ar ? "التاريخ" : "Date"}</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.id}>
                  <td data-label={ar ? "معرف المعاملة" : "Réf. transaction"}>
                    <span className="mono text-xs text-slate-800 bg-slate-100 px-2 py-0.5 rounded block">
                      #{row.id.slice(0, 8)}
                    </span>
                    {row.external_payment_id ? (
                      <small className="mono text-xs text-slate-400 block mt-0.5" title={row.external_payment_id}>
                        ext: {row.external_payment_id.slice(0, 16)}...
                      </small>
                    ) : null}
                  </td>
                  <td data-label={ar ? "البوابة" : "Passerelle"}>
                    <span className="text-xs font-semibold px-2 py-1 bg-slate-100 rounded text-slate-700">
                      {formatProviderLabel(row.provider, ar)}
                    </span>
                  </td>
                  <td data-label={ar ? "العميل" : "Client"}>
                    <Link
                      href={`/${locale}/admin/users/${row.user_id}`}
                      className="hover:underline font-semibold text-[var(--admin-primary)] block"
                    >
                      {row.user_name}
                    </Link>
                    <small className="admin-cell-subtitle block text-xs text-slate-500">{row.user_email}</small>
                  </td>
                  <td data-label={ar ? "المنتج المرتبط" : "Objet"}>
                    <span className="font-medium text-slate-900">{row.item_label}</span>
                  </td>
                  <td data-label={ar ? "المبلغ" : "Montant"}>
                    <strong className="text-slate-900 tabular-nums block">
                      {formatMillimes(row.amount_millimes, locale)}
                    </strong>
                    {row.refunded_millimes > 0 ? (
                      <small className="text-xs text-rose-700 tabular-nums block">
                        {ar
                          ? `مسترد: ${formatMillimes(row.refunded_millimes, locale)}`
                          : `Remboursé : ${formatMillimes(row.refunded_millimes, locale)}`}
                      </small>
                    ) : null}
                    {row.pending_refund_millimes > 0 ? (
                      <small className="text-xs text-amber-700 tabular-nums block">
                        {ar
                          ? `قيد التحقق: ${formatMillimes(row.pending_refund_millimes, locale)}`
                          : `À vérifier : ${formatMillimes(row.pending_refund_millimes, locale)}`}
                      </small>
                    ) : null}
                  </td>
                  <td data-label={ar ? "الحالة" : "Statut"}>
                    <span
                      className={`admin-status ${
                        row.pending_refund_millimes > 0
                          ? "is-warning"
                          : row.status === "paid"
                          ? "is-success"
                          : row.status === "pending" || row.status === "partially_refunded"
                          ? "is-warning"
                          : "is-danger"
                      }`}
                    >
                      {row.pending_refund_millimes > 0
                        ? ar
                          ? "قيد التحقق"
                          : "à vérifier"
                        : row.status === "paid"
                        ? ar
                          ? "مقبول"
                          : "Payé"
                        : row.status === "pending"
                        ? ar
                          ? "قيد التحقق"
                          : "En attente"
                        : row.status === "partially_refunded"
                        ? ar
                          ? "استرداد جزئي"
                          : "Partiel. remboursé"
                        : row.status === "refunded"
                        ? ar
                          ? "مسترد"
                          : "Remboursé"
                        : ar
                        ? "مرفوض"
                        : "Rejeté"}
                    </span>
                  </td>
                  <td data-label={ar ? "التاريخ" : "Date"} className="text-sm text-slate-600">{formatDate(row.created_at, locale)}</td>
                  <td data-label={ar ? "إجراءات" : "Actions"}>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <AdminPaymentActions
                        paymentId={row.id}
                        orderId={row.order_id}
                        provider={row.provider}
                        status={row.status}
                        amountMillimes={row.amount_millimes}
                        refundedMillimes={row.refunded_millimes}
                        pendingRefundMillimes={row.pending_refund_millimes}
                        itemLabel={row.item_label}
                        userName={row.user_name}
                        locale={locale}
                        canReconcile={canReconcile}
                      />
                      <Link
                        className="admin-row-link"
                        href={`/${locale}/admin/orders?q=${row.order_id}`}
                      >
                        {ar ? "الطلب" : "Commande"}
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!data.items.length ? (
          <div className="admin-empty-state p-8 text-center">
            <strong className="text-slate-800">{ar ? "لا توجد معاملات مطابقة" : "Aucune transaction trouvée"}</strong>
            <p className="text-sm text-slate-500 mt-1">
              {ar
                ? "جرّب تغيير كلمات البحث أو معايير التصفية."
                : "Modifiez votre recherche ou réinitialisez les filtres."}
            </p>
          </div>
        ) : null}

        <nav className="admin-pagination" aria-label={ar ? "ترقيم الصفحات" : "Pagination"}>
          <Link
            aria-disabled={data.page <= 1}
            tabIndex={data.page <= 1 ? -1 : undefined}
            href={buildHref(Math.max(1, data.page - 1))}
          >
            {ar ? "السابق" : "Précédent"}
          </Link>
          <span>
            {ar
              ? `صفحة ${data.page} من ${data.totalPages} (${data.total} معاملة)`
              : `Page ${data.page} sur ${data.totalPages} (${data.total} transactions)`}
          </span>
          <Link
            aria-disabled={data.page >= data.totalPages}
            tabIndex={data.page >= data.totalPages ? -1 : undefined}
            href={buildHref(Math.min(data.totalPages, data.page + 1))}
          >
            {ar ? "التالي" : "Suivant"}
          </Link>
        </nav>
      </AdminSectionCard>

      <AdminFooter locale={locale} />
    </>
  );
}
