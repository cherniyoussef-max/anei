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
            ? "إنشاء ومراجعة وتأكيد أو رفض الإجراءات الحساسة المرتبطة بمؤسستك مع ربط الموافقة ببصمة الحمولة ومطابقة سجل التدقيق."
            : "Préparez, inspectez et validez ou rejetez explicitement les actions sensibles de votre organisation, avec liaison cryptographique et réconciliation d'audit."
        }
      />
      <AdminSensitiveApprovalsConsole locale={locale} />
      <AdminFooter locale={locale} />
    </>
  );
}
