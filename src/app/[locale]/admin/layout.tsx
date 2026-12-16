import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { AdminShell } from "@/modules/admin/components/AdminShell";
import { resolveAllowedAdminNavPaths } from "@/modules/admin/domain/navigation";
import { hasAdminPermission } from "@/modules/admin/domain/permissions";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children, params }: {
  children: React.ReactNode; params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await requireAdminPermission(locale, "overview.read");
  const role = String(session.user.role);
  const staffRoles = session.adminStaffRoles;
  const allowedPaths = resolveAllowedAdminNavPaths(role, staffRoles);
  const canPreviewSpaces = hasAdminPermission(role, "personas.preview", staffRoles);
  const canAccessSystem = hasAdminPermission(role, "system.read", staffRoles);

  return (
    <AdminShell
      locale={locale}
      user={{
        name: session.user.name,
        email: session.user.email,
        role,
        staffRoles,
      }}
      allowedPaths={allowedPaths}
      canPreviewSpaces={canPreviewSpaces}
      canAccessSystem={canAccessSystem}
    >
      {children}
    </AdminShell>
  );
}
