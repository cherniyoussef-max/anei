import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDate, isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { getAdminUsers } from "@/modules/admin/queries/admin-users";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminSectionCard } from "@/modules/admin/components/AdminSectionCard";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";
import { AdminUserRole } from "@/components/admin/AdminUserRole";
import { AdminUserCategorySelect } from "@/components/admin/AdminUserCategorySelect";
import { AdminFilterSheet } from "@/components/admin/AdminFilterSheet";

export const dynamic = "force-dynamic";

function value(query: Record<string, string | string[] | undefined>, key: string) {
  return typeof query[key] === "string" ? (query[key] as string) : undefined;
}

export default async function AdminUsers({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireAdminPermission(locale, "users.read");
  const query = await searchParams;
  const data = await getAdminUsers({
    q: value(query, "q"),
    role: value(query, "role"),
    provider: value(query, "provider"),
    status: value(query, "status"),
    sort: value(query, "sort"),
    direction: value(query, "direction"),
    page: Number(value(query, "page")),
    pageSize: Number(value(query, "pageSize")),
  });
  const ar = locale === "ar";
  const canEdit = String(session.user.role) === "SUPER_ADMIN";
  const href = (page: number) => {
    const next = new URLSearchParams();
    for (const key of ["q", "role", "provider", "status", "sort", "direction", "pageSize"]) {
      const item = value(query, key);
      if (item) next.set(key, item);
    }
    next.set("page", String(page));
    return `/${locale}/admin/users?${next}`;
  };

  return (
    <div className="space-y-6">
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "الحسابات والوصول" : "Comptes & Accès"}
        title={ar ? "إدارة المستخدمين" : "Utilisateurs & Profils"}
        description={
          ar
            ? `${data.total} حساب مسجل، مع إمكانية الترقية والفرز والبحث المتقدم.`
            : `${data.total} comptes enregistrés, filtrés et paginés côté serveur.`
        }
        actions={
          canEdit ? (
            <Link className="admin-primary-button" href={`/${locale}/admin/team`}>
              {ar ? "إدارة الفريق والأدوار" : "Équipe & Rôles"}
            </Link>
          ) : undefined
        }
      />

      {/* Filter Section Card */}
      <AdminSectionCard
        title={ar ? "البحث والتصفية المتقدمة" : "Filtres & Recherche Avancée"}
        infoTooltip={ar ? "البحث بالاسم والبريد والرتبة" : "Filtrer les comptes par nom, email, rôle, provider et statut"}
      >
        <AdminFilterSheet
          locale={locale}
          activeCount={
            (data.filters.q ? 1 : 0) +
            (data.filters.role ? 1 : 0) +
            (data.filters.provider ? 1 : 0) +
            (data.filters.status ? 1 : 0) +
            (data.filters.sort && data.filters.sort !== "joined" ? 1 : 0)
          }
          resetHref={`/${locale}/admin/users`}
          title={ar ? "البحث والتصفية المتقدمة" : "Filtres & Recherche Avancée"}
        >
          <form className="admin-filter-panel !mb-0 !border-0 !p-0 !shadow-none" method="get" role="search">
            <label>
              <span>{ar ? "البحث" : "Recherche"}</span>
              <input
                name="q"
                defaultValue={data.filters.q}
                placeholder={ar ? "الاسم أو البريد الإلكتروني" : "Nom ou adresse e-mail"}
              />
            </label>
            <label>
              <span>{ar ? "الدور" : "Rôle"}</span>
              <select name="role" defaultValue={data.filters.role ?? ""}>
                <option value="">{ar ? "الكل" : "Tous"}</option>
                <option>USER</option>
                <option>ADMIN</option>
                <option>SUPER_ADMIN</option>
              </select>
            </label>
            <label>
              <span>{ar ? "مزود الدخول" : "Connexion"}</span>
              <select name="provider" defaultValue={data.filters.provider ?? ""}>
                <option value="">{ar ? "الكل" : "Tous"}</option>
                <option value="credential">Email</option>
                <option value="google">Google</option>
              </select>
            </label>
            <label>
              <span>{ar ? "النشاط" : "Activité"}</span>
              <select name="status" defaultValue={data.filters.status ?? ""}>
                <option value="">{ar ? "الكل" : "Tous"}</option>
                <option value="active">{ar ? "نشط" : "Actif"}</option>
                <option value="inactive">{ar ? "غير نشط" : "Inactif"}</option>
              </select>
            </label>
            <label>
              <span>{ar ? "الترتيب" : "Tri"}</span>
              <select name="sort" defaultValue={data.filters.sort}>
                <option value="joined">{ar ? "تاريخ الانضمام" : "Date d’inscription"}</option>
                <option value="name">{ar ? "الاسم" : "Nom"}</option>
                <option value="email">Email</option>
                <option value="role">{ar ? "الدور" : "Rôle"}</option>
                <option value="activity">{ar ? "آخر نشاط" : "Dernière activité"}</option>
              </select>
            </label>
            <button type="submit" className="admin-primary-button">
              {ar ? "تطبيق" : "Appliquer"}
            </button>
          </form>
        </AdminFilterSheet>
      </AdminSectionCard>

      {/* Users Table Section Card */}
      <AdminSectionCard
        title={ar ? "قائمة الحسابات والمستخدمين" : "Répertoire des Utilisateurs"}
        infoTooltip={ar ? "تفاصيل المستخدمين المسجلين في المنصة" : "Table des utilisateurs inscrits avec leurs rôles et catégories"}
        headerActions={
          <span className="text-[12px] font-semibold text-slate-500">
            {data.total} {ar ? "حساب" : "utilisateurs"}
          </span>
        }
        bodyClassName="!p-0"
      >
        <div className="admin-table-surface !border-0 !rounded-none !shadow-none">
          <div className="admin-table-scroll">
            <table className="admin-data-table">
              <thead>
                <tr>
                  <th>{ar ? "المستخدم" : "Utilisateur"}</th>
                  <th>{ar ? "البريد الإلكتروني" : "Email"}</th>
                  <th>{ar ? "الدور" : "Rôle"}</th>
                  <th>{ar ? "الفئة" : "Catégorie"}</th>
                  <th>{ar ? "المزود" : "Connexion"}</th>
                  <th>{ar ? "آخر نشاط" : "Dernière activité"}</th>
                  <th>{ar ? "التسجيلات" : "Inscriptions"}</th>
                  <th>{ar ? "التقدم" : "Progression"}</th>
                  <th>
                    <span className="sr-only">{ar ? "إجراءات" : "Actions"}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td data-label={ar ? "المستخدم" : "Utilisateur"}>
                      <Link className="admin-user-cell" href={`/${locale}/admin/users/${item.id}`}>
                        <span>{item.name.slice(0, 2).toUpperCase()}</span>
                        <strong>{item.name}</strong>
                      </Link>
                    </td>
                    <td data-label={ar ? "البريد الإلكتروني" : "Email"}>{item.email}</td>
                    <td data-label={ar ? "الدور" : "Rôle"}>
                      <AdminUserRole userId={item.id} role={item.role} canEdit={canEdit} locale={locale} />
                    </td>
                    <td data-label={ar ? "الفئة" : "Catégorie"}>
                      <AdminUserCategorySelect
                        userId={item.id}
                        currentCategory={item.professional_post_status || item.profile_type || "LEARNER"}
                        canEdit={String(session.user.role) === "SUPER_ADMIN"}
                        locale={locale}
                        compact
                      />
                    </td>
                    <td data-label={ar ? "المزود" : "Connexion"}>
                      <span className="admin-provider">{item.provider === "google" ? "Google" : "Email"}</span>
                    </td>
                    <td data-label={ar ? "آخر نشاط" : "Dernière activité"}>{item.last_activity ? formatDate(item.last_activity, locale) : "—"}</td>
                    <td data-label={ar ? "التسجيلات" : "Inscriptions"} className="numeric"><bdi dir="ltr">{item.enrollments}</bdi></td>
                    <td data-label={ar ? "التقدم" : "Progression"} className="numeric"><bdi dir="ltr">{item.completion}%</bdi></td>
                    <td data-label={ar ? "إجراءات" : "Actions"}>
                      <Link className="admin-row-link" href={`/${locale}/admin/users/${item.id}`}>
                        {ar ? "فتح" : "Ouvrir"}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.items.length ? (
            <div className="admin-empty-state">
              <strong>{ar ? "لا توجد نتائج" : "Aucun résultat"}</strong>
              <p>{ar ? "غيّر معايير البحث." : "Modifiez les critères de recherche."}</p>
            </div>
          ) : null}
          <nav className="admin-pagination" aria-label={ar ? "ترقيم الصفحات" : "Pagination"}>
            <Link
              aria-disabled={data.page <= 1}
              tabIndex={data.page <= 1 ? -1 : undefined}
              href={href(Math.max(1, data.page - 1))}
            >
              {ar ? "السابق" : "Précédent"}
            </Link>
            <span>
              {ar ? (
                <>صفحة <bdi dir="ltr">{data.page}</bdi> من <bdi dir="ltr">{data.totalPages}</bdi></>
              ) : (
                `Page ${data.page} sur ${data.totalPages}`
              )}
            </span>
            <Link
              aria-disabled={data.page >= data.totalPages}
              tabIndex={data.page >= data.totalPages ? -1 : undefined}
              href={href(Math.min(data.totalPages, data.page + 1))}
            >
              {ar ? "التالي" : "Suivant"}
            </Link>
          </nav>
        </div>
      </AdminSectionCard>

      <AdminFooter locale={locale} />
    </div>
  );
}
