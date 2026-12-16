import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminTeamManager } from "@/modules/admin/components/AdminTeamManager";
import { listAdminTeamMembers } from "@/modules/admin/queries/admin-team";
import { requireAdminPermission } from "@/server/auth/session";

export const dynamic = "force-dynamic";

const PAGE_COPY = {
  fr: {
    eyebrow: "Gouvernance & Sécurité",
    title: "Équipe & Rôles d’administration",
    description:
      "Attribuez des rôles spécialisés (Vérification, Finance, Support, Contenu) aux membres de l’équipe. Chaque rôle limite strictement l’accès côté serveur.",
  },
  ar: {
    eyebrow: "الحوكمة والأمان",
    title: "فريق الإدارة والأدوار",
    description:
      "إسناد الأدوار المتخصصة (التحقق، المالية، الدعم، المحتوى) لأعضاء الفريق الإداري مع فرض الصلاحيات بالكامل على الخادم.",
  },
  en: {
    eyebrow: "Governance & Security",
    title: "Admin Team & Roles",
    description:
      "Assign scoped staff roles (Verification, Finance, Support, Content) to team members. Every permission is enforced server-side.",
  },
} as const;

export default async function AdminTeamPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const session = await requireAdminPermission(locale, "users.role.change");
  if (String(session.user.role) !== "SUPER_ADMIN") {
    redirect(`/${locale}/dashboard`);
  }

  const members = await listAdminTeamMembers();
  const serializedMembers = members.map((member) => ({
    ...member,
    createdAt: member.createdAt.toISOString(),
    lastGrantedAt: member.lastGrantedAt ? member.lastGrantedAt.toISOString() : null,
  }));

  const copy = PAGE_COPY[locale] ?? PAGE_COPY.fr;

  return (
    <div className="space-y-6">
      <AdminPageHeader
        locale={locale}
        eyebrow={copy.eyebrow}
        title={copy.title}
        description={copy.description}
      />

      <AdminTeamManager
        locale={locale}
        currentUserId={session.user.id}
        initialMembers={serializedMembers}
      />

      <AdminFooter locale={locale} />
    </div>
  );
}
