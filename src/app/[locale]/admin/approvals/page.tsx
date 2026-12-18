import { isLocale } from "@/lib/i18n";
import { requireAdminPermission } from "@/server/auth/session";
import { AdminPageHeader } from "@/modules/admin/components/AdminPageHeader";
import { AdminFooter } from "@/modules/admin/components/AdminFooter";
import { AdminSensitiveApprovalsConsole } from "@/components/admin/AdminSensitiveApprovalsConsole";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function AdminApprovalsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  await requireAdminPermission(locale, "relationships.manage");
  const ar = locale === "ar";

  return (
    <>
      <AdminPageHeader
        locale={locale}
        eyebrow={ar ? "حوكمة الأدوات الحساسة" : "Gouvernance & Sécurité"}
        title={ar ? "موافقات الإجراءات الحساسة" : "Approbations d’actions sensibles"}
        description={
          ar
            ? "إنشاء ومراجعة وتأكيد أو رفض الإجراءات الحساسة المرتبطة بمؤسستك مع توثيق كامل في سجل المراجعة."
            : "Préparez, vérifiez et validez ou refusez explicitement les demandes sensibles de votre organisation, avec traçabilité complète dans le journal d’audit."
        }
      />
      <AdminSensitiveApprovalsConsole locale={locale} />
      <AdminFooter locale={locale} />
    </>
  );
}
