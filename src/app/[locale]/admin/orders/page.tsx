import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDate, formatMillimes, isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";
import { getAdminOrdersList } from "@/modules/admin/queries/admin-operations";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminSectionCard } from "@/modules/admin/components/AdminSectionCard";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";
import { AdminFilterSheet } from "@/components/admin/AdminFilterSheet";

export const dynamic = "force-dynamic";

export default async function AdminOrdersPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireAdminPermission(locale, "orders.read");
  const canReadMarketing = hasAdminPermission(String(session.user.role), "crm.read", session.adminStaffRoles);

  const ar = locale === "ar";
  const query = await searchParams;
  const q = typeof query.q === "string" ? query.q : undefined;
  const status = typeof query.status === "string" ? query.status : undefined;
  const page = typeof query.page === "string" ? Number(query.page) : 1;

  const data = await getAdminOrdersList({ q, status, page, limit: 25 });

  const buildHref = (targetPage: number) => {
    const next = new URLSearchParams();
    if (q) next.set("q", q);
    if (status) next.set("status", status);
    next.set("page", String(targetPage));
    return `/${locale}/admin/orders?${next.toString()}`;
  };

  return (
    <>
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "العمليات التجارية" : "Commerce & Ventes"}
        title={ar ? "إدارة الطلبات" : "Commandes clients"}
        description={
          ar
            ? `متابعة ${data.stats.total} طلباً وإيرادات إجمالية قدرها ${formatMillimes(data.stats.total_revenue, locale)}.`
            : `Gestion des ${data.stats.total} commandes et encaissements pour un volume de ${formatMillimes(data.stats.total_revenue, locale)}.`
        }
        actions={
          <div className="flex items-center gap-2">
            <Link className="admin-secondary-button" href={`/${locale}/admin/payments`}>
              {ar ? "سجل المدفوعات" : "Transactions de paiement"}
            </Link>
            {canReadMarketing ? (
              <Link className="admin-secondary-button" href={`/${locale}/admin/marketing`}>
                {ar ? "تحليلات الجمهور" : "Audience & Ventes"}
              </Link>
            ) : null}
          </div>
        }
      />

      <section className="admin-kpi-grid" aria-label={ar ? "مؤشرات التجارة" : "Indicateurs commerciaux"}>
        <article>
          <span>{ar ? "إجمالي الطلبات" : "Commandes totales"}</span>
          <strong>{data.stats.total}</strong>
          <small>{ar ? "جميع العمليات" : "toutes commandes"}</small>
        </article>
        <article>
          <span>{ar ? "الطلبات المدفوعة" : "Commandes payées"}</span>
          <strong>{data.stats.paid}</strong>
          <small>{ar ? "مؤكدة ومحصلة" : "encaissées avec succès"}</small>
        </article>
        <article>
          <span>{ar ? "قيد الانتظار" : "En attente"}</span>
          <strong>{data.stats.pending}</strong>
          <small>{ar ? "بانتظار التأكيد" : "en cours de paiement"}</small>
        </article>
        <article>
          <span>{ar ? "إجمالي الإيرادات" : "Chiffre d'affaires"}</span>
          <strong>{formatMillimes(data.stats.total_revenue, locale)}</strong>
          <small>{ar ? "محصل بالدينار التونسي" : "encaissé en TND"}</small>
        </article>
      </section>

      <AdminSectionCard
        title={ar ? "البحث والتصفية" : "Filtres des commandes"}
        subtitle={ar ? "البحث برقم الطلب أو العميل أو المنتج" : "Rechercher par référence commande, client ou libellé de l'article"}
        bodyClassName="p-4"
      >
        <AdminFilterSheet
          locale={locale}
          activeCount={(q ? 1 : 0) + (status && status !== "all" ? 1 : 0)}
          resetHref={`/${locale}/admin/orders`}
          title={ar ? "البحث والتصفية" : "Filtres des commandes"}
        >
          <form className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end" method="get" role="search">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-slate-600">{ar ? "البحث" : "Recherche"}</span>
              <input
                name="q"
                defaultValue={q}
                placeholder={ar ? "معرف الطلب، المشتري، أو العنصر..." : "ID commande, client ou produit..."}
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
                <option value="paid">{ar ? "مدفوعة" : "Payée"}</option>
                <option value="pending">{ar ? "قيد الانتظار" : "En attente"}</option>
                <option value="failed">{ar ? "ملغاة / فاشلة" : "Échouée / Annulée"}</option>
              </select>
            </label>
            <button type="submit" className="admin-primary-button min-h-[44px] justify-center">
              {ar ? "تصفية" : "Filtrer"}
            </button>
          </form>
        </AdminFilterSheet>
      </AdminSectionCard>

      <AdminSectionCard
        title={ar ? "قائمة الطلبات" : "Répertoire des commandes"}
        subtitle={ar ? `${data.total} طلب مسجل` : `${data.total} commande(s) au total`}
        bodyClassName="p-0"
      >
        <div className="admin-table-scroll">
          <table className="admin-data-table">
            <thead>
              <tr>
                <th>{ar ? "معرف الطلب" : "Réf. commande"}</th>
                <th>{ar ? "العميل" : "Client"}</th>
                <th>{ar ? "المنتج / العنصر" : "Article"}</th>
                <th>{ar ? "المبلغ" : "Montant"}</th>
                <th>{ar ? "طريقة الدفع" : "Passerelle"}</th>
                <th>{ar ? "الحالة" : "Statut"}</th>
                <th>{ar ? "التاريخ" : "Date"}</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.id}>
                  <td data-label={ar ? "معرف الطلب" : "Réf. commande"}>
                    <span className="mono text-xs text-slate-700 bg-slate-100 px-2 py-0.5 rounded block" title={row.id}>
                      #{row.id.slice(0, 8)}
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
                  <td data-label={ar ? "المنتج / العنصر" : "Article"}>
                    <div className="font-medium text-slate-900">{row.item_label}</div>
                    <span className="text-xs uppercase px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded">
                      {row.item_type === "course"
                        ? ar
                          ? "دورة"
                          : "Formation"
                        : row.item_type === "booking"
                        ? ar
                          ? "موعد"
                          : "Rendez-vous"
                        : ar
                        ? "مورد"
                        : "Ressource"}
                    </span>
                  </td>
                  <td data-label={ar ? "المبلغ" : "Montant"}>
                    <strong className="text-slate-900 tabular-nums">
                      {formatMillimes(row.amount_millimes, locale)}
                    </strong>
                  </td>
                  <td data-label={ar ? "طريقة الدفع" : "Passerelle"}>
                    <span className="text-xs font-semibold px-2 py-1 bg-slate-100 rounded text-slate-700">
                      {row.provider === "flouci"
                        ? ar
                          ? "Flouci (قديم)"
                          : "Flouci (ancien)"
                        : row.provider === "clictopay"
                        ? "ClicToPay"
                        : row.provider === "free"
                        ? ar
                          ? "مجاني"
                          : "Gratuit"
                        : "Mock"}
                    </span>
                  </td>
                  <td data-label={ar ? "الحالة" : "Statut"}>
                    <span
                      className={`admin-status ${
                        row.status === "paid"
                          ? "is-success"
                          : row.status === "pending" || row.status === "partially_refunded"
                          ? "is-warning"
                          : "is-danger"
                      }`}
                    >
                      {row.status === "paid"
                        ? ar
                          ? "مدفوعة"
                          : "Payée"
                        : row.status === "pending"
                        ? ar
                          ? "معلقة"
                          : "En attente"
                        : row.status === "partially_refunded"
                        ? ar
                          ? "استرداد جزئي"
                          : "Partiel. remboursée"
                        : row.status === "refunded"
                        ? ar
                          ? "مستردة"
                          : "Remboursée"
                        : ar
                        ? "فاشلة"
                        : "Échouée"}
                    </span>
                  </td>
                  <td data-label={ar ? "التاريخ" : "Date"} className="text-sm text-slate-600">{formatDate(row.created_at, locale)}</td>
                  <td data-label={ar ? "إجراءات" : "Actions"}>
                    <Link
                      className="admin-row-link"
                      href={`/${locale}/admin/users/${row.user_id}`}
                    >
                      {ar ? "العميل" : "Client"}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!data.items.length ? (
          <div className="admin-empty-state p-8 text-center">
            <strong className="text-slate-800">{ar ? "لا توجد طلبات مطابقة" : "Aucune commande trouvée"}</strong>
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
              ? `صفحة ${data.page} من ${data.totalPages} (${data.total} طلب)`
              : `Page ${data.page} sur ${data.totalPages} (${data.total} commandes)`}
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
